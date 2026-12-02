"""In-process idempotency guard. SQL Server keeps the durable one (inbound_messages PK)."""

import threading
import time
from collections import OrderedDict


class SeenMessages:
    def __init__(self, ttl_s: int, max_items: int = 50_000, clock=time.monotonic):
        self._ttl = ttl_s
        self._max = max_items
        self._clock = clock
        self._items: OrderedDict[str, float] = OrderedDict()
        self._lock = threading.Lock()

    def first_time(self, message_id: str) -> bool:
        """True the first time an id is seen within the TTL, False on re-delivery."""
        now = self._clock()
        with self._lock:
            while self._items:
                oldest, seen_at = next(iter(self._items.items()))
                if now - seen_at < self._ttl and len(self._items) < self._max:
                    break
                self._items.popitem(last=False)
            if message_id in self._items:
                return False
            self._items[message_id] = now
            return True
