"""
Tapo-lampor (TP-Link), t.ex. ljuslisten Tapo L900. Styrs direkt i hemnätet med python-kasa;
TP-Link-kontot behövs bara för inloggningen mot lampan, inget går via molnet.

Inloggningen ligger i tapo_login.json bredvid den här filen (bara hubbens användare kan läsa den).
Den skapas av uppdatera-pi.bat första gången:  python3 tapo.py --setup

Lamporna får id "tapo-<mac>" och finns sedan bland de andra lamporna (egna ljusgrupper, scener,
effekter, apparna). Tapo-lampor tar inte glidtider, så hubben glider själv: den skickar mellanlägen
några gånger i sekunden tills lampan nått målet.

Läget beskrivs som i scenerna: {"on", "dim" 1-100, "kind": "color"|"white", "color": "#rrggbb", "temp" 0-100}
(temp 0 = varmast).
"""
import asyncio
import colorsys
import json
import math
import os
import socket
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
LOGIN = os.path.join(HERE, "tapo_login.json")
HOSTS = os.path.join(HERE, "tapo_hosts.json")      # adresserna där lamporna fanns förra gången
KNOWN = os.path.join(HERE, "tapo_lamps.json")      # lamporna som hittats någon gång (syns i listorna även när de inte svarar)
# Listen byter rakt av vid varje kommando och hinner ca 5 i sekunden. För att det ska se mjukt ut
# får varje steg bara vara litet: färg och ljus glider med högst den här farten (per sekund).
RATE_DIM = 0.22             # ljusstyrka: andel av nuvarande nivå (relativt, så att svagt ljus inte hoppar)
RATE_DIM_MIN = 2.0          # ... men minst så här många procentenheter
RATE_HUE = 30.0             # färgton, grader
RATE_SAT = 0.35             # mättnad
RATE_T = 20.0               # vit färgtemperatur, procentenheter
STEP_MIN = 0.07             # kortaste tid mellan två kommandon till samma lampa (annars styr svarstiden)

try:
    from kasa import Discover, Credentials, Module, LightState
    HAVE_KASA = True
except Exception:            # python-kasa saknas (eller för gammal Python)
    HAVE_KASA = False


def _hex_to_hs(c):
    c = str(c or "").lstrip("#")
    try:
        r, g, b = (int(c[i:i + 2], 16) / 255 for i in (0, 2, 4))
    except ValueError:
        return None
    h, s, _ = colorsys.rgb_to_hsv(r, g, b)
    return h * 360, s


def _hs_to_hex(h, s):
    r, g, b = colorsys.hsv_to_rgb((h % 360) / 360, max(0, min(1, s)), 1)
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def load_login():
    try:
        with open(LOGIN, encoding="utf-8") as f:
            j = json.load(f)
        if j.get("user") and j.get("password"):
            return j
    except Exception:
        pass
    return None


class _Lamp:
    def __init__(self, lid, dev):
        self.id, self.dev = lid, dev
        self.lock = threading.Lock()
        self.cur = None          # det senast skickade läget {on, dim, mode, h, s, t}
        self.start = None        # glidningens början
        self.target = None
        self.t0 = self.t1 = 0.0
        self.wake = threading.Event()
        self.fails = 0
        self.chase, self.shown, self.shown_at, self.tau = False, None, 0.0, 0.33
        self.io = threading.Lock()   # ett anrop åt gången mot lampan (läsning och ändring krockar annars)
        self.read_at = 0.0
        self.hold = False        # test pågår: arbetaren skickar inget
        self.resend = False      # skicka läget igen även om det inte ändrats
        self.native_want = None  # listens egen effekt som ska köras: (namn, ljusstyrka 1-100) eller None
        self.native_on = None    # ... och den som körs just nu
        self.organ = False       # ljusorgeln styr listen (musik spelas)
        self.under = None        # läget scenen vill ha under tiden (sätts tillbaka efteråt)
        self.under_native = None


class Tapo:
    def __init__(self, log, cfg=None):
        self.log = log
        self.cfg = cfg or {}
        self.lamps = {}            # id -> _Lamp
        self.info = {}             # id -> lampans uppgifter för lamplistan
        self.loop = None
        self.creds = None
        self.ready = threading.Event()
        self.on_new = None           # anropas när en ny lampa hittats (hubben skickar då lamplistan)
        if not HAVE_KASA:
            if load_login():
                log("(varning: Tapo: python-kasa saknas, kör uppdatera-pi.bat)")
            return
        login = load_login()
        if not login:
            return                 # ingen Tapo inställd: tyst
        self.creds = Credentials(login["user"], login["password"])
        try:
            with open(KNOWN, encoding="utf-8") as f:
                for i in json.load(f):
                    if isinstance(i, dict) and i.get("id"):
                        self.info[i["id"]] = dict(i, offline=True)
        except Exception:
            pass
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=self.loop.run_forever, daemon=True, name="tapo").start()
        threading.Thread(target=self._discover_loop, daemon=True, name="tapo-sök").start()

    @property
    def enabled(self):
        return self.loop is not None

    def _run(self, coro, timeout=8):
        fut = asyncio.run_coroutine_threadsafe(coro, self.loop)
        try:
            return fut.result(timeout)
        except BaseException:
            fut.cancel()                      # låt inte hängande anrop samlas på hög mot lampan
            raise

    # ---- hitta lamporna ----
    def _discover_loop(self):
        wait = 5
        while True:
            try:
                self.discover()
            except Exception as e:
                self.log("(varning: Tapo: sökningen misslyckades: %s)" % e)
            self.ready.set()
            # inga lampor än: sök ofta; annars någon gång i timmen (ny IP-adress, ny lampa)
            time.sleep(30 if not self.lamps else 3600)

    def _known_hosts(self):
        try:
            with open(HOSTS, encoding="utf-8") as f:
                return [str(h) for h in json.load(f) if h]
        except Exception:
            return []

    def discover(self):
        def unsupported(err):
            # en Tapo-lampa svarade men python-kasa kan inte prata med den (t.ex. ny programvara i lampan)
            k = str(err)[:200]
            if k not in getattr(self, "_unsup_logged", set()):
                self._unsup_logged = getattr(self, "_unsup_logged", set()) | {k}
                self.log("  (varning: Tapo: en lampa svarade men går inte att styra härifrån: %s)" % k)
        try:
            found = self._run(Discover.discover(credentials=self.creds, discovery_timeout=5, on_unsupported=unsupported), 30) or {}
        except TypeError:
            found = self._run(Discover.discover(credentials=self.creds, discovery_timeout=5), 30) or {}
        # sändningen i nätet missar ibland en lampa: fråga adresserna där de fanns förra gången direkt
        for host in self._known_hosts():
            if host not in found:
                try:
                    dev = self._run(Discover.discover_single(host, credentials=self.creds, discovery_timeout=5), 20)
                    if dev is not None:
                        found[host] = dev
                except Exception:
                    pass
        if not found and not self.lamps and time.time() - getattr(self, "_swept", 0) > 600:
            # varken sändningen eller de gamla adresserna gav något (t.ex. ny IP-adress och routern
            # släpper inte igenom sändningen): fråga varje adress i hemnätet direkt, högst var 10:e minut
            self._swept = time.time()
            found.update(self._sweep())
        n_new = 0
        ok_hosts = []
        for host, dev in found.items():
            err = None
            for attempt in range(3):
                try:
                    self._run(dev.update(), 15)
                    err = None
                    break
                except Exception as e:
                    err = e
                    time.sleep(3)
            if err is not None:
                msg = str(err) or type(err).__name__
                if "challenge" in msg or "credential" in msg.lower():
                    self.log('  (varning: Tapo: %s godkänner inte inloggningen. Är Tredjepartskompatibilitet på (Tapo-appen: Jag > Tredjepartstjänster) och stämmer kontot? Kör uppdatera-pi.bat för att skriva in det igen)' % host)
                else:
                    self.log('  (varning: Tapo: %s svarar inte (%s). Dra ur listens ström i 10 s om det håller i sig.)' % (host, msg))
                continue
            ok_hosts.append(host)
            if Module.Light not in dev.modules:
                continue
            lid = "tapo-" + str(dev.mac).replace(":", "").replace("-", "").lower()
            mods = dev.modules
            temp = Module.ColorTemperature in mods
            krange = (2500, 6500)
            if temp:
                try:
                    r = mods[Module.ColorTemperature].valid_temperature_range
                    if r and r[1] > r[0] > 0:
                        krange = (int(r[0]), int(r[1]))
                except Exception:
                    pass
            info = {"id": lid, "name": dev.alias or "Tapo-lampa", "model": dev.model or "Tapo",
                    "color": "hs" if Module.Color in mods else None, "temp": temp,
                    "dim": Module.Brightness in mods, "tapo": True, "host": host, "krange": krange,
                    "room": self.cfg.get("room") or "Tapo"}
            old = self.lamps.get(lid)
            if old is None:
                lamp = _Lamp(lid, dev)
                self.lamps[lid] = lamp
                threading.Thread(target=self._worker, args=(lamp,), daemon=True, name="tapo-" + lid[-4:]).start()
                n_new += 1
                self.log('  Tapo "%s": %s [%s; %s] på %s' % (info["name"], lid, info["model"],
                         "färg" + (" och vitt" if temp else "") if info["color"] else "bara ljusstyrka", host))
            else:
                old.dev = dev
            self.info[lid] = info
        if self.lamps:
            try:
                with open(KNOWN, "w", encoding="utf-8") as f:
                    json.dump([self.info[k] for k in self.lamps if k in self.info], f)
            except Exception:
                pass
        if ok_hosts:
            try:
                with open(HOSTS, "w", encoding="utf-8") as f:
                    json.dump(sorted(set(ok_hosts + [i.get("host") for i in self.info.values() if i.get("host")])), f)
            except Exception:
                pass
        if n_new and self.on_new:
            try:
                self.on_new()
            except Exception:
                pass
        if not found and not self.lamps and time.time() - getattr(self, "_none_logged", 0) > 3600:
            self._none_logged = time.time()      # en gång i timmen räcker (loggen fylldes annars av det här)
            self.log("  Tapo: hittar inga Tapo-lampor i nätet (är listen inkopplad, och syns den i Tapo-appen?)")
        return n_new

    def _sweep(self):
        try:
            sk = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sk.connect(("192.0.2.1", 9))                 # skickar inget, ger bara den egna adressen
            me = sk.getsockname()[0]
            sk.close()
        except Exception:
            return {}
        net = me.rsplit(".", 1)[0]

        answered = {}

        async def one(ip):
            try:
                return ip, await Discover.discover_single(ip, credentials=self.creds, discovery_timeout=3)
            except (asyncio.TimeoutError, TimeoutError):
                return ip, None                       # ingen lampa på den adressen
            except Exception as e:
                answered[ip] = "%s: %s" % (type(e).__name__, str(e)[:160])   # något svarade, men det gick inte
                return ip, None

        async def all_():
            sem = asyncio.Semaphore(40)

            async def lim(ip):
                async with sem:
                    return await one(ip)
            return await asyncio.gather(*[lim("%s.%d" % (net, i)) for i in range(1, 255) if "%s.%d" % (net, i) != me])
        try:
            res = self._run(all_(), 120)
        except Exception as e:
            self.log("(varning: Tapo: genomsökningen av hemnätet misslyckades: %s)" % e)
            return {}
        out = {ip: dev for ip, dev in res if dev is not None}
        try:
            from importlib.metadata import version as _v
            kv = _v("python-kasa")
        except Exception:
            kv = "?"
        self.log("  Tapo: sökte igenom %s.1–254 (python-kasa %s): %s" % (net, kv, ", ".join(sorted(out)) if out else "ingen gick att koppla upp mot"))
        for ip, e in sorted(answered.items()):
            self.log("    %s svarade men: %s" % (ip, e))
        return out

    def lamp_list(self):
        return [{k: v for k, v in i.items() if k not in ("host", "krange")} for i in self.info.values()]

    def has(self, lid):
        return str(lid) in self.lamps

    # ---- läsa ----
    def read(self, lid):
        lamp = self.lamps.get(str(lid))
        if lamp is None:
            return None
        # läses inte oftare än var 10:e sekund, och aldrig mitt i en ändring
        if time.time() - lamp.read_at < 10 or not lamp.io.acquire(timeout=0.5):
            return self.cached(lid)
        try:
            lamp.read_at = time.time()
            self._run(lamp.dev.update(), 6)
            st = lamp.dev.modules[Module.Light].state
        except Exception:
            return self.cached(lid)
        finally:
            lamp.io.release()
        out = {"on": bool(st.light_on)}
        if st.brightness:
            out["dim"] = max(1, round((int(st.brightness) - 10) / 0.9))   # tillbaka till scenernas 1–100
        if st.color_temp:
            k0, k1 = self.info[lamp.id]["krange"]
            out.update(kind="white", temp=max(0, min(100, round((st.color_temp - k0) / (k1 - k0) * 100))))
        elif st.hue is not None:
            out.update(kind="color", color=_hs_to_hex(st.hue, (st.saturation or 0) / 100))
        with lamp.lock:
            if lamp.target is None or time.time() > lamp.t1 + 1:
                lamp.cur = self._internal(out, None)       # lampan kan ha ändrats i Tapo-appen
                lamp.target = None
        return out

    def cached(self, lid):
        lamp = self.lamps.get(str(lid))
        if lamp is None:
            return None
        with lamp.lock:
            c = lamp.target or lamp.cur
        if not c:
            return {"on": False, "dim": 60}
        out = {"on": c["on"], "dim": c["dim"]}
        if c["mode"] == "white":
            out.update(kind="white", temp=c["t"])
        else:
            out.update(kind="color", color=_hs_to_hex(c["h"], c["s"]))
        return out

    # ---- ställa in ----
    @staticmethod
    def _internal(s, base):
        """Scenformat -> internt läge, med base (nuvarande) för det som inte anges."""
        b = dict(base or {"on": False, "dim": 60, "mode": "white", "h": 30, "s": 0.0, "t": 35})
        if "on" in s:
            b["on"] = bool(s["on"])
        if s.get("dim") is not None:
            b["dim"] = max(1.0, min(100.0, float(s["dim"])))
        if s.get("kind") == "white":
            b["mode"], b["t"] = "white", max(0.0, min(100.0, float(s.get("temp", 35))))
        elif s.get("kind") == "color":
            hs = s.get("hs") or _hex_to_hs(s.get("color"))
            if hs:
                b["mode"], b["h"], b["s"] = "color", hs[0], hs[1]
        return b

    def set(self, lid, s, transition=None, chase=False, _organ=False):
        """Nytt läge för en lampa (scenformat, gärna bara en del). transition i sekunder.
        chase=True (Skärmfärg): målet byts hela tiden, så listen jagar det mjukt och jämnt i stället
        för att börja om en toning vid varje nytt mål (det gav ett ryckigt stanna-och-gå)."""
        lamp = self.lamps.get(str(lid))
        if lamp is None or not isinstance(s, dict):
            return False
        info = self.info.get(lamp.id) or {}
        if s.get("kind") == "white" and not info.get("temp") and info.get("color"):
            # färglist utan vitt: varmvitt görs som en färg, så att övergången mot färger blir mjuk (inget hopp)
            t = max(0.0, min(100.0, float(s.get("temp", 35))))
            s = dict(s, kind="color", hs=(29.0, 0.70 - 0.65 * t / 100))
        with lamp.lock:
            if lamp.organ and not _organ:
                # ljusorgeln styr nu: kom ihåg till efteråt
                if lamp.under_native and set(s) <= {"on", "dim"} and s.get("on", True):
                    if s.get("dim") is not None:
                        lamp.under_native = (lamp.under_native[0], float(s["dim"]))
                else:
                    lamp.under = self._internal(s, lamp.under)
                    lamp.under_native = None
                return True
            if lamp.native_want:
                if set(s) <= {"on", "dim"} and s.get("on", True):
                    if s.get("dim") is not None:              # ratten under listens egen effekt: bara ljusstyrkan
                        lamp.native_want = (lamp.native_want[0], float(s["dim"]))
                    lamp.wake.set()
                    return True
                lamp.native_want = None                       # annat läge: effekten stängs först
            base = lamp.target or lamp.cur
            tgt = self._internal(s, base)
            now = time.time()
            cur = self._now(lamp, now) if lamp.cur is not None else None
            # tänd -> tänd med övergång (effekter, skärmfärg, scenbyten): glid med begränsad fart
            glide = cur is not None and cur["on"] and tgt["on"] and (chase or float(transition or 0) > 0)
            if glide:
                if not lamp.chase:
                    lamp.shown, lamp.shown_at = cur, now
                lamp.chase = True
                lamp.tau = max(0.12, float(transition or 1.0) / 3)
                lamp.target = tgt
                lamp.t0, lamp.t1 = now, now + 60          # arbetaren fortsätter tills läget nått målet
            else:
                lamp.start = cur
                lamp.chase = False
                if lamp.start and not lamp.start["on"] and tgt["on"]:
                    lamp.start = dict(lamp.start, on=True, dim=1.0)    # tänds: glid upp från svagt
                lamp.target = tgt
                lamp.t0, lamp.t1 = now, now + max(0.0, float(transition or 0))
        lamp.wake.set()
        return True

    def set_trad(self, lid, v, attrs):
        """Samma värden som till en Trådfri-lampa (lights.py:s attribut) -> Tapo."""
        s, tr = {}, None
        if attrs["state"] in v:
            s["on"] = bool(v[attrs["state"]])
        if attrs["dimmer"] in v:
            s["dim"] = max(1, round(v[attrs["dimmer"]] / 254 * 100))
        if attrs["mireds"] in v:
            s.update(kind="white", temp=(attrs["warm"] - v[attrs["mireds"]]) / (attrs["warm"] - attrs["cold"]) * 100)
        elif attrs["hue"] in v:
            s.update(kind="color", hs=(v[attrs["hue"]] / attrs["hue_max"] * 360, v.get(attrs["sat"], 0) / attrs["sat_max"]))
        elif attrs["x"] in v and attrs.get("xy_to_hs"):
            s.update(kind="color", hs=attrs["xy_to_hs"](v[attrs["x"]], v.get(attrs["y"])))
        if attrs["transition"] in v:
            tr = v[attrs["transition"]] / 10.0
        return self.set(lid, s, tr)

    @staticmethod
    def _mix(a, b, f):
        if a is None:
            return dict(b)
        out = dict(b)
        out["dim"] = a["dim"] + (b["dim"] - a["dim"]) * f
        if a["mode"] == b["mode"] == "color":
            dh = ((b["h"] - a["h"] + 180) % 360) - 180          # kortaste vägen runt färghjulet
            out["h"] = (a["h"] + dh * f) % 360
            out["s"] = a["s"] + (b["s"] - a["s"]) * f
        elif a["mode"] == b["mode"] == "white":
            out["t"] = a["t"] + (b["t"] - a["t"]) * f
        if a["on"] and not b["on"]:
            out["on"] = f < 1.0                                  # släck när glidningen är klar
        return out

    def _now(self, lamp, now):
        if lamp.chase and lamp.target is not None:
            # jaga målet: varje gång en bit närmare (exponentiellt), så rörelsen blir jämn och flytande
            a = lamp.shown or lamp.cur or lamp.target
            dt = max(0.0, now - lamp.shown_at)
            if not lamp.target["on"] or not a["on"]:
                out = dict(lamp.target)
            else:
                k = 1 - math.exp(-dt / lamp.tau)
                out = self._limit(a, self._mix(a, lamp.target, k), dt)
            lamp.shown, lamp.shown_at = out, now
            return dict(out)
        if lamp.target is None or lamp.t1 <= lamp.t0 or now >= lamp.t1:
            return dict(lamp.target or lamp.cur)
        f = (now - lamp.t0) / (lamp.t1 - lamp.t0)
        f = f * f * (3 - 2 * f)                     # mjuk start och mjukt slut, som en riktig toning
        return self._mix(lamp.start, lamp.target, f)

    @staticmethod
    def _limit(a, b, dt):
        """Högsta fart mot b från a under dt sekunder (se RATE_*): inga synliga hopp på listen."""
        out = dict(b)
        md = max(RATE_DIM_MIN, RATE_DIM * max(a["dim"], 1.0)) * dt
        out["dim"] = a["dim"] + max(-md, min(md, b["dim"] - a["dim"]))
        if a["mode"] == b["mode"] == "color":
            dh = ((b["h"] - a["h"] + 180) % 360) - 180
            mh = RATE_HUE * dt
            out["h"] = (a["h"] + max(-mh, min(mh, dh))) % 360
            ms = RATE_SAT * dt
            out["s"] = a["s"] + max(-ms, min(ms, b["s"] - a["s"]))
        elif a["mode"] == b["mode"] == "white":
            mt = RATE_T * dt
            out["t"] = a["t"] + max(-mt, min(mt, b["t"] - a["t"]))
        return out

    def _params(self, lamp, st):
        if not st["on"]:
            return {"device_on": False}
        info = self.info.get(lamp.id) or {}
        # Ljuslisten syns knappt under ~10 %: 1–100 i scenerna blir 10–100 på listen
        p = {"device_on": True, "brightness": int(round(10 + 0.9 * max(1, min(100, st["dim"]))))}
        if st["mode"] == "white" and info.get("temp"):
            k0, k1 = info.get("krange") or (2500, 6500)
            p["color_temp"] = int(round(k0 + (k1 - k0) * st["t"] / 100))
        elif info.get("color"):
            if st["mode"] == "white":                              # vitt på en ren färglampa
                h, s = 29, 0.70 - 0.65 * st["t"] / 100
            else:
                h, s = st["h"], st["s"]
            p.update(color_temp=0, hue=int(round(h)) % 360, saturation=int(round(max(0, min(1, s)) * 100)))
        return p

    def _worker(self, lamp):
        """Skickar lampans läge medan det glider. Så tätt som listen hinner svara (anropen går ett i
        taget, så takten styrs av svarstiden), men glesare en stund om den börjar krångla."""
        last_p, last_at, step = None, 0.0, STEP_MIN
        n, lat_sum, stat_at = 0, 0.0, time.time()
        while True:
            lamp.wake.wait(step)
            lamp.wake.clear()
            gap = step - (time.time() - last_at)
            if gap > 0:
                time.sleep(gap)
            if lamp.hold:
                continue
            if lamp.native_want != lamp.native_on:
                self._native_apply(lamp)
                continue
            if lamp.native_on:
                continue                                      # listen kör sin egen effekt
            if lamp.resend:
                last_p, lamp.resend = None, False
            with lamp.lock:
                if lamp.target is None:
                    continue
                now = time.time()
                st = self._now(lamp, now)                   # läget just nu (efter väntan, inte före)
                done = now >= lamp.t1
            p = self._params(lamp, st)
            if lamp.chase and lamp.target is not None and p == self._params(lamp, lamp.target):
                done = True                                  # framme: vila tills nästa ändring
            if p == last_p:
                if not done:
                    lamp.wake.set()
                continue
            t0 = time.time()
            try:
                with lamp.io:
                    self._run(lamp.dev.modules[Module.Light].set_state(LightState(
                        light_on=p["device_on"], brightness=p.get("brightness"), hue=p.get("hue"),
                        saturation=p.get("saturation"), color_temp=p.get("color_temp"))), 5)
                last_p, last_at = p, t0                     # takten räknas från när kommandot gick iväg
                n, lat_sum = n + 1, lat_sum + (time.time() - t0)
                step = max(STEP_MIN, step * 0.85)              # går bra: tillbaka mot full takt
                lamp.fails = 0
                with lamp.lock:
                    lamp.cur = st
                if not done:
                    lamp.wake.set()
            except Exception as e:
                lamp.fails += 1
                last_at = time.time()
                step = min(1.0, step * 2)                      # krånglar: glesare en stund
                if lamp.fails in (1, 10):
                    self.log('  (varning: Tapo "%s" svarade inte: %s)' % ((self.info.get(lamp.id) or {}).get("name", lamp.id), str(e) or type(e).__name__))
                if lamp.fails >= 3:
                    time.sleep(2)
                    try:
                        with lamp.io:
                            self._run(lamp.dev.update(), 8)     # ny inloggning mot lampan
                    except Exception:
                        pass
                lamp.wake.set()                            # försök igen
            if n and time.time() - stat_at > 300:
                self.log('  Tapo "%s": %d ändringar senaste %d min, svarstid %d ms' % ((self.info.get(lamp.id) or {}).get("name", lamp.id),
                         n, round((time.time() - stat_at) / 60), round(lat_sum / n * 1000)))
                n, lat_sum, stat_at = 0, 0.0, time.time()


    # ---- listens egna effekter (mjuka, listen kör dem själv) ----
    EFFECTS = ("Aurora", "Bubbling Cauldron", "Candy Cane", "Christmas", "Flicker", "Grandma's Christmas Lights",
               "Hanukkah", "Haunted Mansion", "Icicle", "Lightning", "Ocean", "Rainbow", "Raindrop", "Spring",
               "Sunrise", "Sunset", "Valentines")

    def native(self, lid, name, dim=None):
        """Starta listens egen effekt (None = stäng av den och gå tillbaka till vanligt läge)."""
        lamp = self.lamps.get(str(lid))
        if lamp is None:
            return False
        with lamp.lock:
            if lamp.organ:                                     # ljusorgeln styr nu: kom ihåg till efteråt
                lamp.under_native = (name, float(dim if dim is not None else 60)) if name else None
                return True
            if name:
                b = float(dim if dim is not None else ((lamp.target or lamp.cur or {}).get("dim") or 60))
                lamp.native_want = (name, b)
            else:
                lamp.native_want = None
        lamp.wake.set()
        return True

    # ---- ljusorgeln: listen följer ljusorgeln på Blaupunkt medan musik spelas ----
    def organ_set(self, lid, s):
        lamp = self.lamps.get(str(lid))
        if lamp is None:
            return False
        with lamp.lock:
            if not lamp.organ:
                lamp.organ = True
                lamp.under = dict(lamp.target or lamp.cur or {"on": False, "dim": 60, "mode": "white", "h": 30, "s": 0.0, "t": 35})
                lamp.under_native, lamp.native_want = lamp.native_want, None
        lamp.wake.set()
        return self.set(lid, s, 0, _organ=True)

    def organ_end(self, lid):
        """Musiken slutade: listen tillbaka till det scenen vill ha (mjukt)."""
        lamp = self.lamps.get(str(lid))
        if lamp is None:
            return
        with lamp.lock:
            if not lamp.organ:
                return
            lamp.organ = False
            nat, st = lamp.under_native, lamp.under
            lamp.under = lamp.under_native = None
        if nat:
            self.native(lid, nat[0], nat[1])
        elif st:
            ext = {"on": st["on"], "dim": st["dim"]}
            ext.update({"kind": "color", "hs": (st["h"], st["s"])} if st["mode"] == "color" else {"kind": "white", "temp": st["t"]})
            self.set(lid, ext, 1.5)

    def _native_apply(self, lamp):
        want, on = lamp.native_want, lamp.native_on
        le = lamp.dev.modules.get("LightEffect")
        if le is None:
            if want:
                self.log("  (varning: Tapo \"%s\" har inga egna effekter)" % (self.info.get(lamp.id) or {}).get("name", lamp.id))
            lamp.native_on = want
            return
        bri = int(round(10 + 0.9 * max(1, min(100, want[1])))) if want else 0
        try:
            with lamp.io:
                if want and on and want[0] == on[0]:
                    self._run(le.set_brightness(bri), 6)                  # samma effekt, ny ljusstyrka
                elif want:
                    if want[0] not in (getattr(le, "effect_list", None) or self.EFFECTS):
                        raise ValueError("okänd effekt %s" % want[0])
                    self._run(le.set_effect(want[0], brightness=bri), 6)
                    self.log("  -> Tapo \"%s\": listens effekt %s (%d %%)" % ((self.info.get(lamp.id) or {}).get("name", lamp.id), want[0], bri))
                else:
                    self._run(le.set_effect("Off"), 6)
                    lamp.resend = True                                    # vanliga läget skickas igen direkt
            lamp.native_on = want
        except Exception as e:
            self.log("  (varning: Tapo-effekt: %s)" % (str(e) or type(e).__name__))
            lamp.native_on = want                                         # försök inte om och om igen
        if not want:
            lamp.wake.set()

    # ---- test: kan listen tona själv? ----
    def _effect(self, lamp, seq, ms):
        """Listans egen toning: en sekvens som listen glider genom själv (ingen trafik under tiden)."""
        cols = [[int(round(h)) % 360, int(round(sa)), max(1, int(round(b)))] for h, sa, b in seq]
        return self._run(lamp.dev._query_helper("set_lighting_effect", {
            "custom": 1, "id": "TapoStrip_retroglide", "brightness": 100, "name": "retroglide", "enable": 1,
            "segments": [0], "expansion_strategy": 1, "display_colors": [cols[-1]], "type": "sequence",
            "duration": 0, "transition": int(ms), "direction": 1, "spread": 1, "repeat_times": 1, "sequence": cols}), 5)

    def _solid(self, lamp, h, sa, b):
        return self._run(lamp.dev.modules[Module.Light].set_state(LightState(
            light_on=True, brightness=int(b), hue=int(h), saturation=int(sa), color_temp=0)), 5)

    def _state_txt(self, lamp):
        try:
            with lamp.io:
                self._run(lamp.dev.update(), 8)
            i = lamp.dev.sys_info if hasattr(lamp.dev, "sys_info") else {}
            le = i.get("lighting_effect") or {}
            return "färg %s/%s ljus %s, effekt %s" % (i.get("hue"), i.get("saturation"), i.get("brightness"),
                                                    ("på (%s)" % le.get("name")) if le.get("enable") else "av")
        except Exception as e:
            return "kunde inte läsa (%s)" % (str(e) or type(e).__name__)

    def glide_test(self, which="2"):
        """Test av listens egen toning (via den inbyggda Aurora-effekten med egna färger).
        2: rött -> blått en gång på 3 s, ska stanna på blått. 3: fem färger, en ny toning i sekunden."""
        lamp = next(iter(self.lamps.values()), None)
        if lamp is None:
            self.log("  Tapo-test: ingen Tapo-lampa hittad")
            return
        L, dev = self.log, lamp.dev

        def aur(seq, ms, rep):
            return self._run(dev._query_helper("set_lighting_effect", {
                "custom": 0, "id": "TapoStrip_1MClvV18i15Jq3bvJVf0eP", "brightness": 100, "name": "Aurora",
                "enable": 1, "segments": [0], "expansion_strategy": 1, "display_colors": seq, "type": "sequence",
                "duration": 0, "transition": int(ms), "direction": 1, "spread": 1, "repeat_times": rep, "sequence": seq}), 6)
        try:
            lamp.hold = True
            time.sleep(0.5)
            with lamp.io:
                self._solid(lamp, 0, 100, 100)
            L("  Tapo-test %s: rött i 3 s" % which)
            time.sleep(3)
            if which == "3":
                L("  Tapo-test 3: rött -> gult -> grönt -> turkos -> blått, en ny toning varje sekund")
                hues, lat = [0, 60, 120, 180, 240], []
                for x, y in zip(hues, hues[1:]):
                    t0 = time.time()
                    with lamp.io:
                        aur([[x, 100, 100], [y, 100, 100]], 1000, 1)
                    lat.append((time.time() - t0) * 1000)
                    time.sleep(max(0.0, 1.0 - (time.time() - t0)))
                time.sleep(5)
                L("  Tapo-test 3: svarstider %s ms; efteråt %s" % (", ".join("%d" % v for v in lat), self._state_txt(lamp)))
            else:
                L("  Tapo-test 2: rött -> blått en gång på 3 s, ska sedan stanna på blått")
                with lamp.io:
                    aur([[0, 100, 100], [240, 100, 100]], 3000, 1)
                time.sleep(8)
                L("  Tapo-test 2: efteråt %s" % self._state_txt(lamp))
            L("  Tapo-test %s klart, tillbaka till scenen" % which)
        except Exception as e:
            L("  Tapo-test avbröts: %s" % (str(e) or type(e).__name__))
        finally:
            lamp.hold = False
            lamp.resend = True
            lamp.wake.set()


def _test(user, pw):
    """Söker Tapo-lampor och provar inloggningen. Ger (antal som svarade, antal där inloggningen gick)."""
    async def find():
        ok = 0
        found = await Discover.discover(credentials=Credentials(user, pw), discovery_timeout=5)
        for host, dev in found.items():
            try:
                await dev.update()
                print("  Hittade: %s (%s) på %s" % (dev.alias, dev.model, host))
                ok += 1
            except Exception as e:
                print("  %s svarar, men inloggningen gick inte." % host)
            finally:
                try:
                    await dev.disconnect()
                except Exception:
                    pass
        return len(found), ok
    try:
        return asyncio.run(find())
    except Exception as e:
        print("  Sökningen misslyckades: %s" % e)
        return 0, 0


def _setup():
    """Frågar efter TP-Link-kontot och sparar det (körs av uppdatera-pi.bat). Finns det redan en
    inloggning provas den först; går den inte frågar den efter kontot igen."""
    import getpass
    old = load_login()
    if old and HAVE_KASA:
        print("Tapo: provar den sparade inloggningen ...")
        n, ok = _test(old["user"], old["password"])
        if ok or not n:
            if not n:
                print("  Hittade inga Tapo-lampor just nu (är listen på?). Inloggningen sparas som den är.")
            return
        print("  Inloggningen fungerar inte. Skriv in kontot igen.")
    elif old and "--new" not in sys.argv:
        print("Tapo: inloggningen finns redan.")
        return
    print("Tapo-lampor: ange ditt TP-Link-konto, exakt som i Tapo-appen (stora och små bokstäver räknas).")
    print("  Lämna tomt för att hoppa över.")
    for attempt in range(3):
        user = input("  E-post: ").strip()
        if not user:
            print("  Hoppar över Tapo.")
            return
        pw = getpass.getpass("  Lösenord (syns inte när du skriver): ")
        fd = os.open(LOGIN + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"user": user, "password": pw}, f)
        os.replace(LOGIN + ".tmp", LOGIN)
        os.chmod(LOGIN, 0o600)
        print("  Sparat. Söker efter Tapo-lampor ...")
        if not HAVE_KASA:
            print("  python-kasa saknas, kan inte söka nu.")
            return
        n, ok = _test(user, pw)
        if ok:
            print("  Klart.")
            return
        if not n:
            print("  Hittade inga Tapo-lampor (är listen på och på samma wifi som Pi:n?). Hubben fortsätter leta.")
            return
        print("  Inloggningen gick inte. Kolla e-post och lösenord, och att Tredjepartskompatibilitet är på")
        print("  (Tapo-appen: Jag > Tredjepartstjänster). Dra ur listens ström i 10 s om du nyss slog på den.")
        if attempt < 2:
            print("  Försök igen:")


if __name__ == "__main__":
    if "--setup" in sys.argv:
        _setup()
