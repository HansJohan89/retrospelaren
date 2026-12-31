"""Bussen kommer: Dalatrafiks bussar live, från Trafiklabs GTFS Regional (Samtrafiken).

- Tidtabellen (GTFS Regional Static, dt.zip) hämtas en gång i veckan och bearbetas bara för den
  hållplats som är vald på skärmen (och "framme vid"-hållplatsen, som avgör riktningen).
- Bussarnas positioner (GTFS Regional Realtime, VehiclePositions.pb) hämtas bara när en buss är
  nära: från några minuter före avgång tills den har lämnat hållplatsen. Antalet anrop räknas per
  månad och glesas ut om gratisnivåns kvot (Bronze, 30 000/månad) börjar ta slut.
- Ingen protobuf-modul behövs: det lilla som läses ur flödet avkodas här.
"""
import csv
import gzip
import io
import json
import math
import os
import struct
import threading
import time
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone, date

OP = "dt"                       # Dalatrafik
STATIC_URL = "https://opendata.samtrafiken.se/gtfs/%s/%s.zip?key=%s"
RT_URL = "https://opendata.samtrafiken.se/gtfs-rt/%s/VehiclePositions.pb?key=%s"
AREA_M = 3500                   # bussen visas när dess GPS-position är på de sista 3,5 km före hållplatsen (Slätta–Herrhagen)
MAX_AGE = 120                   # äldre GPS-positioner än 2 min räknas inte
WATCH_BEFORE = 10 * 60          # positioner hämtas från 10 min före avgång enligt tidtabellen
MONTH_BUDGET = int(os.environ.get("GTFS_RT_BUDGET", "28000"))


# ---------- svensk tid utan tzdata ----------
def _last_sunday(y, m):
    d = date(y, m + 1, 1) - timedelta(days=1) if m < 12 else date(y, 12, 31)
    return d - timedelta(days=(d.weekday() + 1) % 7)


def se_offset(ts):
    """Sekunder före UTC i Sverige vid tidpunkten ts (CET/CEST)."""
    u = datetime.fromtimestamp(ts, timezone.utc)
    start = datetime.combine(_last_sunday(u.year, 3), datetime.min.time(), timezone.utc) + timedelta(hours=1)
    end = datetime.combine(_last_sunday(u.year, 10), datetime.min.time(), timezone.utc) + timedelta(hours=1)
    return 7200 if start <= u < end else 3600


def se_midnight(d):
    """Unixtid för 'midnatt' för en GTFS-trafikdag (GTFS räknar från kl 12 minus 12 h)."""
    noon = datetime(d.year, d.month, d.day, 12, tzinfo=timezone.utc).timestamp()
    return noon - se_offset(noon) - 12 * 3600


def se_today(ts):
    return datetime.fromtimestamp(ts + se_offset(ts), timezone.utc).date()


# ---------- geometri ----------
def _xy(lat, lon, lat0):
    return (lon * 111320.0 * math.cos(math.radians(lat0)), lat * 110540.0)


def dist_m(a, b):
    lat0 = (a[0] + b[0]) / 2
    ax, ay = _xy(a[0], a[1], lat0); bx, by = _xy(b[0], b[1], lat0)
    return math.hypot(ax - bx, ay - by)


class Line:
    """En väg (shape eller hållplatserna i följd) med avstånd längs vägen."""
    def __init__(self, pts):
        self.pts = pts
        self.lat0 = pts[0][0] if pts else 60.6
        self.xy = [_xy(p[0], p[1], self.lat0) for p in pts]
        self.cum = [0.0]
        for i in range(1, len(self.xy)):
            self.cum.append(self.cum[-1] + math.hypot(self.xy[i][0] - self.xy[i - 1][0], self.xy[i][1] - self.xy[i - 1][1]))

    def project(self, p, lo=0.0, hi=1e12):
        """Avståndet längs vägen för punkten närmast p (bara mellan lo och hi meter). Ger (d, avstånd från vägen)."""
        x, y = _xy(p[0], p[1], self.lat0)
        best = (1e18, 0.0)
        for i in range(len(self.xy) - 1):
            if self.cum[i + 1] < lo or self.cum[i] > hi:
                continue
            (x1, y1), (x2, y2) = self.xy[i], self.xy[i + 1]
            dx, dy = x2 - x1, y2 - y1
            L2 = dx * dx + dy * dy
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / L2))
            px, py = x1 + t * dx, y1 + t * dy
            dd = (px - x) ** 2 + (py - y) ** 2
            if dd < best[0]:
                best = (dd, self.cum[i] + t * math.sqrt(L2))
        return best[1], math.sqrt(best[0])

    def cut(self, d0, d1, maxpts=220):
        out = []
        for i, c in enumerate(self.cum):
            if d0 <= c <= d1:
                out.append(self.pts[i])
        step = max(1, len(out) // maxpts)
        out = out[::step]
        return [[round(a, 6), round(b, 6)] for a, b in out]


# ---------- protobuf (bara det som behövs ur GTFS-RT) ----------
def _varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1
        r |= (c & 0x7F) << s
        if c < 0x80:
            return r, i
        s += 7


def _fields(b):
    i, n = 0, len(b)
    while i < n:
        k, i = _varint(b, i)
        f, w = k >> 3, k & 7
        if w == 0:
            v, i = _varint(b, i)
        elif w == 1:
            v = b[i:i + 8]; i += 8
        elif w == 2:
            L, i = _varint(b, i); v = b[i:i + L]; i += L
        elif w == 5:
            v = b[i:i + 4]; i += 4
        else:
            raise ValueError("okänd wire type %d" % w)
        yield f, w, v


def parse_vehicles(buf):
    """FeedMessage -> {trip_id: {lat, lon, bearing, speed, ts, seq, status, stop, start_date, vid}}"""
    out = {}
    for f, w, ent in _fields(buf):
        if f != 2 or w != 2:
            continue
        for f2, w2, vp in _fields(ent):
            if f2 != 4 or w2 != 2:
                continue
            v = {"trip": None, "lat": None, "lon": None, "bearing": None, "speed": None, "ts": 0, "seq": None, "status": None, "stop": None, "start_date": None, "vid": None}
            for f3, w3, x in _fields(vp):
                if f3 == 1 and w3 == 2:
                    for f4, w4, y in _fields(x):
                        if f4 == 1 and w4 == 2: v["trip"] = y.decode("utf-8", "ignore")
                        elif f4 == 3 and w4 == 2: v["start_date"] = y.decode("utf-8", "ignore")
                elif f3 == 2 and w3 == 2:
                    for f4, w4, y in _fields(x):
                        if w4 == 5:
                            val = struct.unpack("<f", y)[0]
                            if f4 == 1: v["lat"] = val
                            elif f4 == 2: v["lon"] = val
                            elif f4 == 3: v["bearing"] = val
                            elif f4 == 5: v["speed"] = val
                elif f3 == 3 and w3 == 0: v["seq"] = x
                elif f3 == 4 and w3 == 0: v["status"] = x      # 0 på väg in, 1 står vid, 2 på väg mot
                elif f3 == 5 and w3 == 0: v["ts"] = x
                elif f3 == 7 and w3 == 2: v["stop"] = x.decode("utf-8", "ignore")
                elif f3 == 8 and w3 == 2:
                    for f4, w4, y in _fields(x):
                        if f4 == 1 and w4 == 2: v["vid"] = y.decode("utf-8", "ignore")
            if v["trip"] and v["lat"] is not None and v["lon"] is not None:
                out[v["trip"]] = v
    return out


# ---------- tidtabellen ----------
def _secs(t):
    try:
        h, m, s = t.split(":")
        return int(h) * 3600 + int(m) * 60 + int(s)
    except Exception:
        return None


def _num6(ext):
    """ResRobots hållplats-id (740047670) -> de sex siffror som också finns i GTFS-id:t (047670)."""
    ext = "".join(ch for ch in str(ext or "") if ch.isdigit())
    return ext[3:9] if ext.startswith("740") and len(ext) >= 9 else ""


def _matches(sid, n6):
    return bool(n6) and len(sid) >= 13 and sid.startswith("902") and sid[7:13] == n6


def _rows(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))


def build(zpath, stop_ext, to_ext, stop_name=""):
    """Plockar ut det som behövs för en hållplats ur dt.zip."""
    n6, t6 = _num6(stop_ext), _num6(to_ext)
    with zipfile.ZipFile(zpath) as z:
        names = set(z.namelist())
        stops = {}
        ours, tos = set(), set()
        nm = (stop_name or "").split(" (")[0].strip().lower()
        for r in _rows(z, "stops.txt"):
            sid = r["stop_id"]
            try:
                stops[sid] = (float(r["stop_lat"]), float(r["stop_lon"]), r.get("stop_name", ""))
            except (ValueError, KeyError):
                continue
            if _matches(sid, n6): ours.add(sid)
            if _matches(sid, t6): tos.add(sid)
        if not ours and nm:                      # reserv: samma namn som på skärmen
            ours = {s for s, v in stops.items() if v[2].strip().lower() == nm}
        if not ours:
            return {"error": "Hittade inte hållplatsen i Dalatrafiks tidtabell", "n6": n6}
        mine, tseq = {}, {}
        for r in _rows(z, "stop_times.txt"):
            s = r["stop_id"]
            if s in ours:
                mine[r["trip_id"]] = (int(r["stop_sequence"]), _secs(r["departure_time"] or r["arrival_time"]), s)
            elif s in tos:
                tseq[r["trip_id"]] = int(r["stop_sequence"])
        cand = {t for t, (sq, _, _) in mine.items() if not tos or (t in tseq and tseq[t] > sq)}
        seqs = {t: [] for t in cand}
        for r in _rows(z, "stop_times.txt"):
            t = r["trip_id"]
            if t in seqs:
                seqs[t].append((int(r["stop_sequence"]), r["stop_id"], _secs(r["arrival_time"] or r["departure_time"]), _secs(r["departure_time"] or r["arrival_time"])))
        trips, services, shapes_need, routes, rshapes = {}, set(), set(), {}, {}
        for r in _rows(z, "trips.txt"):
            if r.get("shape_id"): rshapes.setdefault(r["route_id"], set()).add(r["shape_id"])
            if r["trip_id"] in cand:
                trips[r["trip_id"]] = {"route": r["route_id"], "svc": r["service_id"], "shape": r.get("shape_id") or "", "head": r.get("trip_headsign", "")}
                services.add(r["service_id"])
                if r.get("shape_id"): shapes_need.add(r["shape_id"])
        for r in _rows(z, "routes.txt"):
            routes[r["route_id"]] = r.get("route_short_name") or r.get("route_long_name") or ""
        days = {s: set() for s in services}
        if "calendar.txt" in names:
            wd = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
            for r in _rows(z, "calendar.txt"):
                if r["service_id"] not in days: continue
                d0 = datetime.strptime(r["start_date"], "%Y%m%d").date(); d1 = datetime.strptime(r["end_date"], "%Y%m%d").date()
                d = d0
                while d <= d1:
                    if r[wd[d.weekday()]] == "1": days[r["service_id"]].add(d.strftime("%Y%m%d"))
                    d += timedelta(days=1)
        if "calendar_dates.txt" in names:
            for r in _rows(z, "calendar_dates.txt"):
                if r["service_id"] not in days: continue
                if r["exception_type"] == "1": days[r["service_id"]].add(r["date"])
                elif r["exception_type"] == "2": days[r["service_id"]].discard(r["date"])
        net = set()   # alla vägar linjen kör (båda riktningarna), för 3D-kartan
        for info in trips.values(): net |= rshapes.get(info["route"], set())
        shapes_need |= net
        shapes = {s: [] for s in shapes_need}
        if shapes_need and "shapes.txt" in names:
            for r in _rows(z, "shapes.txt"):
                s = r["shape_id"]
                if s in shapes:
                    shapes[s].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"])))
        used = set()
        out_trips = {}
        for t, info in trips.items():
            st = sorted(seqs.get(t) or [])
            if not st: continue
            used.update(s for _, s, _, _ in st)
            sq, dep, sid = mine[t]
            out_trips[t] = {"line": routes.get(info["route"], ""), "head": info["head"], "svc": info["svc"], "shape": info["shape"],
                            "stops": [[s, a, d] for _, s, a, d in st], "our": [i for i, x in enumerate(st) if x[1] == sid][0], "seq": sq}
        return {
            "n6": n6, "t6": t6, "built": time.time(), "v": 2, "net": sorted(net),
            "trips": out_trips,
            "days": {s: sorted(v) for s, v in days.items()},
            "shapes": {s: [[a, b] for _, a, b in sorted(v)] for s, v in shapes.items() if v},
            "stops": {s: stops[s] for s in used if s in stops},
            "ours": sorted(ours),
        }


class BusLive:
    def __init__(self, data_dir, key_static, key_rt, opener, log=print):
        self.dir = os.path.join(data_dir, "gtfs")
        os.makedirs(self.dir, exist_ok=True)
        self.key_static, self.key_rt, self.open, self.log = key_static, key_rt, opener, log
        self.g = None; self.gkey = None
        self.lines = {}
        self.busy = False; self.err = ""
        self.rt = (0.0, {}); self.rt_err = ""; self.rt_lock = threading.Lock()
        self.watch_until = 0.0
        self.rt_raw = b""
        self.calls_file = os.path.join(self.dir, "rtcalls.json")

    # --- tidtabellen ---
    def _zip(self):
        return os.path.join(self.dir, OP + ".zip")

    def _download(self):
        k = self.key_static()
        if not k:
            raise LookupError("GTFS_STATIC_KEY saknas")
        tmp = self._zip() + ".tmp"
        with self.open(STATIC_URL % (OP, OP, k), {"Accept-Encoding": "gzip"}, 120) as r, open(tmp, "wb") as f:
            while True:
                b = r.read(1 << 16)
                if not b: break
                f.write(b)
        os.replace(tmp, self._zip())

    def _refresh(self, stop_ext, to_ext, name):
        try:
            z = self._zip()
            if not os.path.exists(z) or time.time() - os.path.getmtime(z) > 7 * 86400:
                self.log("buss: hämtar Dalatrafiks tidtabell")
                self._download()
            key = "%s-%s" % (_num6(stop_ext) or "x", _num6(to_ext) or "x")
            cache = os.path.join(self.dir, "%s-%s.json" % (OP, key))
            g = None
            if os.path.exists(cache) and os.path.getmtime(cache) >= os.path.getmtime(z):
                with open(cache, encoding="utf-8") as f: g = json.load(f)
                if g.get("v") != 2: g = None
            if g is None:
                t0 = time.time()
                g = build(z, stop_ext, to_ext, name)
                with open(cache, "w", encoding="utf-8") as f: json.dump(g, f)
                self.log("buss: tidtabellen klar på %.0f s (%d turer)" % (time.time() - t0, len(g.get("trips") or {})))
            self.g, self.gkey, self.lines, self.err = g, (stop_ext, to_ext), {}, g.get("error", "")
        except Exception as e:
            self.err = str(e).replace(self.key_static() or "\0", "***")
            self.log("buss: " + self.err)
        finally:
            self.busy = False

    def ensure(self, stop_ext, to_ext, name):
        stale = os.path.exists(self._zip()) and time.time() - os.path.getmtime(self._zip()) > 7 * 86400
        if (self.gkey != (stop_ext, to_ext) or stale) and not self.busy:
            if self.gkey != (stop_ext, to_ext): self.g = None
            self.busy = True
            threading.Thread(target=self._refresh, args=(stop_ext, to_ext, name), daemon=True).start()
        return self.g

    # --- positionerna ---
    def _calls(self, add=0):
        m = datetime.now(timezone.utc).strftime("%Y-%m")
        try:
            with open(self.calls_file) as f: d = json.load(f)
        except Exception:
            d = {}
        if d.get("m") != m: d = {"m": m, "n": 0}
        if add:
            d["n"] += add
            try:
                with open(self.calls_file, "w") as f: json.dump(d, f)
            except OSError:
                pass
        return d["n"]

    def interval(self):
        """15 s normalt; glesare om månadens kvot är på väg att ta slut."""
        now = datetime.now(timezone.utc)
        first = datetime(now.year, now.month, 1, tzinfo=timezone.utc)
        nxt = datetime(now.year + (now.month == 12), now.month % 12 + 1, 1, tzinfo=timezone.utc)
        share = (now - first).total_seconds() / (nxt - first).total_seconds()
        used = self._calls()
        if used >= MONTH_BUDGET: return 1e9
        if used > MONTH_BUDGET * share * 1.05: return 40
        return 20

    def vehicles(self):
        at, v = self.rt
        if time.time() - at < self.interval():
            return v
        with self.rt_lock:
            at, v = self.rt
            if time.time() - at < self.interval():
                return v
            k = self.key_rt()
            if not k:
                self.rt_err = "GTFS_RT_KEY saknas"; return {}
            try:
                with self.open(RT_URL % (OP, k), {"Accept-Encoding": "gzip"}, 10) as r:
                    b = r.read()
                    self.rt_hdr = {h: r.headers.get(h) for h in ("Date", "Last-Modified", "ETag", "Age", "Cache-Control", "Content-Length")}
                    if r.headers.get("Content-Encoding") == "gzip" or b[:2] == b"\x1f\x8b":
                        b = gzip.decompress(b)
                self._calls(1)
                self.rt_raw = b
                v = parse_vehicles(b); self.rt_err = ""
            except Exception as e:
                self._calls(1)
                self.rt_err = str(e).replace(k, "***")
                v = {}
            self.rt = (time.time(), v)
            return v

    # --- vad skärmen ska visa ---
    def _line(self, t):
        trip = self.g["trips"][t]
        key = trip["shape"] or ("stops:" + t)
        if key not in self.lines:
            pts = self.g["shapes"].get(trip["shape"]) if trip["shape"] else None
            if not pts or len(pts) < 2:
                pts = [self.g["stops"][s][:2] for s, _, _ in trip["stops"] if s in self.g["stops"]]
            ln = Line([tuple(p) for p in pts])
            # hållplatsernas läge längs vägen, i ordning (sökningen fortsätter framåt så att slingor inte lurar)
            ds, lo = [], 0.0
            for s, a, d in trip["stops"]:
                p = self.g["stops"].get(s)
                if not p:
                    ds.append(lo); continue
                dd, _ = ln.project(p[:2], lo)
                ds.append(dd); lo = dd
            self.lines[key] = (ln, ds)
        return self.lines[key]

    def probe(self):
        """Felsökning: hur många av bussarna i GPS-flödet som går på turer i den inlästa tidtabellen."""
        self.rt = (0.0, {})
        v = self.vehicles()
        trips = (self.g or {}).get("trips") or {}
        now = time.time()
        ts = sorted(x.get("ts") or 0 for x in v.values())
        ours = []
        for k in v:
            if k in trips:
                tr = trips[k]; x = v[k]
                ours.append({"trip": k, "line": tr["line"], "dep": tr["stops"][tr["our"]][2], "start_date": x.get("start_date"), "age": round(now - (x.get("ts") or 0)),
                             "lat": x["lat"], "lon": x["lon"], "seq": x.get("seq"), "our_seq": tr["seq"]})
        hts = None
        try:
            for f, w, hdr in _fields(self.rt_raw or b""):
                if f == 1 and w == 2:
                    for f2, w2, x in _fields(hdr):
                        if f2 == 3 and w2 == 0: hts = x
        except Exception:
            pass
        return {"header_age": round(now - hts) if hts else None, "http": getattr(self, "rt_hdr", None), "vehicles": len(v), "ours": ours[:6], "newest_age": round(now - ts[-1]) if ts else None, "oldest_age": round(now - ts[0]) if ts else None,
                "err": self.rt_err, "calls": self._calls()}

    def _net(self, st, r=4000):
        """Linjens alla vägar nära hållplatsen (delar inom r meter), för att rita hela linjen genom kartan."""
        if not st: return []
        ck = ("net", r)
        if ck in self.lines: return self.lines[ck]
        out = []
        for sid in self.g.get("net") or []:
            pts = self.g["shapes"].get(sid) or []
            cur = []
            for p in pts:
                if dist_m((st[0], st[1]), p) <= r: cur.append(p)
                elif cur:
                    if len(cur) > 1: out.append(cur)
                    cur = []
            if len(cur) > 1: out.append(cur)
        # glesa ut och ta bort dubbletter (samma väg i flera turer)
        seen, res = set(), []
        for seg in out:
            step = max(1, len(seg) // 300)
            seg = [[round(a, 5), round(b, 5)] for a, b in seg[::step]] + [[round(seg[-1][0], 5), round(seg[-1][1], 5)]]
            k = (tuple(seg[0]), tuple(seg[-1]), len(seg))
            if k in seen: continue
            seen.add(k); res.append(seg)
        self.lines[ck] = res
        return res

    def _area(self, t):
        """Hållplatsen och vägen dit (de sista ~3,5 km), för kartan när ingen buss är nära."""
        tr = self.g["trips"][t]
        ln, sd = self._line(t)
        our_d = sd[tr["our"]]
        st = self.g["stops"].get(tr["stops"][tr["our"]][0])
        via = [self.g["stops"][s][2] for (s, _, _), d in zip(tr["stops"], sd) if our_d - 3500 <= d <= our_d and s in self.g["stops"]]
        return {"stop": {"lat": st[0], "lon": st[1], "name": st[2]} if st else None, "area": ln.cut(our_d - 3500, our_d + 400), "via": via,
                "route": ln.cut(our_d - 9000, our_d + 5000, 700), "net": self._net(st)}   # hela linjen genom kartan (3D-kartan)

    def state(self, bus):
        now = time.time()
        stop_ext, to_ext, name = (bus or {}).get("id"), (bus or {}).get("to"), (bus or {}).get("name", "")
        try:     # hur långt bort (längs linjen) bussen visas på kartan, inställbart i appen
            area_m = max(500, min(15000, int((bus or {}).get("liveArea") or AREA_M)))
        except (TypeError, ValueError):
            area_m = AREA_M
        if not stop_ext:
            return {"active": False, "why": "ingen hållplats"}
        if not self.key_static():
            return {"active": False, "why": "nyckel saknas", "nokey": True}
        g = self.ensure(stop_ext, to_ext, name)
        if not g:
            return {"active": False, "why": self.err or "laddar tidtabellen", "loading": not self.err}
        if g.get("error"):
            return {"active": False, "why": g["error"]}
        today = se_today(now)
        cands, upcoming = [], None
        for d in (today - timedelta(days=1), today, today + timedelta(days=1)):
            ds, mid = d.strftime("%Y%m%d"), se_midnight(d)
            for t, tr in g["trips"].items():
                if ds not in (g["days"].get(tr["svc"]) or ()): continue
                dep = tr["stops"][tr["our"]][2]
                if dep is None: continue
                ts = mid + dep
                if ts > now and (upcoming is None or ts < upcoming[0]):
                    upcoming = (ts, tr["line"], tr["head"] or (g["stops"].get(tr["stops"][-1][0]) or ["", "", ""])[2], t)
                if -20 * 60 < ts - now < 30 * 60:
                    cands.append((ts, t, mid, ds))
        cands.sort()
        nxt = None
        need_rt = any(-6 * 60 < ts - now < WATCH_BEFORE for ts, _, _, _ in cands) or now < self.watch_until
        veh = self.vehicles() if need_rt and self.key_rt() else {}
        newest = max((x.get("ts") or 0 for x in veh.values()), default=0)
        feed = {"stale": bool(veh) and now - newest > MAX_AGE, "newest": newest} if veh else None
        for ts, t, mid, ds in cands:
            tr = g["trips"][t]
            v = veh.get(t)
            if v and v.get("start_date") and v["start_date"] != ds:
                v = None
            if v and v.get("ts") and now - v["ts"] > MAX_AGE:
                v = None            # gammal position (flödet står still): visas aldrig
            stop = g["stops"].get(tr["stops"][tr["our"]][0])
            last = g["stops"].get(tr["stops"][-1][0])
            out = {"line": tr["line"], "dest": tr["head"] or (last[2] if last else ""), "sched": ts, "eta": ts, "delay": 0,
                   "stop": {"lat": stop[0], "lon": stop[1], "name": stop[2]} if stop else None, "bus": None, "path": [], "dist": None}
            ln, sd = self._line(t)
            our_d = sd[tr["our"]]
            departed, in_area = False, False
            if v:
                bd, off = ln.project((v["lat"], v["lon"]), max(0.0, our_d - 15000), our_d + 3000)
                # försening: var bussen är nu jämfört med tidtabellen (tiden mellan hållplatserna räknas jämnt)
                sched_here = None
                for i in range(len(sd) - 1):
                    if sd[i] <= bd <= sd[i + 1]:
                        a = tr["stops"][i][2]; b = tr["stops"][i + 1][1]
                        if a is not None and b is not None:
                            f = 0 if sd[i + 1] == sd[i] else (bd - sd[i]) / (sd[i + 1] - sd[i])
                            sched_here = mid + a + f * (b - a)
                        break
                when = v.get("ts") or now
                delay = max(-300, min(3600, when - sched_here)) if sched_here else 0
                out["delay"] = round(delay)
                out["eta"] = ts + max(0, delay) if bd < our_d else ts
                out["dist"] = round(max(0.0, our_d - bd))
                out["bus"] = {"lat": round(v["lat"], 6), "lon": round(v["lon"], 6), "bearing": v.get("bearing"), "speed": v.get("speed"), "ts": v.get("ts"), "off": round(off)}
                departed = bd > our_d + 35 or (v.get("seq") is not None and v["seq"] > tr["seq"] and v.get("status") != 1 and bd > our_d - 20)
                in_area = not departed and off < 400 and our_d - area_m <= bd
                out["path"] = ln.cut(min(bd, our_d) - 400, our_d + 250)
                self.watch_until = max(self.watch_until, now + 60)      # följ bussen så länge den syns i flödet
            elif now > ts + 120:
                departed = True     # ingen GPS och tiden har passerat: hoppa till nästa avgång (visas aldrig på kartan)
            if departed:
                continue
            if not in_area:
                # bussen är inte i området (eller har ingen GPS-position): inget på kartan, bara nästa avgång
                if nxt is None:
                    nxt = {"line": out["line"], "dest": out["dest"], "eta": out["eta"], "delay": out["delay"] if v else None, "gps": bool(v),
                           "dist": out["dist"], "t": t}
                continue
            out.update(self._area(t))
            out.update({"active": True, "now": now, "poll": max(5, min(20, self.interval())), "gps": True, "rterr": self.rt_err,
                        "age": round(now - v["ts"]) if v.get("ts") else None})
            return out
        if nxt:
            t = nxt.pop("t")
            r = {"active": False, "next": nxt, "rt": bool(veh), "feed": feed, "why": "nästa buss om %d min" % max(0, round((nxt["eta"] - now) / 60))}
            r.update(self._area(t))
            return r
        nx = {"line": upcoming[1], "dest": upcoming[2], "eta": upcoming[0]} if upcoming else None
        r = {"active": False, "why": "inga bussar den närmaste halvtimmen", "next": nx, "trips": len(g["trips"])}
        if upcoming:
            r.update(self._area(upcoming[3]))
        return r
