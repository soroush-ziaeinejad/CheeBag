"""CheeBag Room studio: upload a room photo, see a product in it, and ask CHEE what else would suit it.

Only Django talks to this service (it is not exposed to the internet). Django passes a random
visitor id from the visitor's session, and every room is tied to the visitor who uploaded it.

    POST /rooms?visitor=…                 body: the photo bytes   -> room id and size
    POST /rooms/{room_id}/analyze          {visitor}              -> room type, style, colours, free spots
    POST /rooms/{room_id}/render           {visitor, product_ids, edits?, note?, based_on?, light?}
                                           -> a preview of the room with 1-6 products (based_on: adjust an earlier one;
                                              edits can move, recolour or remove items; light: "night" or "day").
                                              A new preview is planned first (layout.py): the reply has CHEE's layout.
                                              Every preview is checked against the real products (check.py) and
                                              fixed once if needed: the reply says where each item is and how it matched.
    POST /rooms/{room_id}/ask              {visitor, messages, product_ids?, source?} -> reply + product cards
    POST /rooms/{room_id}/plan             {visitor, budget, wishes?, source?} -> a set of products within the budget
    GET  /rooms/{room_id}/image?visitor=…&render=r1                -> the photo or a preview (JPEG)
    GET  /rooms/{room_id}/image?visitor=…&light=night              -> the photo at the other time of day, once it's made
    GET  /rooms/{room_id}/light?visitor=…                          -> the photo's time of day, and whether its other
                                                                      version is ready (made in the background after upload)
    GET  /shops/search?visitor=…&q=…                               -> listings from the online shops

source is "store" (CheeBag's own products, the default) or "shops" (online shops, see shops.py).
Product ids are text: "123" for our products, "s1a2b3c4d5e6f" for shop listings.
"""
import io
import os
import re
import shutil
import threading
import time
from collections import Counter
from datetime import date
from typing import Annotated, Literal

import anthropic
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field

from . import catalog, check, layout, rooms, shops, store, vision
from .images import COLOURS, MAX_ITEMS, ImageError, get_provider

app = FastAPI(title="CheeBag · Room studio")
provider = get_provider()
CLAUDE_READY = bool(os.environ.get("ANTHROPIC_API_KEY"))

# daily limits, so a public demo can't run up the image and Claude bills
LIMITS = {
    "upload": int(os.environ.get("STUDIO_UPLOADS_PER_DAY", "10")),     # per visitor
    "render": int(os.environ.get("STUDIO_RENDERS_PER_DAY", "10")),     # per visitor
    "ask": int(os.environ.get("STUDIO_QUESTIONS_PER_DAY", "30")),      # per visitor
    "shop_search": int(os.environ.get("STUDIO_SHOP_SEARCHES_PER_DAY", "8")),   # per visitor (only paid, not cached)
}
# all visitors together (shop searches have a monthly budget instead: see shops.py)
TOTALS = {"render": int(os.environ.get("STUDIO_RENDERS_PER_DAY_TOTAL", "100"))}
usage = Counter()   # in memory: resets when the service restarts, which is fine for a demo


def use(kind, visitor):
    """Count one use of `kind` today, or refuse with 429 when the daily limit is reached.
    Returns how many uses this visitor has left today, or None when there's no per-visitor limit."""
    today = date.today().isoformat()
    if kind in LIMITS and usage[(today, kind, visitor)] >= LIMITS[kind]:
        raise HTTPException(429, f"You've reached today's limit for this demo ({LIMITS[kind]}). Please come back tomorrow.")
    if kind in TOTALS and usage[(today, kind, "*")] >= TOTALS[kind]:
        raise HTTPException(429, "The demo has made all of today's previews. Please come back tomorrow.")
    usage[(today, kind, visitor)] += 1
    if kind in TOTALS:
        usage[(today, kind, "*")] += 1
    return LIMITS[kind] - usage[(today, kind, visitor)] if kind in LIMITS else None


def give_back(kind, visitor):
    """A failed attempt shouldn't use up the visitor's limit."""
    today = date.today().isoformat()
    usage[(today, kind, visitor)] -= 1
    if kind in TOTALS:
        usage[(today, kind, "*")] -= 1


def shop_spend(visitor):
    """What shops.search calls before each paid search: counts it, or stops it when today's limit is used up."""
    def spend():
        try:
            use("shop_search", visitor)
        except HTTPException as e:
            raise shops.ShopLimit(e.detail)
    return spend


def need_source(source):
    if source == "shops" and not shops.ready():
        raise HTTPException(503, "Online shops aren't set up yet.")


def need_claude():
    if not CLAUDE_READY:
        raise HTTPException(503, "The AI service is not configured yet.")


def room_or_404(room_id, visitor):
    try:
        return rooms.load_room(room_id, visitor)
    except rooms.RoomError as e:
        raise HTTPException(404, e.message)


Visitor = Field(min_length=10, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class VisitorIn(BaseModel):
    model_config = ConfigDict(coerce_numbers_to_str=True)   # product ids may arrive as 123 or "123"
    visitor: str = Visitor


ItemId = Annotated[str, Field(pattern=r"^([0-9]{1,9}|s[0-9a-f]{12})$")]
ProductIds = list[ItemId]
Source = Literal["store", "shops"]


class ItemEdit(BaseModel):
    """How the customer adjusted one product: where they dragged it (% of the picture), a colour, or remove it."""
    model_config = ConfigDict(coerce_numbers_to_str=True)
    product_id: ItemId
    x: float | None = Field(None, ge=0, le=100)
    y: float | None = Field(None, ge=0, le=100)
    from_x: float | None = Field(None, ge=0, le=100)     # where a moved item is in the preview now
    from_y: float | None = Field(None, ge=0, le=100)
    colour: Literal[(*COLOURS, "original")] | None = None      # "original": back to the colour it's sold in
    remove: bool = False
    add: bool = False          # a new product for this preview (with based_on): drawn into the picture as it is


class RenderIn(VisitorIn):
    product_ids: ProductIds = Field(min_length=1, max_length=MAX_ITEMS)
    edits: list[ItemEdit] = Field([], max_length=MAX_ITEMS)
    note: str | None = Field(None, max_length=300)                       # e.g. "put the kettle on the counter"
    based_on: str | None = Field(None, pattern=r"^r[0-9]{1,3}$")          # adjust this earlier preview
    light: Literal["day", "night"] | None = None                         # the same preview at another time of day


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class AskIn(VisitorIn):
    messages: list[Message] = Field(min_length=1, max_length=20)
    product_ids: ProductIds = Field([], max_length=MAX_ITEMS)
    source: Source = "store"
    shops: list[str] = Field([], max_length=30)          # online shops the customer picked (empty: all)


class PlanIn(VisitorIn):
    budget: float = Field(ge=10, le=10000)               # CAD
    wishes: str | None = Field(None, max_length=200)     # optional, e.g. "for a coffee corner"
    source: Source = "store"
    shops: list[str] = Field([], max_length=30)


BATCH = 5     # products per image-model step: more than this in one step and some go missing


def footprint(product):
    """How much floor or wall a product takes (width x depth, or x height for flat things), to add the big ones first."""
    numbers = [float(n) for n in re.findall(r"(\d+(?:\.\d+)?)(?= cm| by)", layout.size(product))][:3]
    return numbers[0] * max(numbers[1:] or [0]) if numbers else 0


def products_or_404(ids):
    ids = list(dict.fromkeys(ids))                          # drops repeated ids
    items = [catalog.item(i) for i in ids]
    missing = [i for i, it in zip(ids, items) if it is None]
    if missing:    # the page names them (it knows their names) and takes them out of the picks
        raise HTTPException(404, "These products are no longer available: " + ",".join(missing))
    return items


@app.get("/health")
def health():
    return {"status": "ok", "claude": CLAUDE_READY, "model": vision.MODEL,
            "image_provider": provider.name, "demo_images": provider.is_demo, "online_shops": shops.ready(),
            "shop_searches_this_month": f"{shops.used_this_month()} of {shops.SHOP_SEARCHES_PER_MONTH}"}


@app.get("/shops/search")
def shop_search(visitor: str = Query(min_length=10, max_length=64, pattern=r"^[A-Za-z0-9_-]+$"),
                q: str = Query(min_length=2, max_length=80), shops_picked: str = Query("", alias="shops", max_length=400)):
    """Listings from the online shops, for the product picker. A repeated search is free (cached).
    shops: the shops the customer picked, comma-separated (empty: all of them)."""
    need_source("shops")
    try:
        return {"products": shops.search(q, spend=shop_spend(visitor), only=shops.chosen(shops_picked.split(","))),
                "shops": list(shops.SHOPS)}
    except shops.ShopLimit as e:
        raise HTTPException(429, str(e))
    except shops.ShopError as e:
        raise HTTPException(502, str(e))


@app.post("/rooms")
async def upload(request: Request, visitor: str = Query(min_length=10, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")):
    data = await request.body()
    use("upload", visitor)
    try:
        meta = rooms.save_room(data, visitor)
    except rooms.RoomError as e:
        raise HTTPException(400, e.message)
    return {"room_id": meta["room_id"], "width": meta["width"], "height": meta["height"],
            "keep_hours": rooms.KEEP_HOURS, "demo_images": provider.is_demo}


@app.post("/rooms/{room_id}/analyze")
def analyze(room_id: str, body: VisitorIn):
    meta = room_or_404(room_id, body.visitor)
    if meta["analysis"] is None:            # Claude looks at each photo only once
        need_claude()
        try:
            meta["analysis"] = vision.describe_room(rooms.room_photo(meta))
        except anthropic.AnthropicError as e:
            print(f"Claude API error: {e!r}")
            raise HTTPException(502, "CHEE couldn't look at the photo right now. Please try again.")
        meta["light"] = meta.get("light") or meta["analysis"].get("lighting")
        rooms.save_meta(meta)
    start_other(meta)                     # the photo at the other time of day, made in the background
    return meta["analysis"]


# ---------- the room photo at the other time of day (night for a day photo, day for a night one) ----------

def photo_light(meta):
    """The photo's time of day: a sample's known one, else CHEE's read of it, else a rough guess from its brightness."""
    light = meta.get("light") or (meta.get("analysis") or {}).get("lighting")
    if light not in rooms.OTHER:
        grey = Image.open(io.BytesIO(rooms.room_photo(meta))).convert("L").resize((64, 64))
        light = "night" if sum(grey.getdata()) / 4096 < 80 else "day"
    return light


def other_state(meta):
    """'ready', 'working', 'failed' (with a message) or 'none' (not started)."""
    if rooms.other_path(meta).exists():
        return "ready", None
    failed, working = rooms.other_marker(meta, "failed"), rooms.other_marker(meta, "working")
    if failed.exists():
        return "failed", failed.read_text()
    if working.exists() and time.time() - working.stat().st_mtime < 300:
        return "working", None
    return "none", None


def start_other(meta):
    """Make the photo's other-light version once, in the background. A sample room uses the picture we already
    have; any other photo goes to the image model, counted against all visitors' daily previews (not this one's)."""
    light = photo_light(meta); other = rooms.OTHER[light]
    if other_state(meta)[0] in ("ready", "working", "failed"):
        return
    ready = rooms.sample_other(meta, other)
    if ready:
        shutil.copyfile(ready, rooms.other_path(meta))
        return
    today = date.today().isoformat()
    if usage[(today, "render", "*")] >= TOTALS["render"]:
        rooms.other_marker(meta, "failed").write_text("The demo has made all of today's previews, so the "
                                                      f"{other} view of your room isn't available today.")
        return
    usage[(today, "render", "*")] += 1
    rooms.other_marker(meta, "working").write_text(other)

    def make():
        try:
            photo = rooms.room_photo(meta)
            jpeg = provider.render(photo, [], None, photo, light=other)
            tmp = rooms.other_path(meta).with_suffix(".tmp")
            tmp.write_bytes(jpeg); tmp.replace(rooms.other_path(meta))
            rooms.keep_sample_other(meta, other, jpeg)
        except Exception as e:                       # ImageError, or the room expired meanwhile
            print(f"Other-light view failed: {e!r}")
            usage[(today, "render", "*")] -= 1
            try:
                rooms.other_marker(meta, "failed").write_text(f"The {other} view of your room couldn't be made right now.")
            except OSError:
                pass
        finally:
            rooms.other_marker(meta, "working").unlink(missing_ok=True)
    threading.Thread(target=make, daemon=True).start()


@app.get("/rooms/{room_id}/light")
def light(room_id: str, visitor: str = Query(min_length=10, max_length=64)):
    meta = room_or_404(room_id, visitor)
    start_other(meta)                     # in case analyze never ran (e.g. CHEE was unavailable)
    state, message = other_state(meta)
    photo = photo_light(meta)
    return {"photo": photo, "other": rooms.OTHER[photo], "state": state, "message": message}


@app.post("/rooms/{room_id}/render")
def render(room_id: str, body: RenderIn):
    meta = room_or_404(room_id, body.visitor)
    products = products_or_404(body.product_ids)
    edits = {e.product_id: e for e in body.edits}
    if set(edits) - {p["id"] for p in products}:
        raise HTTPException(422, "An adjustment is for a product that isn't in this preview.")
    if sum(e.remove for e in edits.values()) >= len(products):
        raise HTTPException(422, "Keep at least one product in the preview. To see the empty room, choose 'Your room'.")
    note = (body.note or "").strip() or None
    previous = None
    if body.light and not body.based_on:
        raise HTTPException(422, "Day and night views are made from a preview.")
    if body.based_on:
        if not edits and not note and not body.light:
            raise HTTPException(422, "Tell CHEE what to change: move an item, pick a colour or write a note.")
        try:
            previous = rooms.image_path(meta, body.based_on).read_bytes()
        except rooms.RoomError as e:
            raise HTTPException(404, e.message)
    left = use("render", body.visitor)       # one preview counts once, however many products are in it
    if body.light:
        return relight(meta, body, products, previous, left)
    added = [p for p in products if edits.get(p["id"]) and edits[p["id"]].add]
    if added and previous is None:
        raise HTTPException(422, "Products can only be added to an existing preview.")
    if previous is None and not edits:          # a new preview: CHEE plans where everything goes in the empty room
        plan = new_layout(meta, products)
        places = plan["places"] if plan else [None] * len(products)
    elif added:                                 # new products for this preview: planned around what's already in it
        present = [p["name"] for p in products if p not in added and not (edits.get(p["id"]) and edits[p["id"]].remove)]
        plan = new_layout(meta, added, image=previous, present=present)
        spots = dict(zip((p["id"] for p in added), plan["places"])) if plan else {}
        places = [spots.get(p["id"]) for p in products]
    else:
        plan, places = None, [None] * len(products)
    try:
        items = []
        for p, place in zip(products, places):
            e = edits.get(p["id"])
            items.append({"name": p["name"], "photo": catalog.photo(p), "size": layout.size(p),
                          "x": e.x if e and e.x is not None else (place or {}).get("x"),
                          "y": e.y if e and e.y is not None else (place or {}).get("y"),
                          "placement": (place or {}).get("placement") if not (e and e.x is not None) else None,
                          "from_x": e.from_x if e else None, "from_y": e.from_y if e else None,
                          "colour": e.colour if e else None, "remove": bool(e and e.remove), "add": bool(e and e.add),
                          "colour_sold": (p.get("product") or {}).get("color") or ""})
        if previous is None and len(items) > BATCH:
            # many products: the image model drops some when given them all at once, so the biggest ones go in
            # first and the rest are added to that picture in a second step (one preview for the visitor)
            first = set(sorted(range(len(items)), key=lambda i: -footprint(products[i]))[:BATCH])
            preview = provider.render(rooms.room_photo(meta), [it for i, it in enumerate(items) if i in first], note, None)
            preview = provider.render(rooms.room_photo(meta), [{**it, "add": True} for i, it in enumerate(items)
                                                               if i not in first], None, preview)
        elif previous is None:
            preview = provider.render(rooms.room_photo(meta), items, note, previous)
        else:
            # an update: first the changes to what's already in the picture (if any), then the new products,
            # a few at a time, into that picture. Everything else stays as it is.
            existing, new = [it for it in items if not it["add"]], [it for it in items if it["add"]]
            preview = previous
            if note or any(it["remove"] or it["x"] is not None or it["colour"] for it in existing):
                preview = provider.render(rooms.room_photo(meta), existing, note, preview)
            for start in range(0, len(new), BATCH):
                preview = provider.render(rooms.room_photo(meta), new[start:start + BATCH], None, preview)
    except (ImageError, store.StoreError) as e:
        give_back("render", body.visitor)
        raise HTTPException(502, str(e))

    # the check: does each product look like the real one? If not, the image model fixes it once
    kept = [(p, it, place) for p, it, place in zip(products, items, places) if not it["remove"]]
    results = checked(preview, [it for _, it, _ in kept])
    fixed = []
    if results and not provider.is_demo and any(not r["ok"] and r["fix"] for r in results):
        fixes = [{**it, "x": None, "y": None, "placement": None, "add": False, "fix": "" if r["ok"] else r["fix"]}
                 for (_, it, _), r in zip(kept, results)]
        try:
            preview = provider.render(rooms.room_photo(meta), fixes, None, preview)
            fixed = [it["name"] for it in fixes if it["fix"]]
            results = checked(preview, [it for _, it, _ in kept])
        except ImageError:
            pass                                   # keep the first preview and its check
    results = results or [None] * len(kept)

    render_id = rooms.save_render(meta, preview, [p for p, _, _ in kept])
    return {"render_id": render_id, "product_ids": [p["id"] for p, _, _ in kept], "renders_left": left,
            "provider": provider.label, "demo": provider.is_demo,
            "layout": [{"product_id": p["id"], "x": place["x"], "y": place["y"], "warning": place["warning"]}
                       for p, place in zip(products, places) if place],
            "layout_notes": plan["notes"] if plan else "",
            # per product: its real colour, colours CHEE suggests for this room, and the check's result
            "items": [{"product_id": p["id"], "colour_sold": it["colour_sold"], "colours": (place or {}).get("colours", []),
                       **({"box": r["box"], "point": r["point"], "ok": r["ok"], "note": r["note"]} if r else {})}
                      for (p, it, place), r in zip(kept, results)],
            "checked": any(results), "fixed": fixed}


def relight(meta, body, products, previous, left):
    """The same preview at night or in daylight. Nothing moves, so it isn't checked again."""
    try:
        preview = provider.render(rooms.room_photo(meta), [], None, previous, light=body.light)
    except ImageError as e:
        give_back("render", body.visitor)
        raise HTTPException(502, str(e))
    render_id = rooms.save_render(meta, preview, products)
    return {"render_id": render_id, "product_ids": [p["id"] for p in products], "renders_left": left,
            "provider": provider.label, "demo": provider.is_demo, "light": body.light}


def checked(preview, items):
    """The check's results (check.py), or None (no Claude key, or Claude failed: the preview is shown without them)."""
    if not CLAUDE_READY:
        return None
    try:
        return check.check_preview(preview, items)
    except (anthropic.AnthropicError, StopIteration, KeyError, TypeError, ValueError) as e:
        print(f"Preview check failed, showing the preview without it: {e!r}")
        return None


def new_layout(meta, products, image=None, present=()):
    """CHEE's plan for where the products go, or None (no Claude key, or Claude failed: the preview goes ahead).
    image: the picture to plan on (the room photo, or a preview that already has the `present` products in it)."""
    if not CLAUDE_READY:
        return None
    try:
        return layout.plan_layout(image or rooms.room_photo(meta), meta["analysis"], products, present)
    except (anthropic.AnthropicError, StopIteration, KeyError, TypeError, ValueError) as e:
        print(f"Layout planning failed, making the preview without it: {e!r}")
        return None


@app.post("/rooms/{room_id}/ask")
def ask(room_id: str, body: AskIn):
    meta = room_or_404(room_id, body.visitor)
    if body.messages[0].role != "user" or body.messages[-1].role != "user":
        raise HTTPException(422, "The conversation must start and end with the customer's message.")
    selected = products_or_404(body.product_ids)
    need_claude()
    need_source(body.source)
    use("ask", body.visitor)
    try:
        return vision.ask(rooms.room_photo(meta), meta["analysis"] or {}, [m.model_dump() for m in body.messages],
                          selected, body.source, shop_spend(body.visitor), shops.chosen(body.shops))
    except anthropic.AnthropicError as e:
        give_back("ask", body.visitor)
        print(f"Claude API error: {e!r}")
        raise HTTPException(502, "CHEE is unavailable right now. Please try again.")


@app.get("/rooms/{room_id}/image")
def image(room_id: str, visitor: str = Query(min_length=10, max_length=64), render: str | None = None,
          light: Literal["day", "night"] | None = None):
    meta = room_or_404(room_id, visitor)
    if render is None and light and light != photo_light(meta):       # the photo at the other time of day
        if not rooms.other_path(meta).exists():
            raise HTTPException(404, f"The {light} view of your room isn't ready yet.")
        return FileResponse(rooms.other_path(meta), media_type="image/jpeg")
    try:
        return FileResponse(rooms.image_path(meta, render), media_type="image/jpeg")
    except rooms.RoomError as e:
        raise HTTPException(404, e.message)


@app.post("/rooms/{room_id}/plan")
def plan(room_id: str, body: PlanIn):
    meta = room_or_404(room_id, body.visitor)
    need_claude()
    need_source(body.source)
    use("ask", body.visitor)                 # a plan counts as one question
    try:
        return vision.plan(rooms.room_photo(meta), meta["analysis"] or {}, body.budget, body.wishes, MAX_ITEMS,
                           body.source, shop_spend(body.visitor), shops.chosen(body.shops))
    except anthropic.AnthropicError as e:
        give_back("ask", body.visitor)
        print(f"Claude API error: {e!r}")
        raise HTTPException(502, "CHEE is unavailable right now. Please try again.")
