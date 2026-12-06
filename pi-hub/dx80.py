"""
Skärmen i skåpet är en Cisco Webex DX80. Den har ett eget viloläge: somnar den visar den sin egen
skärm ("Tap the screen to get started") i stället för Pi:ns bild, och då hjälper inget som sidan gör.
Hubben styr därför DX80:n över dess xAPI (https på hemnätet):

  * håller den vaken så länge skärmen ska vara på (kollar var 30:e sekund och väcker vid behov)
  * väcker den direkt när något ska synas: öppna/väck, TV, film, klipp, scen med skärm, musik
    som börjar spela i rummet, handkontrollen
  * låter den somna (riktigt svart) när skärmen stängs

Inloggningen till DX80:n ligger i dx80_login.json bredvid den här filen (bara hubbens användare kan
läsa den). Den skapas av uppdatera-pi.bat första gången:  python3 dx80.py --setup
"""
import base64
import json
import os
import re
import ssl
import sys
import threading
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LOGIN = os.path.join(HERE, "dx80_login.json")
STATE = os.path.join(HERE, "dx80_state.json")

# kommandon till skärmen som betyder "visa något" respektive "stäng"
WAKE_RE = re.compile(r'^(open|wake|svtlive:(?!\{"id":\s*"stop")|svtvid:|webplay:|plexplay:|hl:|svt:|page:|viz:|palette:|osd:)')
SHOW_SCREEN_RE = re.compile(r'"pic"\s*:\s*"on"|"anim"\s*:\s*"(warm|wake|noise)"')
OFF_SCREEN_RE = re.compile(r'"pic"\s*:\s*"off"')
# när en scen släcker bilden (t.ex. jalusin stängs) blir sidan svart men skärmen får vara vaken så här
# länge till: öppnas jalusin igen kommer bilden direkt, utan väckning, ingångsbyte och flimmer
DARK_MIN = float(os.environ.get("DX80_DARK_MIN", "20"))


def load_login():
    try:
        with open(LOGIN, encoding="utf-8") as f:
            j = json.load(f)
        if j.get("host") and j.get("user"):
            return j
    except Exception:
        pass
    return None


class DX80:
    def __init__(self, log, hdmi_on=None, hdmi_mode=None):
        self.log = log
        self.hdmi_mode = hdmi_mode             # läser/byter Pi:ns skärmläge (appsupport)
        self.mode_tries = []
        self.hdmi_on = hdmi_on                 # tänder Pi:ns HDMI-utgång (appsupport)
        self.login = load_login()
        self.want_on = True
        try:
            with open(STATE, encoding="utf-8") as f:
                self.want_on = bool(json.load(f).get("on", True))
        except Exception:
            pass
        self.last_state = None
        self.sleep_at = 0.0                    # svart men vaken: viloläge vid den här tiden
        self.health = {}
        self.fails = 0
        self.lock = threading.Lock()
        self.ctx = ssl.create_default_context()
        self.ctx.check_hostname = False
        self.ctx.verify_mode = ssl.CERT_NONE          # DX80:n har ett eget självsignerat certifikat

    @property
    def enabled(self):
        return self.login is not None

    # ---- xAPI ----
    def _req(self, path, body=None, timeout=8):
        url = "https://%s%s" % (self.login["host"], path)
        req = urllib.request.Request(url, data=body.encode("utf-8") if body else None, method="POST" if body else "GET")
        tok = base64.b64encode(("%s:%s" % (self.login["user"], self.login.get("password", ""))).encode("utf-8")).decode()
        req.add_header("Authorization", "Basic " + tok)
        if body:
            req.add_header("Content-Type", "text/xml")
        with urllib.request.urlopen(req, context=self.ctx, timeout=timeout) as r:
            return r.read().decode("utf-8", "replace")

    def standby_state(self):
        x = self._req("/getxml?location=/Status/Standby")
        m = re.search(r"<State[^>]*>([^<]+)</State>", x)
        return m.group(1).strip() if m else "?"

    def _cmd(self, xml):
        return self._req("/putxml", "<Command>%s</Command>" % xml)

    # ---- visa Pi:ns bild (HDMI-ingången) ----
    def _pc_connector(self):
        """Den HDMI-ingång som har signal (Pi:n), som (id, beskrivning av alla ingångar)."""
        x = self._req("/getxml?location=/Status/Video/Input")
        best, desc = None, []
        for m in re.finditer(r'<Connector item="(\d+)"[^>]*>(.*?)</Connector>', x, re.S):
            cid, body = m.group(1), m.group(2)
            sig = re.search(r"<SignalState[^>]*>([^<]+)<", body)
            con = re.search(r"<Connected[^>]*>([^<]+)<", body)
            typ = re.search(r"<Type[^>]*>([^<]+)<", body)
            desc.append("%s:%s/%s/%s" % (cid, typ.group(1) if typ else "?", con.group(1) if con else "?", sig.group(1) if sig else "?"))
            if sig and sig.group(1).strip() == "OK" and (not typ or "HDMI" in typ.group(1) or "DVI" in typ.group(1)):
                best = best or cid
        return best, ", ".join(desc)

    def _fix_mode(self):
        """DX80:n får Pi:ns bild men klarar inte läget: prova vanliga lägen ett i taget."""
        try:
            out, cur, modes = self.hdmi_mode()
        except Exception as e:
            self.log("(varning: kan inte läsa Pi:ns skärmläge: %s)" % e)
            return
        if not self.mode_tries:
            # 1280x720 först: i 1920x1080 får Chromium på Pi:n (1 GB) slut på minne; DX80:n skalar upp själv
            want = ["1280x720@60", "1280x720@50", "1920x1080@60", "1920x1080@50"]
            for w in want:
                hit = next((m for m in modes if m.startswith(w.split("@")[0] + "@") and abs(float(m.split("@")[1]) - float(w.split("@")[1])) < 0.6), None)
                if hit and hit not in self.mode_tries:
                    self.mode_tries.append(hit)
            self.log("  DX80 klarar inte Pi:ns skärmläge %s (utgång %s). Provar: %s" % (cur, out, ", ".join(self.mode_tries) or "inga passande lägen"))
            self._tried = []
        nxt = next((m for m in self.mode_tries if m not in self._tried and m != cur), None)
        if nxt is None:
            if not getattr(self, "_gave_up", False):
                self.log("(varning: DX80 tog inget av lägena %s)" % ", ".join(self.mode_tries))
                self._gave_up = True
            return
        self._tried.append(nxt)
        self.hdmi_mode(nxt)

    def prefer_720(self):
        """En gång per start: står Pi:n i 1920x1080 (för tungt för Chromium) byts den till 1280x720 i 60 Hz.
        Klarar inte DX80:n det tar _fix_mode över som vanligt."""
        if getattr(self, "_pref_done", False) or not self.hdmi_mode:
            return
        self._pref_done = True
        try:
            out, cur, modes = self.hdmi_mode()
            hit = next((m for m in modes if m.startswith("1280x720@") and abs(float(m.split("@")[1]) - 60) < 0.6), None)
            if cur and not cur.startswith("1280x720@") and hit:
                self.log("  Pi:ns skärmläge %s är för tungt för Chromium, byter till %s" % (cur, hit))
                self.mode_tries, self._tried = [], [hit]
                self.hdmi_mode(hit)
        except Exception as e:
            self.log("(varning: skärmläget: %s)" % e)

    def _presenting(self):
        x = self._req("/getxml?location=/Status/Conference/Presentation")
        return bool(re.search(r"<LocalInstance", x)) or bool(re.search(r"<Mode[^>]*>(Sending|LocalOnly)<", x))

    def show_pc(self, why=""):
        """Ser till att DX80:n visar Pi:ns bild i helskärm (som 'Visa PC' på skärmen)."""
        try:
            if self._presenting():
                return True
            cid, desc = self._pc_connector()
            if not cid and "HDMI/True/Unsupported" in desc and self.hdmi_mode:
                self._fix_mode()
                return False
            if not cid:
                if desc != getattr(self, "_last_desc", None):
                    self.log("  (varning: DX80 ser ingen signal från Pi:n på någon ingång: %s)" % desc)
                    self._last_desc = desc
                return False
            for xml in ('<Presentation><Start command="True"><ConnectorId>%s</ConnectorId><SendingMode>LocalOnly</SendingMode></Start></Presentation>' % cid,
                        '<Presentation><Start command="True"><ConnectorId>%s</ConnectorId></Start></Presentation>' % cid):
                r = self._cmd(xml)
                if "Error" not in r and "status=\"Error\"" not in r:
                    self.log("  -> DX80: visar Pi:ns bild (ingång %s%s)" % (cid, ", " + why if why else ""))
                    return True
                err = re.sub(r"<[^>]+>", " ", r)
            self.log("(varning: DX80 ville inte visa ingång %s: %s)" % (cid, " ".join(err.split())[:200]))
        except Exception as e:
            self._fail(e)
        return False

    on_change = None                       # hubben: publicera skärmens läge (på/av) till apparna

    def _set_want(self, on):
        if self.want_on != on:
            self.want_on = on
            if self.on_change:
                try:
                    self.on_change(on)
                except Exception:
                    pass
            try:
                with open(STATE, "w", encoding="utf-8") as f:
                    json.dump({"on": on}, f)
            except Exception:
                pass

    def wake(self, why=""):
        self._set_want(True)
        threading.Thread(target=self._wake, args=(why,), daemon=True).start()

    def dark(self, why=""):
        """Bilden släcks (sidan blir svart) men skärmen vilar först om DARK_MIN minuter."""
        self._set_want(False)
        self.sleep_at = time.time() + DARK_MIN * 60
        self.log("  -> DX80: bilden svart (%s); skärmen går i viloläge om %g min om inget händer" % (why or "släckt", DARK_MIN))

    def _wake(self, why):
        self.sleep_at = 0.0
        if self.hdmi_on:
            try:
                self.hdmi_on(True)
            except Exception:
                pass
        if not self.enabled:
            return
        with self.lock:
            try:
                st = self.standby_state()
                if st != "Off":
                    self._cmd('<Standby><Deactivate command="True"/></Standby>')
                    self.log("  -> DX80: väckt ur viloläget (%s%s)" % (st, ", " + why if why else ""))
                    time.sleep(2)
                else:
                    self._cmd('<Standby><ResetTimer command="True"><Delay>480</Delay></ResetTimer></Standby>')
                self.show_pc(why)
                self.fails = 0
            except Exception as e:
                self._fail(e)

    def wake_sync(self, why="", settle=1.2):
        """Som wake, men väntar tills skärmen är vaken och visar Pi:n (högst ca 8 s)."""
        self._set_want(True)
        was = None
        try:
            was = self.standby_state()
        except Exception:
            pass
        self._wake(why)
        if was not in (None, "Off"):
            end = time.time() + 6
            while time.time() < end:
                try:
                    if self.standby_state() == "Off" and self._presenting():
                        break
                except Exception:
                    pass
                time.sleep(0.4)
            time.sleep(settle)                 # bildsignalen hinner synas innan animationen börjar

    def sleep(self, why=""):
        self._set_want(False)
        self.sleep_at = 0.0
        if not self.enabled:
            return

        def go():
            with self.lock:
                try:
                    self._cmd('<Standby><Activate command="True"/></Standby>')
                    self.log("  -> DX80: viloläge (%s)" % (why or "stängd"))
                except Exception as e:
                    self._fail(e)
        threading.Thread(target=go, daemon=True).start()

    def status(self):
        """Loggar allt om DX80:n (kommandot dx80:status)."""
        def go():
            try:
                cid, desc = self._pc_connector() if self.enabled else (None, "ingen inloggning")
                extra = ""
                if self.hdmi_mode:
                    try:
                        o, cur, modes = self.hdmi_mode()
                        extra = ", Pi:ns läge %s på %s" % (cur, o)
                    except Exception as e:
                        extra = ", Pi:ns läge okänt (%s)" % e
                self.log("  DX80: ska vara %s, viloläge %s, ingångar %s, visar Pi:n: %s%s" % (
                    "på" if self.want_on else "av", self.standby_state() if self.enabled else "?", desc,
                    ("ja" if self._presenting() else "nej") if self.enabled else "?", extra))
            except Exception as e:
                self.log("(varning: DX80-status: %s)" % e)
        threading.Thread(target=go, daemon=True).start()

    def _fail(self, e):
        self.fails += 1
        if self.fails in (1, 20):
            msg = str(e)
            if "401" in msg:
                msg += " (fel användare/lösenord: kör  python3 dx80.py --setup --new  på Pi:n via uppdatera-pi.bat)"
            self.log("(varning: DX80 svarar inte: %s)" % msg)

    # ---- vad som händer i systemet ----
    def observe(self, c):
        """Varje kommando i kön passerar här: visa något = väck, stäng = vila."""
        if not c:
            return
        if c == "close":
            self.sleep("stäng")
        elif c.startswith("screen:"):
            if OFF_SCREEN_RE.search(c):
                self.dark("scen: släck bilden")
            elif SHOW_SCREEN_RE.search(c):
                self.wake("scen")
        elif WAKE_RE.match(c):
            self.wake(c.split(":")[0])

    def loop(self):
        while not self.enabled:                    # ingen DX80-inloggning: håll ändå Pi:ns utgång tänd
            if self.want_on and self.hdmi_on:
                try:
                    self.hdmi_on(True)
                except Exception:
                    pass
            time.sleep(30)
        self.log("DX80-skärmen styrs på %s (håller den vaken medan skärmen är på)." % self.login["host"])
        try:
            cid, desc = self._pc_connector()
            self.log("  DX80: viloläge %s, ingångar %s, visar Pi:n: %s" % (self.standby_state(), desc, "ja" if self._presenting() else "nej"))
        except Exception as e:
            self._fail(e)
        while True:
            try:
                if self.want_on:
                    st = self.standby_state()
                    if st != self.last_state and self.last_state is not None:
                        self.log("  DX80: viloläge %s -> %s" % (self.last_state, st))
                    self.last_state = st
                    if self.hdmi_on:
                        self.hdmi_on(True)
                    if st != "Off":
                        self._wake("höll på att somna")
                    else:
                        self._cmd('<Standby><ResetTimer command="True"><Delay>480</Delay></ResetTimer></Standby>')
                        self.prefer_720()
                        with self.lock:
                            self.show_pc()
                    self.health = {"ok": True, "standby": st, "pc": st == "Off" and self._presenting(), "at": time.time()}
                elif self.sleep_at and time.time() < self.sleep_at:
                    # svart men vaken (jalusin stängd en stund): håll skärmen vaken, så att bilden kommer direkt
                    self._cmd('<Standby><ResetTimer command="True"><Delay>480</Delay></ResetTimer></Standby>')
                    self.health = {"ok": True, "standby": "svart, vilar om %d min" % max(1, (self.sleep_at - time.time()) // 60), "pc": False, "at": time.time()}
                else:
                    if self.sleep_at:
                        self.sleep_at = 0.0
                        with self.lock:
                            self._cmd('<Standby><Activate command="True"/></Standby>')
                        self.log("  -> DX80: viloläge (bilden har varit svart i %g min)" % DARK_MIN)
                    self.health = {"ok": True, "standby": "vila (släckt)", "pc": False, "at": time.time()}
                self.fails = 0
            except Exception as e:
                self._fail(e)
                self.health = {"ok": False, "err": str(e)[:120], "at": time.time()}
            time.sleep(30)


def _setup():
    import getpass
    if load_login() and "--new" not in sys.argv:
        print("DX80: inloggningen finns redan (kör  python3 dx80.py --setup --new  för att byta).")
        return
    print("DX80-skärmen: hubben behöver logga in på skärmen för att hålla den vaken. Lämna tomt för att hoppa över.")
    host = input("  DX80:ns IP-adress (t.ex. 192.168.1.139): ").strip()
    if not host:
        print("  Hoppar över DX80.")
        return
    user = input("  Användarnamn på DX80:n (oftast admin): ").strip() or "admin"
    pw = getpass.getpass("  Lösenord (syns inte när du skriver): ")
    fd = os.open(LOGIN + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"host": host, "user": user, "password": pw}, f)
    os.replace(LOGIN + ".tmp", LOGIN)
    os.chmod(LOGIN, 0o600)
    d = DX80(print)
    try:
        print("  Sparat. DX80:n svarar: viloläge = %s" % d.standby_state())
        d._cmd('<Standby><Deactivate command="True"/></Standby>')
        print("  Väckte skärmen.")
    except Exception as e:
        print("  Fick inte kontakt med DX80:n: %s" % e)
        print("  Kolla IP-adressen och lösenordet; kör sedan  python3 dx80.py --setup --new  igen (eller uppdatera-pi.bat).")


if __name__ == "__main__":
    if "--setup" in sys.argv:
        _setup()
    elif "--wake" in sys.argv and load_login():
        DX80(print)._wake("för hand")
