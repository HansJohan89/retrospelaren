"""
Skärmfärg: tar emot färgerna från datorns skärm (programmet skarmfarg.pyw på datorn) över
hemnätverket, UDP-port 8766.

Datorn skickar ett litet paket: {"r": {"all": [r, g, b, ljus, färgmängd], "left": [...], ...}}
(r, g, b 0-255, ljus 0-1). Hubben svarar "on" när någon lampa följer skärmen just nu, annars
"off"; då skickar datorn bara ett paket varannan sekund så att den nästan inte gör något.

Spelaren på Blaupunkt-skärmen (och på Nest Hub) skickar också färger, via servern (/api/scrcol).
Visar den något går dess färger före datorns.
"""
import base64
import json
import socket
import threading
import time

PORT = 8766
REGIONS = ("all", "left", "right", "top", "bottom", "center")
GW, GH = 32, 18                   # Ambience-bilden


class ScreenFeed:
    def __init__(self, log, port=PORT):
        self.log = log
        self.lock = threading.Lock()
        self.latest = {}            # område -> (r, g, b, ljus)
        self.at = 0.0               # när senaste paketet kom
        self.sender = None
        self.web, self.web_at = {}, 0.0   # från spelaren på Blaupunkt/Nest Hub
        self.grid, self.web_grid = None, None   # hela bilden 32x18 rgb (Ambience), från datorn / spelaren
        self.wanted = lambda: False  # sätts av Effects: följer någon lampa skärmen?
        try:
            self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            self.sock.bind(("0.0.0.0", port))
            threading.Thread(target=self._loop, daemon=True, name="skärmfärg").start()
        except OSError as e:
            self.sock = None
            log("(varning: skärmfärg: kan inte lyssna på port %d: %s)" % (port, e))

    def _loop(self):
        while True:
            try:
                data, addr = self.sock.recvfrom(16384)
            except OSError:
                time.sleep(1)
                continue
            try:
                j = json.loads(data.decode("utf-8"))
                r = j.get("r") or {}
                vals = {}
                for k in REGIONS:
                    v = r.get(k)
                    if isinstance(v, list) and len(v) >= 4:
                        vals[k] = (float(v[0]), float(v[1]), float(v[2]), float(v[3]), float(v[4]) if len(v) > 4 else 1.0)
                if vals:
                    g = self._grid(r.get("grid"))
                    with self.lock:
                        self.latest, self.at = vals, time.time()
                        self.grid = g
                    if self.sender != addr[0]:
                        self.sender = addr[0]
                        self.log("  -> skärmfärg: tar emot från %s" % addr[0])
            except (ValueError, TypeError, AttributeError):
                pass
            try:
                self.sock.sendto(b"on" if self.wanted() else b"off", addr)
            except OSError:
                pass

    @staticmethod
    def _grid(g):
        try:
            b = base64.b64decode(g) if isinstance(g, str) else None
            return b if b and len(b) == GW * GH * 3 else None
        except Exception:
            return None

    def get_grid(self):
        """(32x18 rgb-bytes eller None, ålder i sekunder). Spelaren före datorn, som get()."""
        with self.lock:
            if self.web_at and time.time() - self.web_at < 3 and self.web_grid:
                return self.web_grid, time.time() - self.web_at
            if self.grid and self.at:
                return self.grid, time.time() - self.at
        return None, 1e9

    @staticmethod
    def parse(r):
        vals = {}
        for k in REGIONS:
            v = (r or {}).get(k)
            if isinstance(v, list) and len(v) >= 4:
                vals[k] = (float(v[0]), float(v[1]), float(v[2]), float(v[3]), float(v[4]) if len(v) > 4 else 1.0)
        return vals

    def inject(self, r, age=0.0):
        """Färger från spelaren (via servern)."""
        vals = self.parse(r)
        if vals:
            with self.lock:
                if not self.web_at or time.time() - self.web_at > 30:
                    self.log("  -> skärmfärg: tar emot från spelaren på skärmen")
                self.web, self.web_at = vals, time.time() - max(0.0, age)
                self.web_grid = self._grid((r or {}).get("grid"))

    def get(self, region):
        """(r, g, b, ljus) för ett område och hur gammalt värdet är i sekunder."""
        with self.lock:
            if self.web_at and time.time() - self.web_at < 3:
                v = self.web.get(region) or self.web.get("all")
                return v, time.time() - self.web_at
            v = self.latest.get(region) or self.latest.get("all")
            return v, (time.time() - self.at) if self.at else 1e9
