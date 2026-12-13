// The landing page board: two features, Room Studio and CHEE (board.css).
// When a feature comes into view it is drawn once in chalk (icon, three words, frame), then its example plays once
// and stays: the slider shows the gesture and rests; CHEE answers one question with real catalogue products
// (picked on the server, views.landing_demo). A click, tap, drag or key in an example jumps straight to its end.
// Nothing here changes data. Text is set with textContent only.
(() => {
  const data = JSON.parse(document.getElementById("demo-data")?.textContent || "{}");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, reduce ? 0 : ms));

  // draw a feature once it is in view, then play its example (or show the result at once with reduced motion)
  function onView(feat, play) {
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      feat.classList.add("drawn");
      sleep(1900).then(play);
    }, { threshold: .3 });
    io.observe(feat);
  }

  // ---------- Room Studio: the before / after slider ----------
  const room = document.querySelector('[data-feat="room"]');
  if (room) {
    const frame = room.querySelector(".ba"), range = room.querySelector(".ba-range");
    let p = 50, anim = 0, touched = false;
    const set = (v) => {
      p = Math.max(0, Math.min(100, v));
      frame.style.setProperty("--p", p.toFixed(2));
      range.value = String(Math.round(p));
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
    onView(room, async () => {          // show the gesture once, then rest
      if (reduce || touched) return;
      (await glide(72, 900)) && (await glide(26, 1300)) && (await glide(40, 600));
    });
    const drag = (e) => { const r = frame.getBoundingClientRect(); set(((e.clientX - r.left) / r.width) * 100); };
    frame.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      takeOver(); frame.classList.add("dragging"); frame.setPointerCapture(e.pointerId); drag(e); e.preventDefault();
    });
    frame.addEventListener("pointermove", (e) => { if (frame.hasPointerCapture(e.pointerId)) drag(e); });
    ["pointerup", "pointercancel"].forEach((t) => frame.addEventListener(t, () => frame.classList.remove("dragging")));
    frame.addEventListener("click", () => range.focus({ preventScroll: true }));      // then the arrow keys work too
    range.addEventListener("keydown", takeOver);
    range.addEventListener("input", () => { takeOver(); set(Number(range.value)); });
    set(50);
  }

  // ---------- CHEE: one question, answered with real product cards ----------
  const chee = document.querySelector('[data-feat="chee"]');
  if (chee && data.ask) {
    const A = data.ask, box = chee.querySelector(".mini"), log = box.querySelector(".mini-log"), input = box.querySelector("textarea");
    const Q = `Find me a ${A.words} accent chair under $${A.budget}`;
    let done = false;
    const say = (role, text) => { const m = node("div", `msg ${role} msg-in`); m.append(node("div", "b", text)); log.append(m); return m; };
    function cards() {               // the chat's product cards (the same markup as product_cards.js)
      const wrap = node("div", "pc-wrap"), row = node("div", "pc-row");
      A.cards.forEach((p) => {
        const c = node("div", "pc"), a = node("a", "pc-link"); a.href = `/products/${p.id}/`; a.title = p.name;
        const pic = node("span", "pc-pic"), img = node("img"); img.alt = ""; img.loading = "lazy";
        if (/^https:\/\//.test(p.image_url || "")) img.src = p.image_url;
        pic.append(img);
        const meta = node("span", "pc-meta");
        meta.append(node("b", null, `$${Number(p.price).toFixed(2)}`));
        if (p.rating) meta.append(node("span", "pc-rate", `★ ${p.rating.toFixed(1)}`));
        a.append(pic, node("span", "pc-name", p.name), meta);
        c.append(a); row.append(c);
      });
      wrap.append(row); return wrap;
    }
    function finish() {              // the end state: the question and its answer
      if (done) return; done = true;
      log.replaceChildren(); input.value = "";
      say("user", Q);
      const m = say("bot", `I found ${A.cards.length} ${A.words} accent chairs under $${A.budget}:`);
      m.classList.add("has-card"); m.append(cards());
    }
    box.addEventListener("pointerdown", finish);
    onView(chee, async () => {
      if (reduce) return finish();
      for (let i = 1; i <= Q.length && !done; i++) { input.value = Q.slice(0, i); input.scrollLeft = input.scrollWidth; await sleep(40 + Math.random() * 35); }
      if (done) return;
      const send = box.querySelector(".mini-send");
      await sleep(250); send.classList.add("press"); await sleep(160); send.classList.remove("press");
      if (done) return;
      input.value = ""; say("user", Q);
      const dots = node("div", "dots msg-in"); dots.append(node("i"), node("i"), node("i")); log.append(dots);
      await sleep(1100);
      if (done) return;
      dots.remove(); done = true;
      const m = say("bot", `I found ${A.cards.length} ${A.words} accent chairs under $${A.budget}:`);
      m.classList.add("has-card"); m.append(cards());
    });
  }
})();
