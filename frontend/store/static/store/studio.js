// Room studio, on its own page (studio_full.html). On store pages this file only opens that page in another tab.
// Upload a room photo -> CHEE describes it -> choose up to 10 products (or let CHEE pick a set for a budget)
// -> see them in the room -> drag them / recolour them and update the preview -> ask about the room.
// Everything shown here is built with textContent (never HTML from the model or the server).
(() => {
  const panel = document.getElementById("assistant");
  const studio = document.getElementById("studio");
  if (!panel) return;

  const $ = (sel) => studio.querySelector(sel);
  const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const csrf = () => (document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || "";
  const roomUrl = (what) => studio.dataset.uploadUrl.replace(/upload\/$/, `rooms/${state.room}/${what}/`);
  const MAX_BYTES = 8 * 1024 * 1024;
  const MAX_ITEMS = 10;          // the same limit as the service: more objects make previews less faithful
  // the same colour names the service accepts (room_studio/app/images.py COLOURS)
  // swatches for the thumbnails (the same values as room_studio/app/images.py COLOURS)
  const SWATCH = { black: "#1e1e20", white: "#f0f0ec", grey: "#8c8c8c", beige: "#d6c4a6", brown: "#785032", red: "#be282d", pink: "#e696aa",
                   orange: "#e67828", yellow: "#ebc83c", "sage green": "#96aa8c", green: "#328246", teal: "#1e8282", blue: "#3264be",
                   navy: "#1e2850", purple: "#6e4696", gold: "#c8a046", silver: "#bec0c4", copper: "#b87346" };
  const COLOURS = ["black", "white", "grey", "beige", "brown", "red", "pink", "orange", "yellow", "sage green",
                   "green", "teal", "blue", "navy", "purple", "gold", "silver", "copper"];

  // the studio survives page changes (e.g. going to a product page and back) and is shared with the bigger window
  // (localStorage, kept in sync by the "storage" event at the end of this file), but it belongs to one demo
  // customer: switching customers or pressing "New chat" starts it again
  const KEY = "cheebag-studio";
  const owner = panel.dataset.customer || "guest";
  const fresh = () => ({ room: null, analysis: null, items: [], plan: null, renders: [], showing: null, chat: [], left: null,
                         source: state?.source || "store",      // "store": CheeBag's products, "shops": online shops
                         shopsOn: state?.shopsOn || null,       // the online shops to search (null: all of them)
                         owner });
  let state;
  state = fresh();
  try { state = { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch (e) {}
  if (state.owner !== owner) { state = undefined; state = fresh(); }    // another customer's studio: start clean
  // Day / Night: state.light is the time of day on screen (null: the photo's own); state.roomLight is what the
  // server says about the photo (its own time of day, and whether its other version is ready)
  state.light = null; delete state.night;
  (state.renders || []).forEach((r) => { if (r.nightId && !r.altId) r.altId = r.nightId; delete r.nightId; });   // older state
  if (!Array.isArray(state.items)) state.items = [];
  if (state.product) { if (!state.items.length) state.items = [state.product]; delete state.product; }   // older single-product state
  const newRoom = () => ({ ...fresh(), items: state.items });   // a new photo keeps the chosen products
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} };

  // store pages: Room studio isn't in the panel. "Room studio" and "See it in your room" open its page in another
  // tab (the same tab each time); a product is added to the studio first, through the shared state
  if (!studio) {
    const url = panel.dataset.studioUrl;
    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-open-studio], [data-studio-product]");
      if (b) {
        e.preventDefault();
        const id = b.dataset.studioProduct;
        if (id && !state.items.some((i) => String(i.id) === id) && state.items.length < MAX_ITEMS) {
          state.items.push({ id, name: b.dataset.name, price: b.dataset.price, image_url: b.dataset.image,
                             store: "CheeBag", link: `/products/${id}/` });
          save();
        }
        const win = window.open(url, "cheebag-studio");
        if (win) win.focus(); else location.href = url;     // pop-ups blocked: open it here instead
      }
      if (e.target.closest("[data-new-chat]")) { state = undefined; state = fresh(); save(); }   // a fresh start for the demo
    });
    return;
  }

  let busy = false;
  let selected = null;          // the item picked on the picture (its id), for the quick-edit box

  const status = (text) => { $("[data-st-status]").textContent = text || ""; };    // progress notes ("Uploading…")

  // ---------- the banner at the top of the studio: errors, limits and notices ----------
  // kinds: "error" (red: something failed), "limit" (amber: a daily or monthly limit), "warn" (amber: check what you
  // entered), "info" (neutral). It stays until it is dismissed or the next action starts.
  function banner(kind, message, title = "") {
    const b = $("[data-st-banner]");
    b.className = "st-banner " + kind;
    $("[data-st-banner-title]").textContent = title;
    $("[data-st-banner-msg]").textContent = message;
    b.hidden = false;
  }
  const clearBanner = () => { $("[data-st-banner]").hidden = true; };
  // CHEE decided the photo isn't a room: no previews or sets for it (rooms analysed before this check count as rooms)
  const notRoom = () => state.analysis?.is_room === false;
  const warnNotRoom = () => banner("warn", "CHEE can only place products in a photo of a room or living space, such as a living room, "
    + "bedroom, kitchen or patio. Please upload a different photo.", "This doesn't look like a room");
  function showError(e) {
    // products the service no longer has (usually shop listings, which are only kept for a while): name them and
    // take them out of the picks, so the next try works
    const gone = e.status === 404 && /no longer available: ([\w,]+)/.exec(e.message || "");
    if (gone) {
      const ids = gone[1].split(","), names = state.items.filter((i) => ids.includes(String(i.id))).map((i) => short(i.name));
      state.items = state.items.filter((i) => !ids.includes(String(i.id))); save(); drawSelected();
      const many = names.length > 1;
      return banner("warn", `${names.length ? names.join(", ") : "A product"} ${many ? "are" : "is"} no longer available, so I took `
        + `${many ? "them" : "it"} out of your picks. Shop listings are only kept for a few hours: search the shops again to add `
        + `${many ? "them" : "it"} back.`, many ? "Some products have expired" : "A product has expired");
    }
    if (e.status === 429) return banner("limit", e.message, "Limit reached");
    if (e.status === 503) return banner("warn", e.message, "Not available yet");
    banner("error", e.message, e.status === 0 ? "Connection problem" : "Something went wrong");
  }

  // ---------- the loading screen over the photo while a preview is made ----------
  let loadingTimer;
  // steps: [[seconds, text], …] to change the title as the work goes on (the server does it all in one request)
  function loading(on, title, steps = []) {
    clearInterval(loadingTimer);
    $("[data-st-loading]").hidden = !on;
    $(".st-photo").classList.toggle("is-busy", on);
    $(".st-frame").setAttribute("aria-busy", String(on));
    $("[data-st-reset]").disabled = on;
    if (!on) return;
    $("[data-st-loading-title]").textContent = title;
    const start = Date.now(), clock = $("[data-st-loading-time]");
    clock.textContent = "0";
    loadingTimer = setInterval(() => {
      const secs = Math.round((Date.now() - start) / 1000);
      clock.textContent = String(secs);
      const step = steps.filter(([at]) => secs >= at).pop();
      if (step) $("[data-st-loading-title]").textContent = step[1];
    }, 1000);
    $(".st-photo").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  // wait until the new picture has loaded, so the loading screen doesn't lift on the old one
  const pictureLoaded = () => new Promise((resolve) => {
    const img = $("[data-st-img]");
    if (img.complete) return resolve();
    img.addEventListener("load", resolve, { once: true });
    img.addEventListener("error", resolve, { once: true });
  });

  async function api(url, options = {}) {
    const headers = { "X-CSRFToken": csrf(), ...(options.json ? { "Content-Type": "application/json" } : {}) };
    let res;
    try {
      res = await fetch(url, { method: options.method || "POST", headers, body: options.json ? JSON.stringify(options.json) : options.body });
    } catch (e) {
      throw Object.assign(new Error("Couldn't reach the store. Check your connection and try again."), { status: 0 });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong. Please try again."), { status: res.status });
    return data;
  }

  panel.classList.add("studio-on");      // the studio page: the panel shows the studio instead of the chat

  // ---------- 1. the photo ----------
  async function upload(file) {
    if (busy) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return banner("warn", "Please choose a JPG, PNG or WebP photo.");
    if (file.size > MAX_BYTES) return banner("warn", "That photo is too big. Please use one under 8 MB.");
    busy = true; clearBanner(); status("Uploading your photo…");
    $("[data-st-start]").classList.add("is-busy");
    const form = new FormData(); form.append("photo", file);
    try {
      const data = await api(studio.dataset.uploadUrl, { body: form });
      state = { ...newRoom(), room: data.room_id };
      save(); draw(); status("");
      await analyze();
    } catch (e) { status(""); showError(e); }
    $("[data-st-start]").classList.remove("is-busy");
    busy = false; drawSelected();   // the button was drawn while busy: draw it again now that the photo is in
  }

  async function analyze() {
    const box = $("[data-st-analysis]");
    box.replaceChildren(node("p", "st-small", "CHEE is looking at your room…"));
    try { state.analysis = await api(roomUrl("analyze")); save(); }
    catch (e) { box.replaceChildren(node("p", "st-small err", e.message)); watchRoomLight(); return; }
    drawAnalysis();
    watchRoomLight();          // the photo's other-light version is being made in the background
  }

  // ---------- the room photo at the other time of day (made in the background after the upload) ----------
  const baseLight = () => state.roomLight?.photo || "day";       // the photo's own time of day
  const viewLight = () => state.light || baseLight();
  const isAlt = () => viewLight() !== baseLight();
  let lightTimer = null;
  async function watchRoomLight(tries = 60) {
    clearTimeout(lightTimer);
    if (!state.room) return;
    const room = state.room;
    try { state.roomLight = await api(roomUrl("light"), { method: "GET" }); }
    catch (e) { if (room === state.room) { state.roomLight = { ...(state.roomLight || {}), state: "failed", message: e.message }; drawPhoto(); } return; }
    if (room !== state.room) return;                              // another photo meanwhile
    save();
    if (!current()) drawPhoto();                                  // "Your room" is showing: it may switch now
    if (state.roomLight.state === "working" && tries > 0) lightTimer = setTimeout(() => watchRoomLight(tries - 1), 3000);
  }

  // the description with its key words in bold (materials, colours, light, the room's main features); text nodes only
  const KEYWORDS = ("empty bright dark cosy cozy airy spacious small large modern minimal minimalist scandinavian rustic industrial " +
    "white black grey gray beige cream brown green blue navy sage oak walnut pine brass gold copper marble concrete brick linen velvet wood wooden " +
    "walls? floors? flooring windows? skylight sunlight daylight ceilings? sconces fireplace rug sofa bed desk plants").split(" ").join("|");
  const KEY_RUN = new RegExp(`\\b(?:${KEYWORDS})(?:\\s+(?:${KEYWORDS}))*\\b`, "gi");   // neighbouring key words become one bold phrase
  function emphasise(text) {
    const out = []; let last = 0, runs = 0;
    for (const m of text.matchAll(KEY_RUN)) {
      if (runs++ === 6) break;                                   // a few, so they still stand out
      out.push(text.slice(last, m.index), node("b", null, m[0])); last = m.index + m[0].length;
    }
    out.push(text.slice(last));
    return out;
  }

  function drawAnalysis() {
    const a = state.analysis, box = $("[data-st-analysis]");
    if (!a) return;
    // compact: the heading with the room type and style, and the room's colours as small dots (name and code on hover)
    const top = node("div", "st-readhead"), head = node("div", "st-tags");
    [a.room_type, a.style].filter(Boolean).forEach((t) => head.append(node("span", "st-tag", t)));
    top.append(node("b", "st-h", "CHEE's read"), head);
    const parts = [top];
    // the room's colours: one rounded paint strip, each colour named on it (dark or light text to suit it); code on hover
    const colours = (a.colours || []).filter((c) => c && /^#[0-9a-f]{6}$/i.test(c.hex));
    if (colours.length) {
      const strip = node("div", "st-colours"); strip.setAttribute("aria-label", "The room's colours");
      colours.forEach((c) => {
        const [r, g, b] = [1, 3, 5].map((k) => parseInt(c.hex.slice(k, k + 2), 16));
        const seg = node("span", (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "dark" : "light", c.name || "");
        seg.style.background = c.hex; seg.title = `${c.name || ""} ${c.hex.toUpperCase()}`.trim();
        strip.append(seg);
      });
      parts.push(strip);
    }
    if (a.summary) {
      // up to three lines; a "more" link only when it's longer, to open the rest
      const p = node("p", "st-read-summary"), more = node("button", "st-more", "more"); more.type = "button"; more.hidden = true;
      p.append(...emphasise(a.summary));
      more.addEventListener("click", () => { const open = p.classList.toggle("open"); more.textContent = open ? "less" : "more"; });
      new ResizeObserver(() => { more.hidden = !p.classList.contains("open") && p.scrollHeight <= p.clientHeight + 1; }).observe(p);
      parts.push(p, more);
    }
    // the free spots and what's already there, each folded away under one line; open one to see its chips
    const fold = (label, list, cls) => {
      const d = node("details", "st-fold"), chips = node("div", cls);
      list.forEach((t) => chips.append(node("span", null, t)));
      d.append(node("summary", null, `${label} · ${list.length}`), chips);
      return d;
    };
    const folds = node("div", "st-folds");
    if ((a.free_spots || []).length) folds.append(fold("Free spots", a.free_spots, "st-spots"));
    if ((a.items || []).length) folds.append(fold("Already there", a.items, "st-have"));
    if (folds.children.length) parts.push(folds);
    box.replaceChildren(...parts);

    // CHEE's ideas: what's missing, with a reason; "Find one" lists real products for it
    const ideas = $("[data-st-ideas]");
    if ((a.missing || []).length) {
      const ul = node("ul", "st-missing");
      a.missing.forEach((m) => {
        const li = node("li"), row = node("div", "st-miss"), text = node("div");
        text.append(node("b", null, m.item), node("span", null, m.reason));
        const find = node("button", null, "Find one"); find.type = "button";
        find.addEventListener("click", () => findMissing(m, li, find));
        row.append(text, find); li.append(row); ul.append(li);
      });
      ideas.replaceChildren(ul);
    } else {
      ideas.replaceChildren(node("p", "st-small", "CHEE has no ideas for this photo yet. Try Search or Fit a budget."));
    }
    $("[data-st-plan] button").disabled = notRoom();
    if (notRoom()) warnNotRoom();
  }

  function drawPhoto() {
    const img = $("[data-st-img]"), sw = $("[data-st-switch]"), cap = $("[data-st-caption]");
    const shown = state.renders.find((r) => r.id === state.showing);
    const alt = isAlt(), other = state.roomLight?.other || "night", roomReady = state.roomLight?.state === "ready";
    const roomMaking = alt && ["working", "none"].includes(state.roomLight?.state || "none");
    // a preview: its other-light version once made; "Your room": the photo at the other time of day once it's ready
    img.src = roomUrl("image") + (shown ? `?render=${alt && shown.altId ? shown.altId : shown.id}` : alt && roomReady ? `?light=${other}` : "");
    $("[data-st-light]").hidden = !state.room;
    studio.querySelectorAll("[data-st-light-btn]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.stLightBtn === viewLight())));
    sw.replaceChildren();
    if (state.renders.length) {
      const [prev, last] = state.renders.slice(-2).length === 2 ? state.renders.slice(-2) : [null, state.renders[0]];
      const choices = [["Your room", null]];
      if (prev) choices.push(["Previous", prev.id]);
      choices.push([last.updated ? "Updated" : `With ${short(last.label)}`, last.id]);
      choices.forEach(([label, id]) => {
        const b = node("button", state.showing === id ? "on" : "", label); b.type = "button";
        if (id ? altMaking(id) : roomMaking) { b.classList.add("making"); b.title = `Its ${viewLight()} view is being made`; }
        b.addEventListener("click", () => { state.showing = id; selected = null; save(); drawPhoto(); });
        sw.append(b);
      });
    }
    drawPins(); drawAdjust(); drawLayout();
    // the other-light view of what's showing is still being made: say so over the picture
    const makingNow = shown ? altMaking(shown.id) : roomMaking;
    $("[data-st-making]").hidden = !makingNow;
    $("[data-st-making-title]").textContent = `Making the ${viewLight()} view of ${shown ? "this preview" : "your room"}…`;
    const word = (l) => l[0].toUpperCase() + l.slice(1);
    cap.textContent = !shown
      ? (!alt ? "" : roomReady ? `${word(viewLight())} view of your room (AI preview).`
         : state.roomLight?.state === "failed" ? (state.roomLight.message || `The ${viewLight()} view of your room couldn't be made.`)
         : `Making the ${viewLight()} view of your room…`)
      : alt && !shown.altId && shown.altError ? shown.altError
      : alt && !shown.altId && altMaking(shown.id) ? `Making the ${viewLight()} view of this preview…`
      : shown.demo ? "Demo preview: no image model is set up yet."
      : alt && shown.altId ? `${word(viewLight())} view (AI preview). Switch to ${word(baseLight())} to make changes.`
      : "AI preview: the real products and their sizes may differ.";
  }
  const short = (name) => (name.length > 28 ? name.slice(0, 26) + "…" : name);

  // ---------- where products come from: CheeBag or online shops ----------
  const shopsMode = () => state.source === "shops";
  // the online shops Room Studio searches (the same list as room_studio/app/shops.py SHOPS); the customer can pick
  const SHOPS = ["IKEA", "Wayfair", "Structube", "Article", "EQ3", "Walmart", "Best Buy", "Amazon.ca", "Canadian Tire",
                 "The Home Depot", "HomeSense", "CB2", "West Elm", "Crate & Barrel"];
  const shopsOn = () => (Array.isArray(state.shopsOn) ? SHOPS.filter((s) => state.shopsOn.includes(s)) : SHOPS);
  const shopsParam = () => (shopsOn().length < SHOPS.length ? shopsOn() : []);     // sent with searches; empty: all
  function drawShops() {
    const on = shopsOn(), btn = $("[data-st-shops-btn]");
    btn.hidden = !shopsMode();
    if (!shopsMode()) { $("[data-st-shops-pick]").hidden = true; btn.setAttribute("aria-expanded", "false"); }
    $("[data-st-shops-count]").textContent = on.length === SHOPS.length ? "All shops" : `${on.length} of ${SHOPS.length} shops`;
    btn.classList.toggle("narrowed", on.length < SHOPS.length);
    $("[data-st-shops-note]").textContent = on.length
      ? `Searching ${on.length === SHOPS.length ? "" : `${on.length} of ${SHOPS.length} shops: `}${on.join(", ")}, through Google Shopping. `
        + "CheeBag doesn't sell these items; prices are as listed when searched."
      : "No shops picked: choose at least one with the Shops button.";
    $("[data-st-shops-list]").replaceChildren(...SHOPS.map((s) => {
      const label = node("label", "st-shop"), box = node("input"); box.type = "checkbox"; box.checked = on.includes(s);
      box.addEventListener("change", () => setShops(box.checked ? [...on, s] : on.filter((o) => o !== s)));
      label.append(box, node("span", null, s));
      return label;
    }));
  }
  // a new pick of shops: saved, and the last search runs again for them (free: the service has it cached)
  function setShops(list) {
    state.shopsOn = list.length === SHOPS.length ? null : list; save(); drawShops();
    const q = $("[data-st-search]").value.trim();
    if (shopsMode() && q.length >= 2 && list.length) search(q);
  }
  $("[data-st-shops-btn]").addEventListener("click", () => {
    const pick = $("[data-st-shops-pick]"); pick.hidden = !pick.hidden;
    $("[data-st-shops-btn]").setAttribute("aria-expanded", String(!pick.hidden));
  });
  $("[data-st-shops-all]").addEventListener("click", () => setShops(SHOPS));
  $("[data-st-shops-none]").addEventListener("click", () => setShops([]));
  // the customer picks a source: it's saved and the old budget plan goes (it was for the other source)
  function setSource(source) {
    state.source = source; state.plan = null; save();
    showSource();
  }
  // drawing only, never saving: draw() calls this, and draw() runs when the other window changes the studio
  // (saving here would make the two windows redraw each other forever)
  function showSource() {
    const source = state.source;
    studio.querySelectorAll("[data-st-source]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.stSource === source)));
    $("[data-st-shops-note]").hidden = !shopsMode();
    drawShops();
    const box = $("[data-st-search]"); box.value = "";
    box.placeholder = shopsMode() ? "Search the shops, e.g. floor lamp, then Enter" : "Search products, e.g. kettle";
    $("[data-st-results]").replaceChildren(shopsMode() ? node("p", "st-small", "Type what you're looking for and press Enter.") : "");
    if (!shopsMode()) search("");
    drawPlan();
  }
  const storeLabel = (p) => (p.store && p.store !== "CheeBag" ? p.store : "");

  // ---------- 2. choose products and preview them ----------
  let searchTimer;
  async function search(q) {
    const list = $("[data-st-results]");
    if (shopsMode() && q.length < 2) return;     // shop searches cost money: only on Enter, never while typing
    if (shopsMode() && !shopsOn().length) return list.replaceChildren(node("p", "st-small", "Pick at least one shop with the Shops button."));
    if (shopsMode()) list.replaceChildren(node("p", "st-small", "Searching the shops…"));
    try {
      const url = shopsMode() ? studio.dataset.shopsUrl : studio.dataset.productsUrl;
      const only = shopsMode() && shopsParam().length ? `&shops=${encodeURIComponent(shopsParam().join(","))}` : "";
      const data = await api(`${url}?q=${encodeURIComponent(q)}${only}`, { method: "GET" });
      list.replaceChildren(...data.products.map(productRow));
      if (!data.products.length) list.replaceChildren(node("p", "st-small", shopsMode()
        ? "None of our 14 shops came up for that. Try other words." : "No products match that search."));
      drawSelected();
    } catch (e) {
      list.replaceChildren(node("p", "st-small err", e.message));
      if (e.status === 429) showError(e);      // e.g. today's shop searches are used up
    }
  }

  // one product in a list: click to add it to the preview, click again to take it out
  function productRow(p) {
    const b = node("button", "st-item" + (has(p.id) ? " on" : "")); b.type = "button"; b.dataset.id = p.id;
    const img = node("img"); img.src = p.image_url || ""; img.alt = ""; img.loading = "lazy";
    const name = node("span", "st-name", p.name);
    if (storeLabel(p)) name.prepend(node("em", "st-store", storeLabel(p)));
    b.append(img, name, node("span", "st-price", `$${p.price}`), node("span", "st-add", "+"));
    b.addEventListener("click", () => (has(p.id) ? remove(p.id) : add(p)));
    return b;
  }

  // "Find one" under a missing item: that category's products, right there
  async function findMissing(m, li, btn) {
    const open = li.querySelector(".st-found");
    if (open) { open.remove(); btn.textContent = "Find one"; return; }
    const box = node("div", "st-results st-found"); li.append(box); btn.textContent = "Hide";
    const byCategory = !shopsMode() && m.category && m.category !== "other";
    const url = shopsMode() ? studio.dataset.shopsUrl : studio.dataset.productsUrl;
    box.replaceChildren(node("p", "st-small", shopsMode() ? "Searching the shops…" : "Loading…"));
    try {
      const only = shopsMode() && shopsParam().length ? `&shops=${encodeURIComponent(shopsParam().join(","))}` : "";
      const data = await api(`${url}?${byCategory ? "category" : "q"}=${encodeURIComponent(byCategory ? m.category : m.item)}${only}`, { method: "GET" });
      // closest names first: for "floor lamp", floor lamps before table lamps
      const words = m.item.toLowerCase().split(/\s+/), score = (p) => words.filter((w) => p.name.toLowerCase().includes(w)).length;
      box.replaceChildren(...[...data.products].sort((a, b) => score(b) - score(a)).map(productRow));
      if (!data.products.length) box.replaceChildren(node("p", "st-small", shopsMode()
        ? "None of our shops came up for that." : "CheeBag doesn't sell this yet. Switch to Online shops to look there."));
    } catch (e) {
      box.replaceChildren(node("p", "st-small err", e.message));
      if (e.status === 429) showError(e);
    }
  }

  // ids are text: "123" for CheeBag products, "s…" for shop listings
  const has = (id) => state.items.some((i) => String(i.id) === String(id));
  const slim = (p) => ({ id: String(p.id), name: p.name, price: p.price, image_url: p.image_url,
                         store: p.store || "CheeBag", link: p.link || `/products/${p.id}/` });
  const money = (n) => `$${n.toFixed(2)}`;
  const total = (items) => items.reduce((sum, i) => sum + Number(i.price), 0);

  function add(p) {
    if (has(p.id)) return;
    if (state.items.length >= MAX_ITEMS) return banner("warn", `You can place up to ${MAX_ITEMS} products in one preview. Remove one to add another.`);
    const render = shown(), inIt = render?.items.find((i) => String(i.id) === String(p.id));
    if (inIt) return setEdit(render, inIt, { remove: false });       // back in the preview it's already in
    state.items.push(slim(p)); save(); drawSelected(); bump();
  }
  // a short glow on "Your picks", so an added product is noticed without moving the page
  function bump() {
    const tray = $("[data-st-tray]");
    tray.classList.remove("bump"); void tray.offsetWidth; tray.classList.add("bump");
  }
  function remove(id) {
    const render = shown(), inIt = render?.items.find((i) => String(i.id) === String(id));
    if (inIt) return setEdit(render, inIt, { remove: true });        // in the preview: it will be taken out of it
    state.items = state.items.filter((i) => String(i.id) !== String(id)); save(); drawSelected();
  }
  // the preview on screen, if any (the night view counts as its day preview); null while "Your room" is showing
  const shown = () => { const r = current(); return r && r.items ? r : null; };
  // picks that aren't in the preview on screen yet: they get added to it
  const newPicks = (render) => state.items.filter((i) => !render.items.some((r) => String(r.id) === String(i.id)));

  function drawSelected() {
    const render = shown();
    if (render) return drawTray(render);        // a preview is showing: the list is what's in it, plus new picks
    $("[data-st-tray-title]").textContent = "Your picks";
    ["[data-st-adjust-items]", "[data-st-note]", "[data-st-tray-foot]", "[data-st-adjust-help]"].forEach((q) => { $(q).hidden = true; });
    $("[data-st-render]").hidden = false; $("[data-st-render]").classList.remove("has-changes");
    const box = $("[data-st-selected]"), go = $("[data-st-render]"), n = state.items.length;
    box.replaceChildren(...state.items.map((i) => {
      const thumb = node("div", "st-thumb");
      thumb.title = `${storeLabel(i) ? storeLabel(i) + " · " : ""}${i.name} · $${i.price}`;
      const img = node("img"); img.src = i.image_url || ""; img.alt = i.name;
      const x = node("button", "st-x", "×"); x.type = "button"; x.setAttribute("aria-label", `Remove ${i.name}`);
      x.addEventListener("click", () => remove(i.id));
      thumb.append(img, x);
      return thumb;
    }));
    box.hidden = !n;
    $("[data-st-tray-empty]").hidden = !!n;
    $("[data-st-count]").textContent = n ? `${n} of ${MAX_ITEMS} · total ${money(total(state.items))} CAD` : `up to ${MAX_ITEMS} in one preview`;
    studio.querySelectorAll(".st-item").forEach((b) => b.classList.toggle("on", has(b.dataset.id)));
    studio.querySelectorAll("[data-add-id]").forEach((b) => {
      const on = has(b.dataset.addId);
      b.classList.toggle("on", on); b.textContent = on ? "✓ Added" : "Add to my room";
    });
    if (!busy) go.textContent = n > 1 ? `Show these ${n} in my room` : "Show it in my room";
    go.disabled = busy || !n || !state.room || notRoom();
    $("[data-st-left]").textContent = state.left == null ? "" : `${state.left} preview${state.left === 1 ? "" : "s"} left today`;
  }

  async function preview() {
    if (busy || !state.items.length || !state.room) return;
    if (notRoom()) return warnNotRoom();
    busy = true; clearBanner();
    const items = [...state.items];
    const go = $("[data-st-render]"); go.disabled = true; go.textContent = "Making your preview…"; go.classList.add("is-loading");
    loading(true, items.length > 1 ? `CHEE is planning the layout for your ${items.length} products…`
                                   : `CHEE is planning where ${short(items[0].name)} goes…`, PREVIEW_STEPS);
    try {
      const data = await api(roomUrl("render"), { json: { product_ids: items.map((i) => String(i.id)) } });
      // CHEE's layout: items start where it put them (not "moved" until the customer drags them)
      const edits = {}, warnings = [];
      (data.layout || []).forEach((l) => {
        edits[l.product_id] = { x: l.x, y: l.y };
        const item = items.find((i) => String(i.id) === String(l.product_id));
        if (l.warning && item) warnings.push({ name: item.name, text: l.warning });
      });
      state.renders.push({ id: data.render_id, label: items.length > 1 ? `${items.length} products` : items[0].name,
                           demo: data.demo, items, edits, notes: data.layout_notes || "", warnings,
                           info: infoFrom(data, {}), checked: data.checked, fixed: data.fixed || [] });
      state.showing = data.render_id; state.left = data.renders_left; state.light = null;
      save(); drawPhoto();
      await pictureLoaded();
    } catch (e) { showError(e); }
    loading(false); go.classList.remove("is-loading");
    busy = false; drawSelected();
  }

  // ---------- adjusting a preview: click an item on the picture, recolour / remove / drag it, update ----------
  const current = () => state.renders.find((r) => r.id === state.showing);
  // a preview's other-light view (or one being made): look, don't edit
  const nightOn = () => !!(isAlt() && current() && (current().altId || altMaking(current().id)));
  const cap = (c) => c[0].toUpperCase() + c.slice(1);
  const PREVIEW_STEPS = [[8, "Drawing your products into the room…"], [35, "Checking each product against its photo…"],
                         [55, "Fixing what didn't match…"]];

  // per product, from the server: its real colour, colours CHEE suggests for this room, and the check's result
  // (where it is in the picture, and whether it matches the real product). Earlier suggestions are kept.
  function infoFrom(data, before) {
    const info = {};
    (data.items || []).forEach((it) => {
      const old = before[it.product_id] || {};
      info[it.product_id] = { sold: it.colour_sold || old.sold || "", colours: it.colours?.length ? it.colours : old.colours || [],
                              box: it.box || null, point: it.point || null, ok: it.ok, note: it.note || "" };
    });
    return info;
  }

  // CHEE's layout notes and its check of each product, for the preview on screen
  function drawLayout() {
    const card = $("[data-st-layout]"), render = current();
    const checks = render ? render.items.filter((i) => render.info?.[i.id]?.note) : [];
    card.hidden = !render || (!render.notes && !(render.warnings || []).length && !checks.length);
    if (card.hidden) return;
    const parts = [];
    if (render.notes || (render.warnings || []).length) parts.push(node("b", "st-h", "CHEE's layout"));
    if (render.notes) parts.push(node("p", null, render.notes));
    (render.warnings || []).forEach((w) => {
      const p = node("p", "st-warn"); p.append(node("b", null, w.name + ": "), w.text); parts.push(p);
    });
    if (checks.length) {
      parts.push(node("b", "st-h st-h2", "CHEE's check against the real products"));
      const ul = node("ul", "st-checks");
      checks.forEach((item) => {
        const info = render.info[item.id], li = node("li", info.ok === false ? "bad" : "good");
        li.append(node("span", "st-tick", info.ok === false ? "!" : "✓"), node("b", null, short(item.name)), " " + info.note);
        ul.append(li);
      });
      parts.push(ul);
      if ((render.fixed || []).length) parts.push(node("p", "st-small", `CHEE redrew ${render.fixed.map(short).join(", ")} because ${render.fixed.length > 1 ? "they" : "it"} didn't match the first time.`));
    }
    card.replaceChildren(...parts);
  }

  // where an item is on the picture, in % (left, top, right, bottom): the check's box, moved along if the item was
  // dragged; without a box, a small area around CHEE's planned spot (or spread along the bottom)
  function boxOf(render, item, i) {
    const e = render.edits[item.id] || {}, b = render.info?.[item.id]?.box, p = render.info?.[item.id]?.point;
    if (b) {
      // centred on the spot where the marker goes: where it was dragged, else the check's point on the product
      const w = b[2] - b[0], h = b[3] - b[1], [x, y] = e.moved ? [e.x, e.y] : p || [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      return [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
    }
    let x = e.x, y = e.y;
    if (x == null) { const n = render.items.length, slot = 100 / Math.max(n, 3); x = (100 - slot * n) / 2 + slot * (i + 0.5); y = 78; }
    return [x - 7, y - 9, x + 7, y + 9];
  }
  const changeCount = (render) => render.items.filter((item) => {
    const e = render.edits[item.id] || {};
    return e.moved || e.remove || (e.colour || null) !== (e.shown || null);
  }).length;

  function setEdit(render, item, patch) {
    const before = render.edits[item.id] || {};
    if (patch.moved && !before.moved) {     // remember where it is now, so the image model takes it away from there
      const b = boxOf(render, item, render.items.indexOf(item));
      patch = { ...patch, fromX: Math.round((b[0] + b[2]) / 2), fromY: Math.round((b[1] + b[3]) / 2) };
    }
    render.edits[item.id] = { ...before, ...patch };
    if ("remove" in patch && render === shown()) {
      state.items = state.items.filter((i) => String(i.id) !== String(item.id));
      if (!patch.remove) state.items.push(slim(item));
    }
    save(); drawPins(); drawAdjust();
  }

  // the colour list: the colour it is sold in, then AI-preview colours (CHEE's picks for this room first)
  function colourSelect(render, item) {
    const info = render.info?.[item.id] || {}, edit = render.edits[item.id] || {};
    const select = node("select"); select.setAttribute("aria-label", `Colour for ${item.name}`);
    const group = (label, options) => {
      const g = node("optgroup"); g.label = label;
      options.forEach(([value, text]) => { const o = node("option", null, text); o.value = value; o.selected = (edit.colour || "") === value; g.append(o); });
      select.append(g);
    };
    const sold = (info.sold || "").slice(0, 30);
    group("Available", [["", sold ? `${sold} (as sold)` : "Original (as sold)"]]);
    const picks = (info.colours || []).filter((c) => COLOURS.includes(c));
    if (picks.length) group("AI preview · suits your room", picks.map((c) => [c, `${cap(c)} ✦`]));
    group("AI preview · other colours", COLOURS.filter((c) => !picks.includes(c)).map((c) => [c, cap(c)]));
    select.addEventListener("change", () => setEdit(render, item, { colour: select.value || null }));
    return select;
  }
  function removeButton(render, item) {
    const removing = !!render.edits[item.id]?.remove;
    const b = node("button", removing ? "st-undo" : "st-remove", removing ? "Undo remove" : "Remove"); b.type = "button";
    b.addEventListener("click", () => setEdit(render, item, { remove: !removing }));
    return b;
  }

  // the items on the picture: a box around each one with its photo as a handle. Click to edit, drag to move.
  let showPins = true;   // the "Hide pointers" button: the picture on its own, without dots
  function drawPins() {
    const layer = $("[data-st-pins]"), quick = $("[data-st-quick]"), toggle = $("[data-st-pins-toggle]"), render = current();
    layer.replaceChildren(); quick.replaceChildren(); quick.hidden = true;
    const ready = render && render.items && !nightOn();
    toggle.hidden = !ready;
    toggle.textContent = showPins ? "Hide pointers" : "Show pointers";
    toggle.setAttribute("aria-pressed", String(!showPins));
    layer.hidden = !showPins;
    if (!ready || !showPins) return;
    render.items.forEach((item, i) => {
      const e = render.edits[item.id] || {}, info = render.info?.[item.id] || {};
      const box = boxOf(render, item, i);
      const mark = node("div", "st-mark" + (selected === item.id ? " on" : "") + (e.moved ? " moved" : "")
                               + (e.remove ? " removing" : "") + (info.ok === false ? " bad" : ""));
      // a dot on the item's centre; its photo shows above it (below it near the top, inwards near the sides)
      const put = (b) => {
        const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
        mark.style.left = cx + "%"; mark.style.top = cy + "%";
        mark.classList.toggle("below", cy < 35); mark.classList.toggle("at-left", cx < 15); mark.classList.toggle("at-right", cx > 85);
      };
      put(box);
      const chip = node("button", "st-chip"); chip.type = "button";
      chip.setAttribute("aria-label", `${i + 1}: ${item.name}. Press to change its colour or remove it; arrow keys move it`);
      chip.append(node("span", "st-dot-n", String(i + 1)));
      const newColour = (e.colour || null) !== (e.shown || null) && SWATCH[e.colour];
      if (newColour) {                                   // a recoloured item: its dot shows the new colour
        const [r, g, b] = [1, 3, 5].map((k) => parseInt(newColour.slice(k, k + 2), 16));
        chip.style.background = newColour; chip.style.color = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "" : "#fff";
      }
      const tip = node("span", "st-tip");
      const img = node("img"); img.src = item.image_url || ""; img.alt = "";
      // a Remove button right in the popup (undo when it's already marked)
      const del = node("button", "st-tip-x", e.remove ? "↶ Undo remove" : "× Remove"); del.type = "button";
      del.setAttribute("aria-label", `${e.remove ? "Undo remove" : "Remove"}: ${item.name}`);
      del.addEventListener("click", (ev) => { ev.stopPropagation(); setEdit(render, item, { remove: !e.remove }); });
      const colour = colourSelect(render, item);          // the colour list right in the popup too
      colour.addEventListener("click", (ev) => ev.stopPropagation());
      tip.append(img, node("b", null, item.name), node("small", null, e.remove ? "Will be removed" : "Click to edit · drag to move"), colour, del);
      mark.append(chip, tip);

      // drag the dot to move the item; a click without moving opens the quick-edit bar
      mark.addEventListener("pointerdown", (ev) => {
        if (ev.button > 0 || ev.target.closest(".st-tip-x, .st-tip select")) return;     // the popup's Remove button and colour list aren't a drag
        ev.preventDefault(); mark.setPointerCapture(ev.pointerId);
        const area = layer.getBoundingClientRect(), x0 = ev.clientX, y0 = ev.clientY;
        let moved = false, now = box;
        const move = (m) => {
          const dx = (m.clientX - x0) / area.width * 100, dy = (m.clientY - y0) / area.height * 100;
          if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 4) return;
          moved = true; mark.classList.add("drag");
          const cx = Math.max(0, Math.min(100, (box[0] + box[2]) / 2 + dx)), cy = Math.max(0, Math.min(100, (box[1] + box[3]) / 2 + dy));
          const w = box[2] - box[0], h = box[3] - box[1];
          now = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]; put(now);
        };
        const up = () => {
          mark.removeEventListener("pointermove", move);
          if (!moved) { selected = selected === item.id ? null : item.id; drawPins(); return; }
          selected = item.id;
          setEdit(render, item, { x: Math.round((now[0] + now[2]) / 2), y: Math.round((now[1] + now[3]) / 2), moved: true });
        };
        mark.addEventListener("pointermove", move);
        mark.addEventListener("pointerup", up, { once: true });
      });
      chip.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selected = selected === item.id ? null : item.id; drawPins(); return focusChip(item.id); }
        if (ev.key === "Delete" || ev.key === "Backspace") { ev.preventDefault(); setEdit(render, item, { remove: !e.remove }); return focusChip(item.id); }
        const step = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[ev.key];
        if (!step) return;
        ev.preventDefault();
        const cx = (box[0] + box[2]) / 2 + step[0], cy = (box[1] + box[3]) / 2 + step[1];
        setEdit(render, item, { x: Math.round(Math.max(0, Math.min(100, cx))), y: Math.round(Math.max(0, Math.min(100, cy))), moved: true });
        focusChip(item.id);
      });
      layer.append(mark);

      if (selected === item.id) { quick.append(...quickEdit(render, item, i)); quick.hidden = false; }
    });
  }
  $("[data-st-pins-toggle]").addEventListener("click", () => { showPins = !showPins; selected = null; drawPins(); drawAdjust(); });
  const focusChip = (id) => {
    const render = current(), i = render.items.findIndex((it) => it.id === id);
    $("[data-st-pins]").querySelectorAll(".st-chip")[i]?.focus();
  };

  // the bar under the picture for the selected item: its colour, remove it, close (under the picture, so it never
  // covers other items)
  function quickEdit(render, item, i) {
    const name = node("span", "st-quick-name");
    const img = node("img"); img.src = item.image_url || ""; img.alt = "";
    name.append(img, node("span", "st-chip-n", String(i + 1)), node("b", null, item.name));
    const close = node("button", "st-pop-x", "×"); close.type = "button"; close.setAttribute("aria-label", "Close");
    close.addEventListener("click", () => { selected = null; drawPins(); drawAdjust(); });
    const info = render.info?.[item.id] || {};
    const help = node("small", info.ok === false ? "st-pop-bad" : null,
                      info.ok === false ? `${info.note}. Drag its dot on the picture to move it.` : "Drag its dot on the picture to move it.");
    return [name, close, colourSelect(render, item), removeButton(render, item), help];
  }

  // while a preview is showing, the list under the photo is what's in it (with the same controls as its dots:
  // easier on phones and with a keyboard), then the new picks that will be added to it. One button does it all.
  const drawAdjust = () => drawSelected();
  function drawTray(render) {
    // the picks are what the next preview should have: an item in this picture that isn't picked will be removed
    render.items.forEach((i) => { if (!has(i.id) && !(render.edits[i.id] || {}).remove) render.edits[i.id] = { ...(render.edits[i.id] || {}), remove: true }; });
    const night = nightOn(), adds = newPicks(render);
    $("[data-st-tray-title]").textContent = "In this preview";
    $("[data-st-selected]").hidden = true; $("[data-st-tray-empty]").hidden = true;
    const help = $("[data-st-adjust-help]"); help.hidden = false;
    help.textContent = night ? `${render.altId ? "This is" : "CHEE is making"} the ${viewLight()} view. Switch to ${cap(baseLight())} to make changes.`
      : "Drag a dot on the picture to move an item. Click a dot or a thumbnail for its colour and Remove, add new picks, then update.";
    const live = render.items.filter((i) => !(render.edits[i.id] || {}).remove);
    $("[data-st-count]").textContent = `${live.length + adds.length} of ${MAX_ITEMS} · total ${money(total([...live, ...adds]))} CAD`;
    $("[data-st-left]").textContent = state.left == null ? "" : `${state.left} preview${state.left === 1 ? "" : "s"} left today`;
    const list = $("[data-st-adjust-items]"); list.hidden = night;
    // one row of thumbnails: number, and a ring for what will change (moved, new colour, removed); new picks dashed.
    // Click a thumbnail to open its dot's popup on the picture (colour list and Remove).
    list.replaceChildren(...(night ? [] : [...render.items.map((item, i) => {
      const e = render.edits[item.id] || {}, info = render.info?.[item.id] || {};
      const recolour = (e.colour || null) !== (e.shown || null);
      const tags = [e.moved && "moved", recolour && `new colour: ${e.colour || "original"}`, e.remove && "removed",
                    info.ok === false && "doesn't match"].filter(Boolean);
      const b = node("button", "st-thumb" + (selected === item.id ? " on" : "") + (e.moved ? " moved" : "") + (e.remove ? " removing" : "")
                               + (info.ok === false ? " bad" : ""));
      b.type = "button"; b.title = [item.name, ...tags].join(" · "); b.setAttribute("aria-label", `${i + 1}. ${b.title}. Open its colour and Remove`);
      const img = node("img"); img.src = item.image_url || ""; img.alt = "";
      b.append(img, node("span", "st-chip-n", String(i + 1)));
      if (recolour && e.colour && SWATCH[e.colour]) { const dot = node("span", "st-thumb-c"); dot.style.background = SWATCH[e.colour]; b.append(dot); }
      b.addEventListener("click", () => { if (!showPins) { showPins = true; drawPins(); } focusChip(item.id); });
      return b;
    }), ...adds.map((item) => {
      // a new pick: not in the picture yet, added to it on update; its × drops it
      const b = node("span", "st-thumb st-thumb-new"); b.title = `${item.name} · new: added on update`;
      const img = node("img"); img.src = item.image_url || ""; img.alt = "";
      const x = node("button", "st-thumb-x", "×"); x.type = "button"; x.setAttribute("aria-label", `Don't add ${item.name}`);
      x.addEventListener("click", () => remove(item.id));
      b.append(img, node("span", "st-chip-n", "+"), x);
      return b;
    })]));
    $("[data-st-note]").hidden = night; $("[data-st-tray-foot]").hidden = night;
    // the button says what it will do
    const removes = render.items.filter((i) => (render.edits[i.id] || {}).remove).length;
    const others = changeCount(render) - removes;
    const parts = [adds.length && `add ${adds.length}`, removes && `remove ${removes}`, others && `${others} change${others > 1 ? "s" : ""}`].filter(Boolean);
    const btn = $("[data-st-render]"); btn.hidden = night;
    if (!busy) btn.textContent = parts.length ? `Update preview · ${parts.join(", ")}` : "Update preview";
    btn.classList.toggle("has-changes", parts.length > 0);
    btn.disabled = busy || notRoom() || !(live.length + adds.length);
    const fresh = $("[data-st-fresh]");
    fresh.textContent = `Start fresh: CHEE arranges all ${live.length + adds.length} again`;
    fresh.disabled = busy || !(live.length + adds.length);
    studio.querySelectorAll(".st-item").forEach((b) => b.classList.toggle("on", has(b.dataset.id)));
    studio.querySelectorAll("[data-add-id]").forEach((b) => {
      const on = has(b.dataset.addId);
      b.classList.toggle("on", on); b.textContent = on ? "✓ Added" : "Add to my room";
    });
  }

  async function updatePreview() {
    const render = current();
    if (busy || !render) return;
    const note = $("[data-st-note]").value.trim().slice(0, 300);
    const edits = render.items.map((item) => {
      const e = render.edits[item.id] || {};
      const colour = (e.colour || null) !== (e.shown || null) ? { colour: e.colour || "original" } : {};
      const from = e.moved && e.fromX != null ? { from_x: e.fromX, from_y: e.fromY } : {};
      return { product_id: String(item.id), ...(e.moved ? { x: e.x, y: e.y, ...from } : {}), ...colour, ...(e.remove ? { remove: true } : {}) };
    }).filter((e) => e.x != null || e.colour || e.remove);
    const adds = newPicks(render);
    adds.forEach((i) => edits.push({ product_id: String(i.id), add: true }));
    if (!edits.length && !note) return banner("warn", "Move, recolour, remove or add an item, or describe a change first.", "Nothing to update yet");
    busy = true; clearBanner(); selected = null;
    const btn = $("[data-st-render]"); btn.disabled = true; btn.textContent = "Updating your preview…"; btn.classList.add("is-loading");
    loading(true, adds.length ? `CHEE is adding ${adds.length > 1 ? `${adds.length} products` : short(adds[0].name)} to your room…` : "Updating your preview…",
            [[30, "Checking each product against its photo…"], [50, "Fixing what didn't match…"]]);
    try {
      const all = [...render.items, ...adds];
      const data = await api(roomUrl("render"), { json: { product_ids: all.map((i) => String(i.id)), edits, note, based_on: render.id } });
      const kept = all.filter((i) => data.product_ids.includes(String(i.id)));
      const spots = Object.fromEntries((data.layout || []).map((l) => [String(l.product_id), l]));
      // the new preview shows the chosen colours; items stay where they were; nothing is "changed" until edited again
      const newEdits = {}, info = infoFrom(data, render.info || {});
      kept.forEach((item) => {
        if (adds.includes(item)) {           // new in this preview: its dot starts where CHEE put it
          const l = spots[String(item.id)];
          newEdits[item.id] = { ...(l ? { x: l.x, y: l.y } : {}), colour: null, shown: null };
          return;
        }
        const i = render.items.indexOf(item), e = render.edits[item.id] || {}, b = boxOf(render, item, i);
        newEdits[item.id] = { x: Math.round((b[0] + b[2]) / 2), y: Math.round((b[1] + b[3]) / 2), colour: e.colour || null, shown: e.colour || null };
        if (!data.checked && info[item.id]) info[item.id].box = b.slice();      // no check this time: keep the old spot
        if (!info[item.id]) info[item.id] = { ...(render.info?.[item.id] || {}), box: render.info?.[item.id]?.box ? b : null };
      });
      const warnings = [...(render.warnings || []).filter((w) => kept.some((k) => k.name === w.name)),
        ...(data.layout || []).filter((l) => l.warning).map((l) => ({ name: kept.find((k) => String(k.id) === String(l.product_id))?.name || "", text: l.warning }))];
      state.renders.push({ ...render, id: data.render_id, demo: data.demo, items: kept, edits: newEdits, info, altId: null,
                           checked: data.checked, fixed: data.fixed || [], warnings, notes: data.layout_notes || render.notes,
                           label: `${kept.length} products`, updated: true });
      state.items = [...kept];                // the picks are now what's in the picture
      state.showing = data.render_id; state.left = data.renders_left; state.light = null;
      $("[data-st-note]").value = ""; save(); drawPhoto();
      await pictureLoaded();
    } catch (e) { showError(e); }
    loading(false); btn.classList.remove("is-loading");
    btn.disabled = false; busy = false; drawAdjust(); drawSelected();
  }

  // Day / Night. "Your room": the photo at the other time of day, made in the background after the upload.
  // A preview: its other-light view is made on first use. The one showing is made first (with the loading screen),
  // then the other versions in the switch are made in the background, so every version has it.
  const altJobs = new Set();                                        // preview ids whose other-light view is being made
  const altMaking = (id) => altJobs.has(id);
  function makeAlt(id) {
    const r = state.renders.find((x) => x.id === id);
    if (!r || !r.items || r.altId || altJobs.has(id)) return Promise.resolve();
    const light = baseLight() === "day" ? "night" : "day";
    altJobs.add(id); delete r.altError; drawPhoto();
    return api(roomUrl("render"), { json: { product_ids: r.items.map((i) => String(i.id)), based_on: id, light } })
      .then((data) => { const now = state.renders.find((x) => x.id === id); if (now) now.altId = data.render_id; state.left = data.renders_left; })
      .catch((e) => { const now = state.renders.find((x) => x.id === id);
                      if (now) now.altError = `The ${light} view of this preview couldn't be made: ${e.message}`; })
      .finally(() => { altJobs.delete(id); save(); if (!busy) { drawPhoto(); drawSelected(); } });
  }
  async function setLight(light) {
    if (busy || !state.room) return;
    selected = null;
    state.light = light === baseLight() ? null : light; save();
    drawPhoto();
    if (!isAlt()) return;
    if (state.roomLight?.state !== "ready") watchRoomLight();
    const first = current(), room = state.room;
    if (first && first.items && !first.altId && !altMaking(first.id)) {
      busy = true; clearBanner();
      loading(true, light === "night" ? "CHEE is turning the lights on…" : "CHEE is letting the daylight in…");
      await makeAlt(first.id);
      if (first.altError && !first.altId) { state.light = null; save(); banner("error", first.altError, "Couldn't change the light"); delete first.altError; }
      drawPhoto(); await pictureLoaded();
      loading(false); busy = false; drawSelected();
      if (!isAlt() || state.room !== room) return;
    }
    state.renders.slice(-2).forEach((r) => makeAlt(r.id));        // the other versions, in the background
  }

  // ---------- 3. let CHEE pick a set for a budget ----------
  async function planRoom(budget, wishes) {
    if (busy || !state.room) return;
    if (notRoom()) return warnNotRoom();
    if (!(budget >= 10 && budget <= 10000)) return banner("warn", "Enter a budget between $10 and $10,000.");
    busy = true; clearBanner();
    const box = $("[data-st-plan-result]"), btn = $("[data-st-plan] button");
    btn.disabled = true; btn.classList.add("is-loading");
    box.replaceChildren(node("p", "st-small", "CHEE is putting a set together…"));
    try {
      state.plan = await api(roomUrl("plan"), { json: { budget, wishes, source: state.source, shops: shopsParam() } }); save();
    } catch (e) { state.plan = null; showError(e); }
    btn.disabled = false; btn.classList.remove("is-loading"); busy = false; drawPlan(); drawSelected();
  }

  function drawPlan() {
    const box = $("[data-st-plan-result]"), plan = state.plan;
    if (!plan) return box.replaceChildren();
    const parts = [node("p", "st-reply", plan.reply)];
    plan.items.forEach((p) => parts.push(productCard(p, false)));
    if (plan.items.length) {
      parts.push(node("div", "st-total", `${plan.items.length} products · total $${plan.total} of your $${Number(plan.budget).toFixed(2)} CAD budget`));
      const act = node("div", "st-pact");
      const use = node("button", null, "Show this set in my room"); use.type = "button";
      use.addEventListener("click", () => { state.items = plan.items.slice(0, MAX_ITEMS).map(slim); save(); drawSelected(); preview(); });
      const pick = node("button", "ghost", "Use as my selection"); pick.type = "button";
      pick.addEventListener("click", () => {
        state.items = plan.items.slice(0, MAX_ITEMS).map(slim); save(); drawSelected(); bump();
      });
      act.append(use, pick); parts.push(act);
    }
    box.replaceChildren(...parts);
  }

  // a product suggested by CHEE, with its reason; withActions adds "Add to my room" and "View"
  function productCard(p, withActions = true) {
    const card = node("div", "st-pcard");
    const img = node("img"); img.src = p.image_url || ""; img.alt = "";
    const text = node("div");
    const name = node("b", null, p.name);
    if (storeLabel(p)) name.prepend(node("em", "st-store", storeLabel(p)));
    text.append(name, node("span", "st-price", `$${p.price}`), node("small", null, p.reason));
    card.append(img, text);
    if (withActions) {
      const actions = node("div", "st-pact");
      const addIt = node("button", "st-addit", has(p.id) ? "✓ Added" : "Add to my room"); addIt.type = "button";
      addIt.dataset.addId = p.id; addIt.classList.toggle("on", has(p.id));
      addIt.addEventListener("click", () => (has(p.id) ? remove(p.id) : add(p)));
      const view = node("a", null, storeLabel(p) ? `View at ${storeLabel(p)} ↗` : "View");
      view.href = slim(p).link;
      if (storeLabel(p)) { view.target = "_blank"; view.rel = "noopener noreferrer"; }   // another site: new tab
      actions.append(addIt, view);
      card.append(actions);
    }
    return card;
  }

  // ---------- 4. questions about the room ----------
  function drawMessage(m) {
    const log = $("[data-st-log]");
    const el = node("div", "st-msg " + (m.role === "user" ? "st-user" : "st-bot"));   // not "assistant": that is the panel's class
    el.append(node("div", "st-b", m.content));
    (m.products || []).forEach((p) => el.append(productCard(p)));
    log.append(el); log.scrollTop = log.scrollHeight;
  }

  async function ask(text) {
    text = (text || "").trim();
    if (!text || busy || !state.room) return;
    busy = true; clearBanner();
    const input = $("[data-st-form] textarea"); input.value = "";
    state.chat.push({ role: "user", content: text }); drawMessage(state.chat[state.chat.length - 1]);
    const typing = node("div", "st-msg st-bot"); typing.append(node("div", "st-b", "CHEE is thinking…")); $("[data-st-log]").append(typing);
    // the service accepts up to 20 messages and the first one must be the customer's
    let history = state.chat.slice(-19).map(({ role, content }) => ({ role, content }));
    while (history.length && history[0].role !== "user") history.shift();
    try {
      const data = await api(roomUrl("ask"), { json: { messages: history, product_ids: state.items.map((i) => String(i.id)), source: state.source,
                                                        shops: shopsParam() } });
      typing.remove();
      const m = { role: "assistant", content: data.reply, products: data.products || [] };
      state.chat.push(m); save(); drawMessage(m);
    } catch (e) {
      typing.remove(); state.chat.pop(); $("[data-st-log]").lastChild?.remove();
      input.value = text; showError(e);
    }
    busy = false;
  }

  // ---------- tabs ----------
  function showTab(tab) {
    state.tab = tab; save();
    studio.querySelectorAll("[data-st-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.stTab === tab)));
    studio.querySelectorAll("[data-st-panel]").forEach((p) => { p.hidden = p.dataset.stPanel !== tab; });
  }
  studio.querySelectorAll("[data-st-tab]").forEach((b) => b.addEventListener("click", () => {
    showTab(b.dataset.stTab);
    if (b.dataset.stTab === "pick") $("[data-st-search]").focus({ preventScroll: true });
  }));

  // ---------- drawing the whole tab ----------
  function draw() {
    const hasRoom = !!state.room;
    $("[data-st-start]").hidden = hasRoom;
    $("[data-st-room]").hidden = !hasRoom;
    const n = state.items.length;
    $("[data-st-intro]").textContent = n && !hasRoom
      ? `Upload a photo of your room to see ${n > 1 ? `your ${n} products` : state.items[0].name} in it. CHEE will also suggest what else would suit it.`
      : "Upload a photo of your room. CHEE looks at its style and colours, shows products in it, and can pick a set for your budget.";
    if (hasRoom) {
      drawPhoto(); drawAnalysis(); drawPlan();
      $("[data-st-log]").replaceChildren(); state.chat.forEach(drawMessage);
      showSource();
      showTab(["ideas", "pick", "plan", "ask"].includes(state.tab) ? state.tab : "ideas");
    }
    drawSelected();
  }

  // a room photo can expire on the server (after 6 hours): start again cleanly
  $("[data-st-img]").addEventListener("error", () => {
    if (!state.room) return;
    state = newRoom(); save(); draw();
    banner("info", "Room photos are deleted after 6 hours. Please upload it again.", "Your photo expired");
  });

  // ---------- events ----------
  const file = $("[data-st-file]");
  file.addEventListener("change", () => { if (file.files[0]) upload(file.files[0]); file.value = ""; });
  const drop = $("[data-st-drop]");
  ["dragover", "dragenter"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, () => drop.classList.remove("over")));
  drop.addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]); });
  studio.querySelectorAll("[data-st-sample]").forEach((b) => b.addEventListener("click", async () => {
    try {
      const res = await fetch(b.dataset.stSample);
      const blob = await res.blob();
      if (!res.ok || !blob.type.startsWith("image/")) throw new Error("no sample photo");   // e.g. a 404 page
      upload(new File([blob], "sample-room.jpg", { type: "image/jpeg" }));
    } catch (e) { banner("error", "The sample room photo is missing from the site. Please upload your own photo.", "Couldn't load the sample room"); }
  }));
  $("[data-st-reset]").addEventListener("click", () => { state = newRoom(); save(); clearBanner(); draw(); });
  $("[data-st-banner-close]").addEventListener("click", clearBanner);
  $("[data-st-search]").addEventListener("input", (e) => {
    if (shopsMode()) return;          // shop searches cost money, so they wait for Enter
    clearTimeout(searchTimer); searchTimer = setTimeout(() => search(e.target.value.trim()), 250);
  });
  $("[data-st-search]").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); clearTimeout(searchTimer); search(e.target.value.trim()); }
  });
  studio.querySelectorAll("[data-st-source]").forEach((b) => b.addEventListener("click", () => setSource(b.dataset.stSource)));
  $("[data-st-render]").addEventListener("click", () => (shown() ? updatePreview() : preview()));
  $("[data-st-fresh]").addEventListener("click", preview);
  studio.querySelectorAll("[data-st-light-btn]").forEach((b) => b.addEventListener("click", () => setLight(b.dataset.stLightBtn)));
  // a click on the picture outside the items closes the quick-edit box
  $(".st-frame").addEventListener("pointerdown", (e) => { if (selected && !e.target.closest(".st-mark")) { selected = null; drawPins(); drawAdjust(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && selected) { selected = null; drawPins(); drawAdjust(); } });
  $("[data-st-plan]").addEventListener("submit", (e) => {
    e.preventDefault();
    planRoom(Number(e.target.budget.value), e.target.wishes.value.trim().slice(0, 200) || null);
  });
  studio.querySelectorAll("[data-st-ask]").forEach((b) => b.addEventListener("click", () => ask(b.dataset.stAsk)));
  const form = $("[data-st-form]"), input = form.querySelector("textarea");
  form.addEventListener("submit", (e) => { e.preventDefault(); ask(input.value); });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(input.value); } });

  // the panel's ✕ closes this tab (or goes back to the store if it wasn't opened from the store)
  panel.querySelector(".x-close")?.addEventListener("click", () => { if (window.opener) window.close(); else location.href = "/"; });
  // store pages can change the studio too (e.g. "See it in your room" adds a product): redraw when they do
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || busy || e.newValue === JSON.stringify(state)) return;
    let next;
    try { next = JSON.parse(e.newValue || "{}"); } catch (err) { return; }
    if (next.owner && next.owner !== owner) return location.reload();    // another demo customer now: load them
    state = { ...fresh(), ...next, light: state.light }; selected = null; draw();
  });

  // "New chat" clears the studio too: a fresh start for the demo
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-new-chat]") || busy) return;
    state = undefined; state = fresh(); selected = null; save();
    $("[data-st-search]").value = ""; $("[data-st-note]").value = ""; $("[data-st-form] textarea").value = "";
    status(""); clearBanner(); draw();
  });

  draw();
  if (state.room) watchRoomLight();      // the photo's time of day, and its other version if it's ready by now
})();
