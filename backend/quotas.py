from collections import OrderedDict, deque
from collections.abc import Callable
from ipaddress import IPv6Address, ip_address
from math import ceil
from threading import Lock
from time import monotonic

from fastapi import HTTPException, Request

WINDOW = 60
ACTIVE_CLIENTS = 4096


class Quota:
    def __init__(self, limit: int, *, capacity: int = ACTIVE_CLIENTS,
                 clock: Callable[[], float] = monotonic):
        self.limit = limit
        self.capacity = capacity
        self.clock = clock
        self._clients: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = Lock()

    def retry_after(self, client: str) -> int | None:
        with self._lock:
            now = self.clock()
            cutoff = now - WINDOW
            # Buckets are ordered by their last admitted request.
            while self._clients:
                oldest = next(iter(self._clients.values()))
                if oldest[-1] > cutoff:
                    break
                self._clients.popitem(last=False)

            hits = self._clients.get(client)
            if hits is None:
                if len(self._clients) == self.capacity:
                    last_hit = next(iter(self._clients.values()))[-1]
                    return max(1, ceil(last_hit + WINDOW - now))
                hits = self._clients[client] = deque()
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= self.limit:
                return max(1, ceil(hits[0] + WINDOW - now))
            hits.append(now)
            self._clients.move_to_end(client)
            return None


def client_key(request: Request, render: bool) -> str:
    if render:
        addresses = request.headers.getlist("cf-connecting-ip")
        if len(addresses) == 1:
            value = addresses[0].strip()
            if len(value) <= 45 and "%" not in value:
                try:
                    address = ip_address(value)
                    if isinstance(address, IPv6Address) and address.ipv4_mapped:
                        return str(address.ipv4_mapped)
                    return str(address)
                except ValueError:
                    pass
    return request.client.host if request.client else "unknown"


def enforce(quota: Quota, operation: str, *, render: bool):
    def check(request: Request) -> None:
        delay = quota.retry_after(client_key(request, render))
        if delay is not None:
            raise HTTPException(
                429, f"Demasiadas solicitudes para {operation}.",
                headers={"Retry-After": str(delay), "Cache-Control": "no-store"},
            )

    return check
