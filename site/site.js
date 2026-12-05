// Drives the Phone Scroll Hero (ported from 21st.dev, ruixen.ui): sets --p on
// the hero from 0 (section top at viewport top) to 1 (section bottom at
// viewport bottom). Does nothing under prefers-reduced-motion.
(function () {
  var hero = document.querySelector(".hero");
  if (!hero || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var raf = 0;
  function update() {
    raf = 0;
    var r = hero.getBoundingClientRect();
    var travel = Math.max(1, r.height - window.innerHeight);
    var p = Math.min(1, Math.max(0, -r.top / travel));
    hero.style.setProperty("--p", p.toFixed(4));
  }
  function onScroll() { if (!raf) raf = requestAnimationFrame(update); }
  update();
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll);
})();
