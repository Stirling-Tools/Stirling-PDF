"""Shared per-request context and timing."""
import time
from contextlib import contextmanager

from ..models import runtime_label
from ..pdfdoc import Doc


class Ctx:
    def __init__(self, data, name, params):
        self.doc = Doc(data)
        self.name = name
        self.params = params
        self.notes = []
        self.engines = []
        self.timings = {}
        self.extra = {}
        self.compare = {}

    def use(self, engine):
        if engine not in self.engines:
            self.engines.append(engine)

    @contextmanager
    def timed(self, key):
        t = time.perf_counter()
        try:
            yield
        finally:
            self.timings[key] = round(self.timings.get(key, 0) + (time.perf_counter() - t) * 1000, 1)

    def run(self, mode, total_ms, **kw):
        r = {"mode": mode, "runtime": runtime_label(), "engines": self.engines, "totalMs": round(total_ms, 1),
             "timings": self.timings, "notes": self.notes}
        if self.compare:
            r["compare"] = self.compare
        r.update(kw)
        return r


def text_layer(page):
    return "native" if any(c.ch.strip() for c in page.chars()) else "none"
