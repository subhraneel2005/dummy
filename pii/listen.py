#!/usr/bin/env python3
"""Local wake-word listener. Its own process, so the brain's lock and idle stop never touch it.

Audio comes from `arecord` (16 kHz, mono) and goes only to a Vosk recogniser on this computer, restricted to the
wake names plus "[unk]". Silence is skipped with a cheap loudness check, so a quiet room costs almost nothing.
Nothing is written to disk and nothing the recogniser hears is ever printed or logged: the only output is
{"ready": true}, {"wake": "<name>"} and {"error": "<reason>"} as JSON lines on stdout.

Input (JSON lines on stdin): {"pause": true} releases the microphone, {"resume": true} listens again, {"quit": true}.
After a wake the listener pauses itself (the app records the command, then resumes it).

Usage: listen.py serve --names claude,clawed --libs DIR --model DIR   |   listen.py names --libs DIR --model DIR WORD...
       listen.py selftest
"""
import array, json, math, os, random, re, subprocess, sys, threading, time

CHUNK = 3200  # 100 ms of 16 kHz 16-bit mono
HANGOVER = 5  # chunks still fed to the recogniser after the sound drops (the end of a word)
COOLDOWN = 3.0


def loudness(chunk):
    """RMS of 16-bit samples, from the standard library only (the installer adds nothing but vosk)."""
    a = array.array("h")
    a.frombytes(chunk[: len(chunk) // 2 * 2])
    return math.sqrt(sum(x * x for x in a) / len(a)) if a else 0.0


class Listener:
    """Feed it 100 ms chunks. `make_rec()` gives a recogniser with AcceptWaveform / Result / PartialResult / Reset."""

    def __init__(self, names, make_rec, emit, now=time.monotonic):
        self.names, self.rec, self.emit, self.now = {n.lower() for n in names}, make_rec(), emit, now
        self.floor, self.quiet, self.last_wake = 100.0, HANGOVER + 1, -1e9
        self.fed = 0  # chunks given to the recogniser (the tests check that silence gives none)

    def active(self, level):
        threshold = max(250.0, self.floor * 3)
        if level > threshold:
            self.quiet = 0
        else:
            self.quiet += 1
            self.floor = 0.95 * self.floor + 0.05 * min(level, 2 * self.floor + 50)  # follows the room's own noise
        return self.quiet <= HANGOVER

    def feed(self, chunk):
        """Returns the name heard, or None."""
        was_active = self.quiet <= HANGOVER
        if not self.active(loudness(chunk)):
            if was_active:
                self.rec.Reset()  # the sound ended: forget the unfinished words
            return None
        self.fed += 1
        done = self.rec.AcceptWaveform(chunk)
        text = json.loads(self.rec.Result() if done else self.rec.PartialResult())
        words = (text.get("text") if done else text.get("partial")) or ""
        hit = next((w for w in words.split() if w in self.names), None)
        if hit and self.now() - self.last_wake >= COOLDOWN:
            self.last_wake = self.now()
            self.rec.Reset()
            return hit
        return None


def open_recogniser(libs, model_dir, names):
    sys.path.insert(0, libs)
    import vosk
    vosk.SetLogLevel(-1)
    model = vosk.Model(model_dir)
    return model, lambda: vosk.KaldiRecognizer(model, 16000, json.dumps(sorted(names) + ["[unk]"]))


def say(**obj):
    print(json.dumps(obj), flush=True)


def serve(names, libs, model_dir):
    try:
        _, make = open_recogniser(libs, model_dir, names)
    except Exception as e:  # missing package or model: the app shows "needs the local listener"
        say(error=f"listener not installed ({type(e).__name__})")
        return 3
    listener = Listener(names, make, lambda **o: say(**o))
    state = {"paused": False, "quit": False}

    def commands():
        for line in sys.stdin:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if msg.get("pause"):
                state["paused"] = True
            elif msg.get("resume"):
                state["paused"] = False
            elif msg.get("quit"):
                break
        state["quit"] = True

    threading.Thread(target=commands, daemon=True).start()
    say(ready=True)
    while not state["quit"]:
        if state["paused"]:
            time.sleep(0.2)
            continue
        try:
            proc = subprocess.Popen(["arecord", "-q", "-t", "raw", "-f", "S16_LE", "-r", "16000", "-c", "1"],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        except OSError:
            say(error="arecord is missing")
            return 4
        started, heard = time.monotonic(), None
        try:
            while not state["quit"] and not state["paused"]:
                chunk = proc.stdout.read(CHUNK)
                if len(chunk) < CHUNK:
                    break
                heard = listener.feed(chunk)
                if heard:
                    state["paused"] = True  # let go of the microphone: the app records the command next
                    break
        finally:
            proc.kill()
            proc.wait()
        if heard:
            say(wake=heard)  # only now: the microphone is free for the page's own recording
        if not state["paused"] and not state["quit"]:
            if time.monotonic() - started < 3:
                say(error="the microphone is not available")
                return 5
    return 0


def selftest():
    class FakeRec:
        def __init__(self): self.calls, self.said, self.resets = 0, "", 0
        def AcceptWaveform(self, c): self.calls += 1; return False
        def PartialResult(self): return json.dumps({"partial": self.said})
        def Result(self): return json.dumps({"text": ""})
        def Reset(self): self.resets += 1
    rnd = random.Random(1)
    silence, loud = b"\0" * CHUNK, array.array("h", [rnd.randint(-8000, 8000) for _ in range(CHUNK // 2)]).tobytes()
    clock = [0.0]
    rec = FakeRec()
    lis = Listener(["claude", "clawed"], lambda: rec, None, now=lambda: clock[0])
    for _ in range(50):  # a quiet room: the recogniser is never asked
        assert lis.feed(silence) is None
    assert rec.calls == 0 and lis.fed == 0
    assert lis.feed(loud) is None and rec.calls == 1  # speech, but not the name
    rec.said = "hey claude"
    assert lis.feed(loud) == "claude"
    assert lis.feed(loud) is None  # inside the cooldown: no second trigger
    clock[0] += COOLDOWN + 1
    assert lis.feed(loud) == "claude"
    rec.said = ""
    for _ in range(HANGOVER + 3):
        lis.feed(silence)
    assert rec.calls > 3 and rec.resets >= 1  # a short tail was heard, then the sound ended and the recogniser reset
    calls = rec.calls
    for _ in range(20):
        lis.feed(silence)
    assert rec.calls == calls  # and silence costs nothing again
    # a constant hum raises the floor instead of being treated as speech for ever
    hum = array.array("h", [rnd.randint(-300, 300) for _ in range(CHUNK // 2)]).tobytes()
    assert loudness(hum) < 250 and loudness(loud) > 250 and loudness(b"") == 0.0
    print("selftest ok")


def check_names(libs, model_dir, words):
    """Which of the words the recogniser's vocabulary contains (a name outside it can never be heard)."""
    sys.path.insert(0, libs)
    import vosk
    vosk.SetLogLevel(-1)
    model = vosk.Model(model_dir)
    return [w for w in words if model.vosk_model_find_word(w) >= 0]


if __name__ == "__main__":
    a = sys.argv[1:]
    arg = lambda k: a[a.index(k) + 1] if k in a else ""
    if a[:1] == ["selftest"]:
        selftest()
    elif a[:1] == ["serve"]:
        names = [n for n in re.split(r"[,\s]+", arg("--names").lower()) if re.fullmatch(r"[a-z]{2,20}", n)]
        sys.exit(serve(names, arg("--libs"), arg("--model")) if names else 2)
    elif a[:1] == ["names"]:
        print(json.dumps(check_names(arg("--libs"), arg("--model"), [w.lower() for w in a[a.index("--model") + 2:] if re.fullmatch(r"[A-Za-z]{2,20}", w)])))
