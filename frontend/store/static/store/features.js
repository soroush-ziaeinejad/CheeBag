// Landing page board (features.css).
//  - each row is drawn once, the first time it comes into view
//  - on wide screens the titles and the preview fit the first view: --fx-top and --ba-top tell the CSS where they start
//  - Room Studio's preview: drag (or use the arrow keys) between the empty and the furnished room; when its row is
//    drawn, the handle shows the gesture once and rests. Any touch, drag or key hands control to the visitor.
(() => {
  const board = document.querySelector(".fx");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const setTop = () => {
    const root = document.documentElement.style, pic = document.querySelector(".fx-preview .fx-shot.ba");
    if (board) root.setProperty("--fx-top", `${board.getBoundingClientRect().top + scrollY}px`);
    if (pic) root.setProperty("--ba-top", `${pic.getBoundingClientRect().top + scrollY}px`);     // the preview fits under it
  };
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
      frame.querySelectorAll(".fx-pin").forEach((pin) => { pin.hidden = parseFloat(pin.style.getPropertyValue("--x")) < p - 1.5; });   // dots only on the furnished side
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
      if (e.button !== 0 || e.target.closest(".ba-light, .fx-pin")) return;   // the Day/Night buttons and the dots aren't the slider
      takeOver(); frame.setPointerCapture(e.pointerId); drag(e); e.preventDefault();
    });
    frame.addEventListener("pointermove", (e) => { if (frame.hasPointerCapture(e.pointerId)) drag(e); });
    frame.addEventListener("click", (e) => { if (!e.target.closest(".ba-light, .fx-pin")) range.focus({ preventScroll: true }); });
    // Day / Night: both sides show the same room after dark. Both night pictures are decoded first,
    // so the two sides switch together.
    const nights = [...frame.querySelectorAll(".ba-night")];
    frame.querySelectorAll("[data-light-set]").forEach((b) => b.addEventListener("click", () => {
      frame.querySelectorAll("[data-light-set]").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
      const ready = b.dataset.lightSet === "night" ? Promise.all(nights.map((i) => i.decode().catch(() => {}))) : Promise.resolve();
      ready.then(() => { frame.dataset.light = b.dataset.lightSet; });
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

  // the dots on the preview photo, like Room Studio's: hover or tap one for its popup (colour list, Remove), drag it to
  // move it. Nothing is redrawn here; each change is counted on an Update button like the app's, which opens Room Studio.
  const pins = document.querySelector("[data-pins]"), update = document.querySelector("[data-update]");
  if (pins && update) {
    const COLOURS = ["black", "white", "grey", "beige", "brown", "red", "pink", "orange", "yellow", "sage green",
                     "green", "teal", "blue", "navy", "purple", "gold", "silver", "copper"];
    const SUITS = ["sage green", "beige"];                 // this room's suggestions, marked ✦ as in the app
    const cap = (t) => t[0].toUpperCase() + t.slice(1);
    // the same colours as Room Studio (room_studio/app/images.py COLOURS); a recoloured dot shows its new colour
    const SWATCH = { black: "#1e1e20", white: "#f0f0ec", grey: "#8c8c8c", beige: "#d6c4a6", brown: "#785032", red: "#be282d", pink: "#e696aa",
                   orange: "#e67828", yellow: "#ebc83c", "sage green": "#96aa8c", green: "#328246", teal: "#1e8282", blue: "#3264be",
                   navy: "#1e2850", purple: "#6e4696", gold: "#c8a046", silver: "#bec0c4", copper: "#b87346" };
    const paint = (dot, colour) => {
      const hex = SWATCH[colour];
      dot.style.background = hex || "";
      const [r, g, b] = hex ? [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)) : [255, 255, 255];
      dot.style.color = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "" : "#fff";      // a light number on a dark colour
    };
    const counts = () => {
      const all = [...pins.querySelectorAll(".fx-pin")];
      const n = (f) => all.filter(f).length;
      const parts = [["move", n((p) => p.classList.contains("moved") && !p.classList.contains("removing"))],
                     ["recolour", n((p) => p.dataset.colour && !p.classList.contains("removing"))],
                     ["remove", n((p) => p.classList.contains("removing"))]].filter(([, k]) => k);
      update.hidden = !parts.length;
      update.textContent = `Update preview · ${parts.map(([w, k]) => `${w} ${k}`).join(", ")} ↗`;
      update.title = "Opens Room Studio, where your own room photo is redrawn with the changes";
    };
    pins.querySelectorAll(".fx-pin").forEach((pin, i) => {
      const dot = document.createElement("button"); dot.type = "button"; dot.className = "fx-dot"; dot.textContent = String(i + 1);
      dot.setAttribute("aria-label", `${i + 1}: ${pin.dataset.name}. Drag to move it; open for colour and Remove`);
      const pop = document.createElement("div"); pop.className = "fx-pop";
      const name = document.createElement("b"); name.textContent = pin.dataset.name;
      const select = document.createElement("select"); select.setAttribute("aria-label", `Colour for ${pin.dataset.name}`);
      const group = (label, list) => { const g = document.createElement("optgroup"); g.label = label;
        list.forEach(([v, t]) => { const o = document.createElement("option"); o.value = v; o.textContent = t; g.append(o); }); select.append(g); };
      group("Available", [["", "Original (as sold)"]]);
      group("AI preview · suits your room", SUITS.map((c) => [c, `${cap(c)} ✦`]));
      group("AI preview · other colours", COLOURS.filter((c) => !SUITS.includes(c)).map((c) => [c, cap(c)]));
      select.addEventListener("change", () => {
        pin.dataset.colour = select.value; counts();
        paint(dot, select.value);                         // the dot takes the chosen colour
      });
      const x = document.createElement("button"); x.type = "button"; x.className = "fx-x"; x.textContent = "× Remove";
      x.addEventListener("click", () => { const off = pin.classList.toggle("removing"); x.textContent = off ? "↶ Undo remove" : "× Remove"; counts(); });
      const hint = document.createElement("small"); hint.textContent = "Drag the dot to move it.";
      pop.append(name, select, x, hint); pin.append(dot, pop);
      const y = parseFloat(pin.style.getPropertyValue("--y")), px = parseFloat(pin.style.getPropertyValue("--x"));
      pin.classList.toggle("below", y < 45); pin.classList.toggle("left", px > 75); pin.classList.toggle("right", px < 25);
      // drag: the dot follows the pointer inside the photo
      dot.addEventListener("pointerdown", (e) => {
        if (e.button > 0) return;
        e.stopPropagation(); dot.setPointerCapture(e.pointerId); pin.classList.add("drag");
        const start = [e.clientX, e.clientY]; let moved = false;
        const move = (ev) => {
          if (Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 4 && !moved) return;
          moved = true;
          const r = frame.getBoundingClientRect();
          pin.style.setProperty("--x", Math.max(2, Math.min(98, (ev.clientX - r.left) / r.width * 100)).toFixed(1));
          pin.style.setProperty("--y", Math.max(4, Math.min(96, (ev.clientY - r.top) / r.height * 100)).toFixed(1));
        };
        const up = () => {
          dot.removeEventListener("pointermove", move); dot.removeEventListener("pointerup", up); dot.removeEventListener("pointercancel", up);
          pin.classList.remove("drag"); if (moved) { pin.classList.add("moved"); counts(); }
        };
        dot.addEventListener("pointermove", move); dot.addEventListener("pointerup", up); dot.addEventListener("pointercancel", up);
      });
    });
  }
})();
