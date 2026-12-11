// Loaded before GSAP. On a 120 Hz screen every requestAnimationFrame makes Chromium produce a frame, 120 times a
// second, even when GSAP (capped by mascot.js to 12-30 fps) changes nothing in most of them. Measured: ~14% CPU
// for the renderer alone in the working loop. A timer at the rate actually drawn asks for only those frames.
window.frameGap = 1000 / 20; // mascot.js lowers it to 1000/12 for the long loops
window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), window.frameGap);
window.cancelAnimationFrame = (id) => clearTimeout(id);
