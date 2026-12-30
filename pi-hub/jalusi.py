"""
Jalusins sensor: Shelly BLU Door/Window. Sensorn ropar ut sitt läge i BTHome-format
över Bluetooth; Pi:n lyssnar bara, ingen parning och ingen gateway behövs.

Sensorn skickar normalt fältet "window" (sant = öppet). Vissa versioner använder
"opening" eller "door"; det första av dem som finns i meddelandet används.
"""
import asyncio
import json
import os
import threading
import time

DOOR_KEYS = ("window", "opening", "door")
STATE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "jalusi_state.json")
MAC_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "jalusi_mac.json")   # inlärd sensor


class Jalusi:
    def __init__(self, cfg, log, on_change):
        self.cfg = cfg or {}
        self.log = log
        self.on_change = on_change            # on_change(True) = öppnad, False = stängd
        self.mac = (self.cfg.get("mac") or "").strip().upper() or self._load_mac()
        self.seen = {}                        # inlärning: adress -> första avlästa läge
        self.debounce_s = float(self.cfg.get("debounce_s", 3))
        self.state = None
        self.changed_at = 0.0
        self.battery = None
        self.last_adv = 0.0
        self.pending = None
        self._pending_timer = None

    @property
    def enabled(self):
        return bool(self.mac)

    def start(self):
        if not self.enabled:
            self.log("Jalusisensorn är inte inkopplad än: lyssnar efter den. Öppna och stäng jalusin så kopplas den in.")
        threading.Thread(target=self._thread, name="jalusi", daemon=True).start()

    def _thread(self):
        while True:
            try:
                asyncio.run(self._scan())
                time.sleep(1)                       # vakthunden avslutade: starta om direkt
                continue
            except Exception as e:
                self.log("(varning: Bluetooth-lyssningen avbröts: %s. Försöker igen om 15 s.)" % e)
            time.sleep(15)

    async def _scan(self):
        from bleak import BleakScanner
        import bthome

        def handle(device, adv):
            self.last_adv = time.monotonic()          # Bluetooth lever (vilken enhet som helst räknas)
            if self.mac and device.address.upper() != self.mac:
                return
            data = (adv.service_data or {}).get(bthome.BTHOME_UUID)
            vals = bthome.parse(data) if data else None
            if not vals:
                return
            if not self.mac:
                self._learn(device.address.upper(), vals, getattr(adv, "rssi", None))
                return
            if vals.get("encrypted"):
                if not getattr(self, "_enc_warned", False):
                    self._enc_warned = True
                    self.log("(varning: sensorn sänder krypterat. Slå av kryptering för den i Shelly-appen.)")
                return
            if "battery" in vals:
                self.battery = vals["battery"]
            for name in DOOR_KEYS:
                if name in vals:
                    self.feed(bool(vals[name]))
                    break

        scanner = BleakScanner(detection_callback=handle)
        await scanner.start()
        if self.mac and not getattr(self, "_listen_logged", False):
            self._listen_logged = True
            self.log("Lyssnar efter jalusisensorn %s." % self.mac)
        # Vakthund: Bluetooth-lyssningen kan tystna utan fel (då händer inget när jalusin öppnas).
        # Hörs ingen Bluetooth-enhet alls på 90 s startas lyssningen om, och den startas ändå om var 20:e minut.
        t0 = self.last_adv = time.monotonic()
        try:
            while True:
                await asyncio.sleep(15)
                now = time.monotonic()
                if now - self.last_adv > 90:
                    self.log("(varning: Bluetooth har varit tyst i 90 s – startar om lyssningen efter jalusisensorn)")
                    break
                if now - t0 > 1200:
                    break
        finally:
            await scanner.stop()

    def _learn(self, addr, vals, rssi):
        """Ingen sensor inställd: den dörr-/fönstersensor som byter läge (jalusin öppnas eller
        stängs) blir jalusisensorn. En granne som bara står still väljs alltså inte."""
        key = next((k for k in DOOR_KEYS if k in vals), None)
        if key is None:
            return
        if vals.get("encrypted"):
            return
        v = bool(vals[key])
        if addr not in self.seen:
            self.seen[addr] = v
            self.log("  Jalusi: hittade en sensor %s (%s, signal %s dBm). Öppna eller stäng jalusin så kopplas den in."
                     % (addr, "öppen" if v else "stängd", rssi if rssi is not None else "?"))
            return
        if v != self.seen[addr]:
            self.mac = addr
            try:
                with open(MAC_FILE, "w", encoding="utf-8") as f:
                    json.dump({"mac": addr}, f)
            except Exception:
                pass
            self.log("Jalusisensorn %s är inkopplad (den bytte läge). Jalusin är %s." % (addr, "öppen" if v else "stängd"))
            self.state = v
            self._save()

    @staticmethod
    def _load_mac():
        try:
            with open(MAC_FILE, encoding="utf-8") as f:
                return (json.load(f).get("mac") or "").strip().upper()
        except Exception:
            return ""

    def feed(self, is_open):
        """Ett avläst läge. Sensorn sänder bara när något händer, så senast kända läge sparas
        på disk: då räknas även den första sändningen efter en omstart som en ändring om
        jalusin faktiskt har bytt läge."""
        now = time.monotonic()
        if self.state is None:
            self.state = self._load()
            if self.state is None:
                self.state = is_open
                self._save()
                self.log("Jalusin är %s." % ("öppen" if is_open else "stängd"))
                return
        if is_open == self.state:
            self.pending = None
            return
        if now - self.changed_at < self.debounce_s:
            # för tätt efter förra ändringen: tas om när spärrtiden gått (annars kunde jalusin bli
            # "fast" i fel läge, t.ex. öppna-stäng-öppna snabbt gav ingenting alls)
            self.pending = is_open
            if not getattr(self, "_pending_timer", None):
                def later():
                    self._pending_timer = None
                    p = getattr(self, "pending", None)
                    if p is not None:
                        self.pending = None
                        self.feed(p)
                self._pending_timer = threading.Timer(self.debounce_s - (now - self.changed_at) + 0.2, later)
                self._pending_timer.daemon = True
                self._pending_timer.start()
            return
        self.pending = None
        self.state = is_open
        self.changed_at = now
        self._save()
        self.log("Jalusin %s." % ("öppnades" if is_open else "stängdes"))
        try:
            self.on_change(is_open)
        except Exception as e:
            self.log("(varning: jalusihändelsen misslyckades: %s)" % e)

    def _load(self):
        try:
            with open(STATE_FILE, encoding="utf-8") as f:
                return bool(json.load(f)["open"])
        except Exception:
            return None

    def _save(self):
        try:
            with open(STATE_FILE, "w", encoding="utf-8") as f:
                json.dump({"open": self.state}, f)
        except Exception:
            pass
