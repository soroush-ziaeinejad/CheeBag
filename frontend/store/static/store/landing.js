// Landing page: three demos visitors can try.
//   1. Furnish your room: drag a slider between an empty room and the same room furnished by Room Studio.
//   2. Ask CHEE: a recommendation, then a follow-up the visitor taps that narrows the same results.
//   3. Manage an order: CHEE asks for confirmation on a sample order; the visitor confirms or keeps it.
// Each plays a short "pencil walkthrough" once when it scrolls into view. Any click, tap, drag or key inside a demo
// hands control to the visitor at once (the walkthrough jumps to where they can act), and Replay starts it again.
// Everything is local: demo 3 never talks to the store, and demo 2 only shows products the server picked from the
// catalogue (views.landing_demo). Text is set with textContent only.
(() => {
  const data = JSON.parse(document.getElementById("demo-data")?.textContent || "{}");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const NS = "http://www.w3.org/2000/svg";
  const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  // ---------- pencil strokes: small SVGs drawn with stroke-dashoffset ----------
  const jitter = (n) => (Math.random() - .5) * n;
  function ringPath(w, h) {                 // a loose hand-drawn loop, overshooting its start
    const pts = [], cx = w / 2, cy = h / 2, rx = w / 2 - 3, ry = h / 2 - 3, start = -2.2, end = start + Math.PI * 2 + .55;
    for (let a = start; a <= end; a += .32) pts.push([cx + Math.cos(a) * (rx + jitter(3)), cy + Math.sin(a) * (ry + jitter(3))]);
    return smooth(pts);
  }
  function smooth(pts) {
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      d += ` Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
    }
    return d;
  }
  const SHAPES = {
    ring: ringPath,
    under: (w, h) => smooth([[2, h * .55], [w * .3, h * .35 + jitter(2)], [w * .6, h * .6 + jitter(2)], [w - 2, h * .4]]),
    arrow: (w, h) => `${smooth([[3, 6], [w * .35, 4], [w * .75, h * .35], [w - 6, h - 8]])} M${w - 18} ${h - 10} L${w - 6} ${h - 8} L${w - 9} ${h - 21}`,
  };
  // draw `shape` inside `host` (positioned by CSS, e.g. .pc-w .pencil); returns the svg
  function sketch(host, shape, { light = false, time = .8 } = {}) {
    host.querySelector(":scope > .pencil")?.remove();
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "pencil" + (light ? " light" : "")); svg.setAttribute("aria-hidden", "true");
    host.append(svg);
    const { width, height } = svg.getBoundingClientRect();
    const w = Math.max(width, 10), h = Math.max(height, 10);
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", SHAPES[shape](w, h)); path.setAttribute("pathLength", "1");
    svg.style.setProperty("--t", `${time}s`);
    svg.append(path);
    if (reduce) svg.classList.add("now"); else requestAnimationFrame(() => requestAnimationFrame(() => svg.classList.add("on")));
    return svg;
  }

  // ---------- shared demo plumbing: play once in view, take over, replay ----------
  function setup(el, { intro, finish, reset }) {
    let run = 0, playing = false;
    const alive = (token) => token === run;
    const wait = (ms, token) => new Promise((ok) => setTimeout(() => ok(alive(token)), reduce ? 0 : ms));
    async function play() {
      const token = ++run; playing = true; reset();
      const n = el.querySelector(".d-n"); if (n && !n.querySelector(".pencil")) sketch(n, "ring", { time: .6 });   // the step number, circled
      if (reduce) { finish(); playing = false; return; }
      await intro(token, wait, alive);
      if (alive(token)) playing = false;
    }
    function takeOver() { if (!playing) return; run++; playing = false; finish(); }
    // the visitor acts: stop the walkthrough and put the demo where they can use it
    el.addEventListener("pointerdown", (e) => { if (!e.target.closest(".d-replay")) takeOver(); }, true);
    el.addEventListener("keydown", (e) => { if (!e.target.closest(".d-replay")) takeOver(); }, true);
    el.querySelector(".d-replay")?.addEventListener("click", play);
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((x) => x.isIntersecting)) { seen.disconnect(); play(); }
    }, { threshold: .35 });
    seen.observe(el);
    return { takeOver, isPlaying: () => playing };
  }

  // a typed message in the compose box, a press of the send button, then the bubble
  async function typeAndSend(box, text, token, wait) {
    const input = box.querySelector("textarea"), send = box.querySelector(".mini-send");
    for (let i = 1; i <= text.length; i++) {
      input.value = text.slice(0, i); input.scrollLeft = input.scrollWidth;   // keep the end of the text in view
      if (!(await wait(38 + Math.random() * 40, token))) return false;
    }
    if (!(await wait(250, token))) return false;
    sketch(send, "ring", { time: .5 });
    if (!(await wait(450, token))) return false;
    send.classList.add("press");
    if (!(await wait(160, token))) return false;
    send.classList.remove("press"); send.querySelector(".pencil")?.remove(); input.value = "";
    return true;
  }
  const say = (log, role, text) => {
    const m = node("div", `msg ${role} msg-in`); m.append(node("div", "b", text)); log.append(m); scroll(log); return m;
  };
  const dots = (log) => { const d = node("div", "dots msg-in"); d.append(node("i"), node("i"), node("i")); log.append(d); scroll(log); return d; };
  const scroll = (log) => { log.scrollTop = log.scrollHeight; };

  // =====================================================================================================
  // 1 · Furnish your room
  // =====================================================================================================
  const room = document.querySelector('[data-demo="room"]');
  if (room) {
    const frame = room.querySelector(".ba"), range = room.querySelector(".ba-range"), knob = room.querySelector(".ba-knob");
    let p = 50, glideFrame = 0;
    const set = (v) => {
      p = Math.max(0, Math.min(100, v));
      frame.style.setProperty("--p", p.toFixed(2));
      range.value = String(Math.round(p));
      range.setAttribute("aria-valuetext", `${Math.round(100 - p)}% of the room shows furnished`);
    };
    const glide = (to, ms, token, alive) => new Promise((ok) => {
      const from = p, t0 = performance.now();
      cancelAnimationFrame(glideFrame);
      const step = (now) => {
        if (!alive(token)) return ok(false);
        const k = Math.min(1, (now - t0) / ms), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
        set(from + (to - from) * e);
        if (k < 1) glideFrame = requestAnimationFrame(step); else ok(true);
      };
      glideFrame = requestAnimationFrame(step);
    });
    // the new furniture, circled once the gesture is shown (rectangles in % of the picture, from data-items)
    const items = JSON.parse(frame.dataset.items || "[]");
    const markItems = () => {
      frame.querySelectorAll(".ba-mark").forEach((m) => m.remove());
      items.forEach((it) => {
        const m = node("span", "ba-mark");
        Object.assign(m.style, { left: `${it.x}%`, top: `${it.y}%`, width: `${it.w}%`, height: `${it.h}%` });
        frame.querySelector(".ba-furn").append(m);     // inside the furnished layer: hidden on the empty side
        sketch(m, "ring", { light: true, time: 1 });
      });
    };
    const demo = setup(room, {
      reset() { cancelAnimationFrame(glideFrame); frame.classList.remove("ready"); knob.querySelector(".pencil")?.remove();
                frame.querySelectorAll(".ba-mark").forEach((m) => m.remove()); set(50); },
      finish() { cancelAnimationFrame(glideFrame); frame.classList.add("ready"); if (!frame.querySelector(".ba-mark")) markItems(); },
      async intro(token, wait, alive) {
        if (!(await wait(300, token))) return;
        frame.classList.add("ready");                       // the pencil draws the handle…
        sketch(knob, "ring", { light: true, time: .9 });
        if (!(await wait(1000, token))) return;
        if (!(await glide(70, 900, token, alive))) return;   // …and shows the gesture: empty…
        if (!(await glide(28, 1300, token, alive))) return;  // …furnished…
        if (!(await glide(42, 600, token, alive))) return;
        knob.querySelector(".pencil")?.remove();
        markItems();                                        // …and circles what changed
      },
    });
    // dragging anywhere on the picture, with mouse or touch
    const drag = (e) => { const r = frame.getBoundingClientRect(); set(((e.clientX - r.left) / r.width) * 100); };
    frame.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      demo.takeOver(); frame.classList.add("ready", "dragging");
      frame.setPointerCapture(e.pointerId); drag(e); e.preventDefault();
    });
    frame.addEventListener("pointermove", (e) => { if (frame.hasPointerCapture(e.pointerId)) drag(e); });
    const stop = () => frame.classList.remove("dragging");
    frame.addEventListener("pointerup", stop); frame.addEventListener("pointercancel", stop);
    frame.addEventListener("click", () => range.focus({ preventScroll: true }));   // then the arrow keys work too
    range.addEventListener("input", () => { demo.takeOver(); frame.classList.add("ready"); set(Number(range.value)); });
  }

  // =====================================================================================================
  // 2 · Ask CHEE
  // =====================================================================================================
  const chee = document.querySelector('[data-demo="chee"]');
  if (chee && data.ask) {
    const A = data.ask, box = chee.querySelector(".mini"), log = box.querySelector(".mini-log");
    const Q1 = `Find me a ${A.words} accent chair under $${A.budget}`;
    const Q2 = `It has to fit in a ${A.corner_in}-inch corner.`;
    const fits = A.cards.filter((c) => c.fits);
    let stage = 0, row = null;

    function addButton(p) {         // the chat card's own "Add to cart" (the same request as product_cards.js)
      const btn = node("button", "pc-add", "Add to cart"); btn.type = "button";
      btn.setAttribute("aria-label", `Add ${p.name} to cart`);
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          const csrf = (document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || "";
          const r = await fetch(`/cart/add-json/${p.id}/`, { method: "POST", headers: { "X-CSRFToken": csrf } });
          const d = await r.json();
          if (!r.ok) throw new Error(d.error || "Couldn't add it.");
          btn.textContent = `✓ In cart · ${d.quantity}`; btn.classList.add("added");
          const nav = document.querySelector('nav a[href="/cart/"]'); if (nav) nav.textContent = `Cart · ${d.count}`;
        } catch (e) { btn.textContent = e.message || "Couldn't add it."; }
        btn.disabled = false;
      });
      return btn;
    }
    function cards() {
      const wrap = node("div", "pc-wrap"); row = node("div", "pc-row");
      A.cards.forEach((p) => {
        const c = node("div", "pc"); c.dataset.fits = p.fits ? "1" : "0";
        const a = node("a", "pc-link"); a.href = `/products/${p.id}/`; a.title = p.name;
        const pic = node("span", "pc-pic"), img = node("img"); img.alt = ""; img.loading = "lazy";
        if (/^https:\/\//.test(p.image_url || "")) img.src = p.image_url;
        pic.append(img);
        const meta = node("span", "pc-meta");
        meta.append(node("b", null, `$${Number(p.price).toFixed(2)}`));
        if (p.rating) meta.append(node("span", "pc-rate", `★ ${p.rating.toFixed(1)}`));
        const w = node("span", "pc-w"); w.append(node("b", null, `${p.width_in} in`), " wide");
        a.append(pic, node("span", "pc-name", p.name), meta, w);
        c.append(a, addButton(p)); row.append(c);
      });
      wrap.append(row); return wrap;
    }
    function showResults() {         // stage 1: the first answer, with the follow-up to tap
      log.replaceChildren(); box.querySelector("textarea").value = "";
      say(log, "user", Q1);
      const m = say(log, "bot", `I found ${A.cards.length} ${A.words} accent chairs under $${A.budget}:`);
      m.classList.add("has-card"); m.append(cards());
      const f = node("div", "follow msg-in"), b = node("button", null, Q2); b.type = "button";
      f.append(node("span", "as-label", "Tap to ask"), b); log.append(f);
      b.addEventListener("click", narrow);
      stage = 1; scroll(log);
      return b;
    }
    async function narrow() {        // stage 2: the same cards, narrowed; the width that kept each one is underlined
      if (stage !== 1) return;
      stage = 2;
      log.querySelector(".follow")?.remove();
      say(log, "user", Q2);
      const typing = dots(log);
      await new Promise((ok) => setTimeout(ok, reduce ? 0 : 700));
      typing.remove();
      say(log, "bot", fits.length
        ? `${fits.length === 1 ? "This one is" : `These ${fits.length} are`} at most ${A.corner_in} inches wide, still ${A.words} and under $${A.budget}:`
        : `None of them is ${A.corner_in} inches wide or less.`);
      row.querySelectorAll('.pc[data-fits="0"]').forEach((c) => c.classList.add("out"));
      setTimeout(() => {
        row.querySelectorAll('.pc[data-fits="0"]').forEach((c) => c.remove());
        row.querySelectorAll(".pc-w").forEach((w) => sketch(w, "under", { time: .6 }));
        row.closest(".msg").scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
      }, reduce ? 0 : 650);
    }
    setup(chee, {
      reset() { stage = 0; log.replaceChildren(); box.querySelector("textarea").value = ""; },
      finish() { if (stage === 0) { log.querySelector(".dots")?.remove(); showResults(); } },
      async intro(token, wait) {
        if (!(await wait(400, token))) return;
        if (!(await typeAndSend(box, Q1, token, wait))) return;
        say(log, "user", Q1);
        const typing = dots(log);
        if (!(await wait(1100, token))) return;
        typing.remove();
        const chip = showResults();
        if (!(await wait(900, token))) return;
        sketch(chip.parentElement, "arrow", { time: .7 });   // "tap this"
      },
    });
  }

  // =====================================================================================================
  // 3 · Manage an order (sample data only: nothing here is sent anywhere)
  // =====================================================================================================
  const order = document.querySelector('[data-demo="order"]');
  if (order && data.order) {
    const box = order.querySelector(".mini"), log = box.querySelector(".mini-log"), status = order.querySelector(".so .pc-status");
    const ID = 1042, item = data.order, total = Number(item.price).toFixed(2);
    const Q = `Cancel my order #${ID}`;
    let stage = 0;
    const setStatus = (cancelled) => {
      status.className = "pc-status " + (cancelled ? "cancelled" : "processing");
      status.textContent = cancelled ? "Cancelled" : "Processing";
    };
    function card() {                // the real confirmation card's layout and buttons (base.html renderConfirmationCard)
      const cc = node("div", "cc"); cc.dataset.state = "open";
      cc.append(node("b", "cc-title", `Cancel order #${ID}?`));
      const items = node("ul", "cc-items"), li = node("li");
      li.append(node("span", null, `1 × ${item.name}`), node("span", "amt", `$${total}`)); items.append(li);
      const sums = node("dl", "cc-sums");
      sums.append(node("dt", null, "Order total"), node("dd", null, `$${total} CAD`), node("dt", null, "Refund"), node("dd", null, `$${total}`));
      const cons = node("ul", "cc-cons");
      ["The order is cancelled and won't ship.", "The refund goes back to the original payment method."].forEach((t) => cons.append(node("li", null, t)));
      const actions = node("div", "cc-actions");
      const yes = node("button", "cc-yes", "Confirm cancellation"), no = node("button", "cc-no", "Keep order");
      yes.type = no.type = "button"; actions.append(yes, no);
      const foot = node("div", "cc-foot", "Sample order: only you can confirm, and nothing real changes.");
      cc.append(items, sums, cons, actions, foot);
      const choose = (cancel) => {
        if (stage !== 1) return;
        stage = 2; actions.remove();
        cc.dataset.state = cancel ? "confirmed" : "kept";
        foot.textContent = cancel ? `Order #${ID} is cancelled. $${total} CAD will be refunded.` : `You kept order #${ID}. Nothing changed.`;
        setStatus(cancel);
        const ev = node("div", "msg event msg-in" + (cancel ? " ok" : ""), cancel ? `✓ Order #${ID} is cancelled.` : `• Order #${ID} is still active.`);
        log.append(ev); scroll(log);
        sketch(status, "ring", { time: .7 });               // what changed (or didn't)
      };
      yes.addEventListener("click", () => choose(true));
      no.addEventListener("click", () => choose(false));
      return cc;
    }
    function showCard() {            // stage 1: CHEE waits for the visitor's choice
      log.replaceChildren(); box.querySelector("textarea").value = "";
      say(log, "user", Q);
      const m = say(log, "bot", `Order #${ID} hasn't shipped yet, so it can be cancelled. Please check and confirm:`);
      m.classList.add("has-card"); const cc = card(); m.append(cc);
      stage = 1; scroll(log);
      return cc;
    }
    setup(order, {
      reset() { stage = 0; log.replaceChildren(); setStatus(false); status.querySelector(".pencil")?.remove(); box.querySelector("textarea").value = ""; },
      finish() { if (stage === 0) { log.querySelector(".dots")?.remove(); showCard(); } },
      async intro(token, wait) {
        if (!(await wait(500, token))) return;
        if (!(await typeAndSend(box, Q, token, wait))) return;
        say(log, "user", Q);
        const typing = dots(log);
        if (!(await wait(1100, token))) return;
        typing.remove();
        const cc = showCard();
        if (!(await wait(700, token))) return;
        sketch(cc.querySelector(".cc-actions"), "ring", { time: .8 });   // "your choice"
      },
    });
  }
})();
