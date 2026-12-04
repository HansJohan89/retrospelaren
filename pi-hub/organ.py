"""
Ljusorgeln: ljuslisten (Tapo) följer ljusorgeln på Blaupunkt-skärmen medan musik spelas, i samma
färgtrappa (låg nivå -> första färgen, mellan -> andra, topp -> tredje) och pulserar med basen.
När musiken slutar går listen tillbaka till det scenen vill ha.

Spelaren på Blaupunkt skickar nivå och färger till servern (/api/organ) ca 5 gånger i sekunden,
bara medan hubben frågar efter dem. Av som standard. Inställning (deck.organ): {"enabled": true, "lamps": [...] eller
tomt = alla ljuslister, "min": lägsta ljus 0-100, "max": högsta ljus 0-100}.

Obs: när musiken spelas på Sonos hör Pi:n den inte, och då är ljusorgelns takt simulerad
(samma som syns på skärmen). Med en mikrofon i Pi:n blir den äkta.
"""
import threading
import time


def _hs(hexcol):
    import colorsys
    h = hexcol.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    hh, ss, _ = colorsys.rgb_to_hsv(r, g, b)
    return hh * 360, ss


class Organ:
    def __init__(self, hub, log):
        self.hub, self.log = hub, log
        self.active = set()          # lampor som följer just nu
        self.last_at = 0.0
        threading.Thread(target=self._loop, daemon=True, name="ljusorgel").start()
        threading.Thread(target=self._watch, daemon=True, name="ljusorgel-tyst").start()

    def _cfg(self):
        try:
            c = (self.hub.timeline.config() or {}).get("organ")
            return c if isinstance(c, dict) else {}
        except Exception:
            return {}

    def _tapo(self):
        return getattr(getattr(self.hub, "lights", None), "tapo", None)

    def _targets(self, cfg):
        t = self._tapo()
        if t is None or not t.lamps:
            return []
        ids = [str(x) for x in (cfg.get("lamps") or []) if str(x) in t.lamps]
        return ids or list(t.lamps.keys())

    def _loop(self):
        since = 0
        while True:
            cfg = self._cfg()
            if cfg.get("enabled") is not True or not self._targets(cfg):      # av om den inte slagits på
                self._end_all("avstängd")
                time.sleep(10)
                continue
            try:
                j = self.hub.get_json("/api/organ?since=%d&wait=10" % since, timeout=16)
                if j.get("seq", 0) > since and j.get("r") and j.get("age", 99) < 1.5:
                    self._apply(j["r"], cfg)
                since = j.get("seq", since)
            except Exception:
                time.sleep(3)

    def _apply(self, r, cfg):
        if r.get("stop"):
            self._end_all("musiken slutade")
            return
        cols = r.get("cols") or ["#ffffff"]
        lv = float(r.get("lv") or 0)
        # samma trappa som ljusorgelns dioder på skärmen
        col = cols[min(len(cols) - 1, 2 if lv >= 0.83 else 1 if lv >= 0.58 else 0)]
        lo = max(1.0, min(100.0, float(cfg.get("min", 12))))
        hi = max(lo, min(100.0, float(cfg.get("max", 100))))
        h, s = _hs(col)
        st = {"on": True, "dim": lo + (hi - lo) * lv}
        st.update({"kind": "color", "hs": (h, s)} if s >= 0.08 else {"kind": "white", "temp": 30})
        t = self._tapo()
        if t is None:
            return
        self.last_at = time.time()
        for lid in self._targets(cfg):
            if lid not in self.active:
                self.active.add(lid)
                self.log("  -> ljusorgel: %s följer musiken%s" % ((t.info.get(lid) or {}).get("name", lid),
                                                                 " (simulerad takt: Pi:n hör inte musiken)" if r.get("fake") else ""))
            t.organ_set(lid, st)

    def _watch(self):
        """Inga nya värden på en stund (sidan stängd, nätet borta): släpp listen."""
        while True:
            time.sleep(1)
            if self.active and time.time() - self.last_at > 3:
                self._end_all("inga värden från skärmen")

    def _end_all(self, why):
        if not self.active:
            return
        t = self._tapo()
        for lid in list(self.active):
            if t is not None:
                t.organ_end(lid)
        self.log("  -> ljusorgel: listen tillbaka till scenen (%s)" % why)
        self.active.clear()
