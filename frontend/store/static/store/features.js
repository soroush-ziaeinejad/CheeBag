// Landing page board (features.css).
//  - each row is drawn once, the first time it comes into view
//  - on wide screens the board fills the first view: --fx-top tells the CSS where it starts
//  - Room Studio's preview: drag (or use the arrow keys) between the empty and the furnished room; when its row is
//    drawn, the handle shows the gesture once and rests. Any touch, drag or key hands control to the visitor.
(() => {
  const board = document.querySelector(".fx");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const setTop = () => board && document.documentElement.style.setProperty("--fx-top", `${board.getBoundingClientRect().top + scrollY}px`);
  setTop(); addEventListener("resize", setTop); addEventListener("load", setTop);

  // the preview slider
  const frame = document.querySelector(".fx-shot.ba");
  let showGesture = () => {};
  if (frame) {
    const range = frame.querySelector(".ba-range");
    let p = 50, anim = 0, touched = false;
    const set = (v) => {
      p = Math.max(0, Math.min(100, v));
      frame.style.setProperty("--p", p.toFixed(2)); range.value = String(Math.round(p));
      range.setAttribute("aria-valuetext", `${Math.round(100 - p)}% of the room shows furnished`);
    };
    const glide = (to, ms) => new Promise((ok) => {
      const from = p, t0 = performance.now();
      const step = (now) => {
        if (touched) return ok(false);
        const k = Math.min(1, (now - t0) / ms), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
        set(from + (to - from) * e);
        if (k < 1) anim = requestAnimationFrame(step); else ok(true);
      };
      anim = requestAnimationFrame(step);
    });
    const takeOver = () => { touched = true; cancelAnimationFrame(anim); };
    showGesture = async () => {
      if (reduce || touched) return;
      await new Promise((ok) => setTimeout(ok, 1300));
      (await glide(72, 900)) && (await glide(26, 1300)) && (await glide(40, 600));
    };
    const drag = (e) => { const r = frame.getBoundingClientRect(); set(((e.clientX - r.left) / r.width) * 100); };
    frame.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest(".ba-light")) return;   // the Day/Night buttons aren't the slider
      takeOver(); frame.setPointerCapture(e.pointerId); drag(e); e.preventDefault();
    });
    frame.addEventListener("pointermove", (e) => { if (frame.hasPointerCapture(e.pointerId)) drag(e); });
    frame.addEventListener("click", (e) => { if (!e.target.closest(".ba-light")) range.focus({ preventScroll: true }); });
    // Day / Night: the furnished side shows the same room after dark (lamps and wall lights on)
    frame.querySelectorAll("[data-light-set]").forEach((b) => b.addEventListener("click", () => {
      frame.dataset.light = b.dataset.lightSet;
      frame.querySelectorAll("[data-light-set]").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
    }));
    range.addEventListener("keydown", takeOver);
    range.addEventListener("input", () => { takeOver(); set(Number(range.value)); });
    set(50);
  }

  // draw each row once
  const rows = document.querySelectorAll("[data-fx]");
  const drawn = (row) => { row.classList.add("drawn"); if (frame && row.contains(frame)) showGesture(); };
  if (!("IntersectionObserver" in window)) return rows.forEach(drawn);
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { drawn(e.target); io.unobserve(e.target); }
  }), { threshold: .25 });
  rows.forEach((r) => io.observe(r));
})();
