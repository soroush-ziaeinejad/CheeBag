import os
import httpx
from . import policies


STORE_API_URL = os.environ.get("STORE_API_URL", "http://store-api:8000")
SEARCH_LIMIT = 10
ORDER_STATUSES = ["pending", "processing", "shipped", "delivered", "cancelled"]

TOOLS = [
    {
        "name": "list_orders",
        "description": "List the current customer's orders, newest first. Each order has its order number, "
                       "date, status, total and item names. Use this when the customer asks about their orders "
                       "in general or doesn't give an order number. Optionally filter by status.",
        "input_schema":
            {
                "type": "object", "properties": {"status": {"type": "string", "enum": ORDER_STATUSES}},
            }
    },

    {
        "name": "get_order",
        "description": "Get the full details of one of the current customer's orders: items, total, payment "
                       "status, shipping address, and shipment (carrier, tracking number, estimated or actual "
                       "delivery date). Use it for any question about a specific order, including where it is. "
                       "If it returns not found, the order does not exist for this customer; say so and don't guess ",
        "input_schema":
            {
                "type": "object",
                "properties": {"order_id": {"type": "integer", "description": "The order number, e.g. 1005" }},
                "required": ["order_id"]
            }
    },

    {
        "name":"search_products",
        "description": f"Search the store catalog. Return a list of up to {SEARCH_LIMIT} products with id, name, "
                        "category, price, rating, and whether it is in stock. Use it for product questions and "
                        "recommendations. Only mention products this tool returned; never invent products or "
                        "prices. If the search term is not found, return an empty list.",
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "The search term to match in the product name or brand, e.g. 'coffee mugs'"},
                "category": {"type": "string", "description": "The exact category name, e.g. 'Small Appliances'"},
                "max_price": {"type": "number", "description": "The maximum price in Canadian dollars (CAD)"},

                "in_stock": {"type": "boolean", "description": "Whether the product is in stock"},
            },
        }
    },

    {
        "name": "get_product",
        "description": "Get the full details of one product by its id: description, brand, color, material, "
                       "dimensions, price, rating and stock. Use it when the customer asks about a specific "
                       "product's features or size. Get the id from search_products or from an order.",
        "input_schema": {
            "type": "object",
            "properties": {"product_id": {"type": "integer", "description": "The product id, e.g. 1005" }},
            "required": ["product_id"]
        }
    },
    {
    "name": "propose_cancel_order",
    "description": "Offer to cancel one of the current customer's orders. This does NOT cancel anything: the store "
                   "checks the order against each seller's cancellation policy and, if it can be cancelled, the "
                   "customer sees a confirmation card with Confirm and Keep order buttons. Only their click cancels "
                   "the order. Use it only when the customer clearly asks to cancel a specific order; if they don't "
                   "give the number, find it with list_orders and ask which one. If the result says allowed is "
                   "false, explain the reason in your own words. Never say an order is cancelled.",
    "input_schema": {
        "type": "object",
        "properties": {"order_id": {"type": "integer", "description": "The order number, e.g. 1005"}},
        "required": ["order_id"],
    },
    },
    {
    "name": "propose_create_order",
    "description": "Offer to place a new order for the current customer. This does NOT order anything: the store "
                   "checks stock and prices, and the customer sees a confirmation card with the items, total and "
                   "shipping address, and Place order / Not now buttons. Only their click places the order. Use it "
                   "only when the customer clearly asks to buy specific products; get product ids from "
                   "search_products. Don't ask for the address: the card shows their saved address and they can "
                   "change it there. Pass shipping_address only if the customer gives another one. If allowed is "
                   "false, explain the reason in your own words. Never say an order is placed.",
    "input_schema": {
        "type": "object",
        "properties": {
            "items": {"type": "array", "minItems": 1, "maxItems": 6, "items": {
                "type": "object",
                "properties": {"product_id": {"type": "integer"},
                               "quantity": {"type": "integer", "minimum": 1, "maximum": 10}},
                "required": ["product_id", "quantity"]}},
            "shipping_address": {"type": "string",
                                 "description": "Only if the customer gave a different address: the full address, incl. postal code and country"},
        },
        "required": ["items"],
    },
    },
    {
    "name": "show_products",
    "description": "Show the customer clickable product cards (photo, price, rating, stock) under your reply. Use it "
                   "whenever you talk about specific products: products you recommend from search_products, one "
                   "product's details, or the items in one of the customer's orders (then also pass order_id). "
                   "Up to 6 products. Keep your text short: the cards already show the price, rating and stock.",
    "input_schema": {
        "type": "object",
        "properties": {
            "product_ids": {"type": "array", "items": {"type": "integer"}, "minItems": 1, "maxItems": 6,
                            "description": "Product ids from search_products, get_product or an order"},
            "order_id": {"type": "integer", "description": "Only when the products are the items of one of the customer's orders"},
        },
        "required": ["product_ids"],
    },
    },
    {
        "name": "search_policies",
        "description": "Search the sellers' store policies: cancellation, returns, refunds, exchanges, shipping and "
                       "delivery, warranties, damaged items, payments and privacy. Returns the most relevant passages "
                       "with the seller, section and page. Each seller has its own rules, so when the question is about "
                       "a specific order or product, pass order_id or product_id and the tool searches only the "
                       "policies of whoever sells it. Without either, it searches every seller's policies. Answer only "
                       "from the passages it returns.",
        "input_schema": {
            "type": "object",
            "properties": {
                "question": {"type": "string",
                             "description": "The customer's question in plain words, e.g. 'How long do refunds take?'"},
                "order_id": {"type": "integer",
                             "description": "When the question is about one of the customer's orders"},
                "product_id": {"type": "integer", "description": "When the question is about one product"},
            },
            "required": ["question"],
        },
    },
]


class ToolError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.message = message
        self.code = code


def _get(path, params=None, not_found="Not Found!"):
    try:
        response = httpx.get(f"{STORE_API_URL}{path}", params=params, timeout=10)
    except httpx.HTTPError:
        raise ToolError("service_error", "The store system is not reachable right now.")
    if response.status_code == 404:
        raise ToolError("not_found", not_found)
    if response.status_code == 422:
        raise ToolError("invalid_input", "The store rejected these arguments.")
    if response.status_code != 200:
        raise ToolError("service_error", "The store system returned an error.")
    return response.json()

def _post(path, data=None, not_found="Not Found!"):
    try:
        response = httpx.post(f"{STORE_API_URL}{path}", json=data, timeout=10)
    except httpx.HTTPError:
        raise ToolError("service_error", "The store system is not reachable right now.")
    if response.status_code == 404:
        raise ToolError("not_found", not_found)
    if response.status_code == 422:
        raise ToolError("invalid_input", "The store rejected these arguments.")
    if response.status_code != 200:
        raise ToolError("service_error", "The store system returned an error.")
    return response.json()


def _item(item):
    return {
        "product_id": item["product"]["id"],
        "name": item["product"]["name"],
        "quantity": item["quantity"],
        "unit_price": item["unit_price"]
    }


def list_orders(customer_id, status=None):
    orders = _get(f"/customers/{customer_id}/orders", {"status": status} if status else None)
    Os = []
    for o in orders:
        Os.append({
            "order_id": o["order_id"],
            "date": o["order_date"][:10],
            "status": o["status"],
            "total": o["total_amount"],
            "items": [f"{i['quantity']} X {i['product']['name']}" for i in o["items"]]
        })
    return Os

def get_order(customer_id, order_id):
    order_id = _whole_number(order_id, "order_id")
    order = _get(f"/customers/{customer_id}/orders/{order_id}",
             not_found=f"No order {order_id} was found for this customer.")
    payment, shipment = order["payment"], order["shipment"]
    return {
        "order_id": order["order_id"],
        "date": order["order_date"][:10],
        "status": order["status"],
        "total": order["total_amount"],
        "shipping_address": order["shipping_address"],
        "items": [_item(i) for i in order["items"]],
        "payment": payment and {"method": payment["payment_method"], "status": payment["status"]},
        "shipment": shipment and {k: shipment[k] for k in
                                  ("carrier", "status", "tracking_number", "shipped_at",
                                   "estimated_delivery", "delivered_at")},
    }

def propose_cancel_order(customer_id, order_id):
    order_id = _whole_number(order_id, "order_id")
    proposal = _post(f"/customers/{customer_id}/orders/{order_id}/cancel-proposal",
                     not_found=f"No order {order_id} was found for this customer.")
    if not proposal["allowed"]:
        return {"allowed": False, "reason": proposal["reason"]}
    card = proposal["card"]
    return {
        # what Claude sees: enough to explain the card, but no token
        "allowed": True,
        "order_id": card["order_id"],
        "total": card["total"],
        "fee": card["fee"],
        "refund": card["refund"],
        "consequences": card["consequences"],
        "next_step": "A confirmation card is now shown to the customer. Nothing is cancelled until they click Confirm.",
        # what the browser gets; agent.py removes this before the result goes back to Claude
        "_ui": {"type": "confirmation_card", "version": 1,
                "data": {**card, "token": proposal["token"], "expires_at": proposal["expires_at"]}},
    }

def propose_create_order(customer_id, items, shipping_address=None):
    body = {"items": items}
    if shipping_address:
        body["shipping_address"] = shipping_address
    proposal = _post(f"/customers/{customer_id}/order-proposal", body, not_found="This customer was not found.")
    if not proposal["allowed"]:
        return {"allowed": False, "reason": proposal["reason"]}
    card = proposal["card"]
    return {
        # what Claude sees: enough to explain the card, but no token
        "allowed": True,
        "items": card["items"],
        "total": card["total"],
        "shipping_address": card["shipping_address"],
        "next_step": "A confirmation card is now shown to the customer. Nothing is ordered until they click Place order.",
        # what the browser gets; agent.py removes this before the result goes back to Claude
        "_ui": {"type": "confirmation_card", "version": 1,
                "data": {**card, "token": proposal["token"], "expires_at": proposal["expires_at"]}},
    }

def search_products(customer_id, query=None, category=None, max_price=None, in_stock=None):
    params = {
        "limit": SEARCH_LIMIT,
        "q": query,
        "category": category,
        "max_price": max_price,
    }
    products = _get("/products", {k: v for k, v in params.items() if v is not None})
    if in_stock:
        products = [p for p in products if p["stock_quantity"] > 0]
    Ps = []
    for p in products:
        Ps.append({
            "product_id": p["id"],
            "name": p["name"],
            "category": p["category"],
            "price": p["price"],
            "rating": p["rating"],
            "in_stock": p["stock_quantity"] > 0
        })
    return Ps

def get_product(customer_id, product_id):
    product_id = _whole_number(product_id, "product_id")
    p = _get(f"/products/{product_id}", not_found=f"No product {product_id} was found.")
    return {
        "product_id": p["id"],
        "name": p["name"],
        "brand": p["brand"],
        "category": p["category"],
        "price": p["price"],
        "rating": p["rating"],
        "rating_count": p["rating_count"],
        "in_stock": p["stock_quantity"] > 0,
        "color": p["color"],
        "material": p["material"],
        "dimensions_cm": {"width": p["width_cm"], "depth": p["depth_cm"], "height": p["height_cm"]},
        "description": (p["description"] or "")[:1500],
    }


def show_products(customer_id, product_ids, order_id=None):
    if not isinstance(product_ids, list) or not product_ids:
        raise ToolError("invalid_input", "product_ids must be a list of product ids.")
    ids = list(dict.fromkeys(_whole_number(i, "product_id") for i in product_ids))[:6]   # no repeats, at most 6
    order, quantities = None, {}
    if order_id is not None:
        o = get_order(customer_id, order_id)            # also checks the order belongs to this customer
        order = {"order_id": o["order_id"], "status": o["status"]}
        quantities = {i["product_id"]: i["quantity"] for i in o["items"]}
    cards = []
    for product_id in ids:
        p = _get(f"/products/{product_id}", not_found=f"No product {product_id} was found.")
        cards.append({"id": p["id"], "name": p["name"], "price": p["price"], "image_url": p["image_url"],
                      "rating": p["rating"], "rating_count": p["rating_count"], "in_stock": p["stock_quantity"] > 0,
                      "quantity": quantities.get(p["id"])})
    return {
        "shown": [c["id"] for c in cards],
        "next_step": "The customer now sees these as clickable cards. Don't repeat every price and rating.",
        "_ui": {"type": "product_cards", "version": 1, "data": {"order": order, "products": cards}},
    }
def search_policies(customer_id, question, order_id=None, product_id=None):
    if not isinstance(question, str) or not question.strip():
        raise ToolError("invalid_input", "question must be the customer's question, as text.")
    seller_ids = [None]                                   # no order or product: search every seller's policy
    if order_id is not None:
        order_id = _whole_number(order_id, "order_id")
        order = _get(f"/customers/{customer_id}/orders/{order_id}",   # also checks the order is this customer's
                     not_found=f"No order {order_id} was found for this customer.")
        seller_ids = sorted({i["product"]["seller_id"] for i in order["items"]})
    elif product_id is not None:
        product_id = _whole_number(product_id, "product_id")
        seller_ids = [_get(f"/products/{product_id}", not_found=f"No product {product_id} was found.")["seller_id"]]
    k = 4 if len(seller_ids) == 1 else 3                  # an order from several sellers: a few passages from each
    passages = [{key: p[key] for key in ("seller", "section", "page", "text")}
                for s in seller_ids for p in policies.search(question, seller_id=s, k=k)]
    return {"passages": passages,
            "next_step": "Answer only from these passages and name the seller and section. If they don't answer "
                         "the question, say the policy doesn't cover it."}

HANDLERS = {"show_products": show_products,
            "list_orders": list_orders,
            "get_order": get_order,
            "search_products": search_products,
            "get_product": get_product,
            "propose_cancel_order": propose_cancel_order,
            "propose_create_order": propose_create_order,
            "search_policies": search_policies}
def _whole_number(value, name):
    # the schema asks for an integer, but the model's output is untrusted: enforce it here
    if not isinstance(value, int) or isinstance(value, bool):
        raise ToolError("invalid_input", f"{name} must be a whole number.")
    return value

def run_tool(tool_name, customer_id, args):
    """Run one tool call from Claude. Returns (result, is_error) and never raises."""
    handler = HANDLERS.get(tool_name)
    if handler is None:
        return {"error": "invalid_input", "message": f"Tool {tool_name} is not supported."}, True
    try:
        return handler(customer_id, **args), False
    except ToolError as e:
        return {"error": e.code, "message": e.message}, True
    except TypeError:
        # unexpected arguments, e.g. the model trying to pass its own customer_id
        return {"error": "invalid_input", "message": "Wrong arguments for this tool."}, True

