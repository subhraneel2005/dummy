// Design sheet only: shows every mood at once and repeats the one-shot moves.
for (const el of document.querySelectorAll(".mascot")) Mascot.mount(el);
setInterval(() => document.querySelectorAll(".hop-loop").forEach((el) => Mascot.play(el, "hop")), 1600);
setInterval(() => document.querySelectorAll(".look-loop").forEach((el) => Mascot.play(el, "look-around", 1600)), 2400);
