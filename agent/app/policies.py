import os
import re
from pypdf import PdfReader
import chromadb
from chromadb.utils.embedding_functions import DefaultEmbeddingFunction
import threading
import json


POLICIES_DIR = os.environ.get("POLICIES_DIR", "/policies")
HEADER_LINES = 4
HEADING = re.compile(r"^(\d{1,2}\.(?:\d{1,2})?) (.+)$")
MAX_WORDS = 180
PIECE_WORDS = 150

_collection = None
_lock = threading.Lock()


def read_sections(pdf_path):
    """The PDF's sections, in order: [{"section", "page", "text"}]."""
    sections = []
    for page_number, page in enumerate(PdfReader(pdf_path).pages, start=1):
        if page_number == 1:                            # cover and contents
            continue
        for line in page.extract_text().splitlines()[HEADER_LINES:]:
            line = line.strip()
            if HEADING.match(line):
                sections.append({"section": line, "page": page_number, "lines": []})
            elif sections:
                sections[-1]["lines"].append(line)
    for s in sections:
        s["text"] = " ".join(s.pop("lines"))
    return [s for s in sections if len(s["text"].split()) >= 5]   # a heading right before "x.1" is empty


def split_long(text):
    words = text.split()
    if len(words) <= MAX_WORDS:
        return [text]
    return [" ".join(words[i:i + PIECE_WORDS]) for i in range(0, len(words), PIECE_WORDS)]


def build_collection():
    with open(os.path.join(POLICIES_DIR, "manifest.json")) as f:
        documents = json.load(f)["documents"]
    ids, texts, metadatas = [], [], []
    for doc in documents:
        pdf_path = os.path.join(POLICIES_DIR, os.path.basename(doc["pdf_path"]))
        for s in read_sections(pdf_path):
            for piece in split_long(s["text"]):
                ids.append(f"{doc['seller_id']}-{len(ids)}")
                texts.append(f"{doc['seller_name']} - {s['section']}\n{piece}")
                metadatas.append({"seller_id": doc["seller_id"], "seller_name": doc["seller_name"],
                                  "section": s["section"], "page": s["page"], "version": doc["policy_version"]})
    collection = chromadb.EphemeralClient().get_or_create_collection(
        "seller_policies", embedding_function=DefaultEmbeddingFunction(),
        configuration={"hnsw": {"space": "cosine"}})
    collection.add(ids=ids, documents=texts, metadatas=metadatas)
    return collection


def get_collection():
    global _collection
    with _lock:
        if _collection is None:
            _collection = build_collection()
    return _collection

def search(question, seller_id=None, k=4):
    """The k passages closest in meaning to the question, from one seller's policy or from all of them."""
    result = get_collection().query(query_texts=[question], n_results=k,
                                    where={"seller_id": seller_id} if seller_id else None)
    return [{"seller": m["seller_name"], "section": m["section"], "page": m["page"], "version": m["version"],
             "text": text.split("\n", 1)[1], "distance": round(d, 3)}
            for m, text, d in zip(result["metadatas"][0], result["documents"][0], result["distances"][0])]

