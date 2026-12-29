"""Computed reports, kept until the database changes.

A month of a busy shop takes many seconds to compute and one screen asks for it several times. Instead of remembering to
clear a cache wherever something is written, the key holds Postgres' own transaction snapshot: any committed write, from
anywhere, changes it, so an old answer can never be served. Reading does not change it."""
from __future__ import annotations

import threading
from collections import OrderedDict
from datetime import datetime, timedelta, timezone

from sqlalchemy import text
from sqlalchemy.orm import Session

KEEP = 24
_entries: OrderedDict = OrderedDict()
_building: dict = {}
_guard = threading.Lock()


def remember(db: Session, key: tuple, build, moment: str = ""):
    """``build()`` once per ``key`` while the data (and ``moment``, for answers that move with the clock) stays the same.
    The caller must not change what is returned."""
    # The day is part of the answer too: "days up to today" moves at midnight without any write.
    stamp = (datetime.now(timezone(timedelta(hours=7))).date().isoformat(),
             db.scalar(text("SELECT pg_current_snapshot()::text")), moment)
    with _guard:
        lock = _building.setdefault(key, threading.Lock())
    with lock:  # a second request for the same report waits for the first instead of computing it again
        with _guard:
            kept = _entries.get(key)
            if kept and kept[0] == stamp:
                _entries.move_to_end(key)
                return kept[1]
        value = build()
        with _guard:
            _entries[key] = (stamp, value)
            _entries.move_to_end(key)
            while len(_entries) > KEEP:
                _entries.popitem(last=False)
        return value
