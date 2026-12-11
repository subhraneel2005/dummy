// The mascot's drawing and its moods. No app logic here, so the design sheet can load it on its own.
// Sprout: a soft pebble with a two-leaf sprout. Moves like jelly: squash before a jump, stretch in the air, settle.
const SPROUT_SVG = `
<svg class="sprout-art" viewBox="0 0 100 100" aria-hidden="true">
  <defs>
    <radialGradient id="skin" cx="38%" cy="32%" r="75%">
      <stop offset="0" stop-color="#7fe0d2"/><stop offset=".6" stop-color="#3fb8af"/><stop offset="1" stop-color="#2a958d"/>
    </radialGradient>
  </defs>
  <ellipse class="shadow" cx="50" cy="94" rx="24" ry="3.5"/>
  <g class="figure">
    <ellipse class="foot" cx="39" cy="90" rx="7" ry="4"/><ellipse class="foot" cx="61" cy="90" rx="7" ry="4"/>
    <g class="arm arm-l"><ellipse cx="16" cy="68" rx="5" ry="7.5"/></g>
    <g class="arm arm-r"><ellipse cx="84" cy="68" rx="5" ry="7.5"/></g>
    <path class="body" d="M50 30C74 30 86 50 86 66 86 82 70 92 50 92S14 82 14 66C14 50 26 30 50 30Z"/>
    <ellipse class="belly" cx="50" cy="76" rx="20" ry="12"/>
    <g class="sprout">
      <path class="stem" d="M50 32Q49 23 52 17"/>
      <path class="leaf" d="M52 17C57 7 69 5 75 9 70 18 59 21 52 17Z"/>
      <path class="leaf2" d="M51 22C45 15 38 15 35 18 40 24 47 24 51 22Z"/>
    </g>
    <ellipse class="cheek" cx="29" cy="67" rx="5" ry="3"/><ellipse class="cheek" cx="71" cy="67" rx="5" ry="3"/>
    <g class="eyes">
      <g class="look">
        <ellipse class="eye" cx="38" cy="57" rx="5.5" ry="7"/><ellipse class="eye" cx="62" cy="57" rx="5.5" ry="7"/>
        <circle class="glint" cx="36.2" cy="54.4" r="1.9"/><circle class="glint" cx="60.2" cy="54.4" r="1.9"/>
      </g>
    </g>
    <path class="mouth smile" d="M45 71Q50 76 55 71"/>
    <ellipse class="mouth open" cx="50" cy="73" rx="3.6" ry="3"/>
    <path class="mouth frown" d="M45 75Q50 70 55 75"/>
  </g>
  <g class="zzz"><text x="70" y="30">z</text><text x="78" y="20">z</text></g>
</svg>`;

var Mascot = { // var, not const: claude/claude-art.js may replace it
  mount(el) {
    el.innerHTML = SPROUT_SVG; // fixed markup from this file, never model text
    el.dataset.state ||= "idle";
    this.blinkLoop(el);
  },
  set(el, state) {
    el.dataset.state = state;
  },
  // eyes follow a direction; dx, dy in -1..1
  look(el, dx, dy) {
    const look = el.querySelector(".look");
    if (look) look.style.transform = `translate(${(dx * 2.6).toFixed(2)}px, ${(dy * 2).toFixed(2)}px)`;
  },
  // one-shot moves that play over the current state
  play(el, move, ms = 700) {
    el.classList.add(move);
    setTimeout(() => el.classList.remove(move), ms);
  },
  // blinks at uneven gaps (2.5-6.5 s), sometimes twice, like a living thing; none while asleep
  blinkLoop(el) {
    const next = () => setTimeout(() => {
      if (el.dataset.state !== "sleep") {
        this.play(el, "blink", 130);
        if (Math.random() < 0.15) setTimeout(() => this.play(el, "blink", 130), 260);
      }
      next();
    }, 2500 + Math.random() * 4000);
    next();
  },
};
