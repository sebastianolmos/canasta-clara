"""Read-only Open Food Facts v3 adapter. No local market prices are attached."""
import json
from collections import deque
from math import ceil
from threading import Lock
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import HTTPException
from pydantic import BaseModel


class Label(BaseModel):
    code: str
    name: str | None
    brands: str | None
    quantity: str | None
    nutrition: str | None
    environment: str | None


def parse_label(code: str, product: dict) -> Label:
    def field(key):
        value = product.get(key)
        return value.strip() or None if isinstance(value, str) else None

    def grade(value):
        return value.upper() if value and value.lower() in {"a+", "a", "b", "c", "d", "e", "f"} else None

    return Label(
        code=code, name=field("product_name_es") or field("product_name"),
        brands=field("brands"), quantity=field("quantity"),
        nutrition=grade(field("nutriscore_grade")),
        environment=grade(field("environmental_score_grade")) or grade(field("ecoscore_grade")),
    )


# One worker per local API. Share the provider budget across all callers.
_lock = Lock()
_requests: deque[float] = deque()
_cache: dict[str, tuple[float, Label | None]] = {}


def lookup(code: str, user_agent: str) -> Label | None:
    with _lock:
        now = monotonic()
        if code in _cache and _cache[code][0] > now:
            return _cache[code][1]
        while _requests and _requests[0] <= now - 60:
            _requests.popleft()
        if len(_requests) >= 15:
            raise HTTPException(
                429, "Se alcanzó el límite de consultas a Open Food Facts.",
                headers={"Retry-After": str(max(1, ceil(_requests[0] + 60 - now)))},
            )
        _requests.append(now)

    fields = ("product_name_es,product_name,brands,quantity,nutriscore_grade,"
              "environmental_score_grade,ecoscore_grade")
    request = Request(f"https://world.openfoodfacts.org/api/v3/product/{code}?fields={fields}",
                      headers={"User-Agent": user_agent, "Accept": "application/json"})
    try:
        with urlopen(request, timeout=5) as response:
            data = json.load(response)
        product = data.get("product") if isinstance(data, dict) else None
        if isinstance(product, dict):
            result = parse_label(code, product)
        elif isinstance(data, dict) and data.get("result", {}).get("id") == "product_not_found":
            result = None
        else:
            raise ValueError("Invalid product response")
    except HTTPError as exc:
        if exc.code == 429:
            raise HTTPException(429, "Open Food Facts está saturado. Intenta más tarde.") from exc
        if exc.code != 404:
            raise HTTPException(502, "Open Food Facts no está disponible.") from exc
        result = None
    except TimeoutError as exc:
        raise HTTPException(504, "Open Food Facts tardó demasiado.") from exc
    except (URLError, OSError, ValueError, AttributeError) as exc:
        raise HTTPException(502, "No se pudo leer la ficha de Open Food Facts.") from exc

    with _lock:
        if len(_cache) >= 256:
            del _cache[next(iter(_cache))]
        _cache[code] = (now + 900, result)
    return result
