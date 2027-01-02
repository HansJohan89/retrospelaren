#!/usr/bin/env python3
"""
Retrospelaren - lokal server.

Kör:  python3 server.py          (lyssnar på http://127.0.0.1:8888)
      python3 server.py --port 9000 --host 0.0.0.0

Vägar:
  /                 index.html
  /callback         index.html (Spotify skickar tillbaka hit efter inloggning)
  /api/stream?url=  proxar en radioström med CORS-huvud, så att webbsidan
                    kan analysera ljudet (visualiseringen blir äkta)
  /api/icy?url=     läser låttiteln (ICY StreamTitle) ur en radioström
  /api/radio?...    söker stationer via radio-browser.info
  /api/img?url=     proxar en bild (omslag/stationslogga) med CORS
  /api/cover?term=  omslag, album och år för en radiolåt (iTunes sök-API)
  /api/rss?url=     rubriker, ingress och bild ur ett RSS/Atom-flöde (nyhetssidan)
  /api/ogimage?url= delningsbilden (og:image) för en artikel som saknar bild i flödet
  /api/stops?q=     sök hållplats (ResRobot v2.1, nyckel i RESROBOT_API_KEY eller resrobot.key)
  /api/departures?id=  kommande avgångar från en hållplats (3 h, vid gles trafik upp till 12 h)
  /api/trip?from=&to=  resor mellan två hållplatser: avgång, ankomst, linjer, byten (ResRobot)
  /api/steps        dagens steg från SoumayApp (samma som e-ink-tavlan)
  /api/album?url=   bildadresser ur ett publikt delat Google Foto-album (samma metod som e-ink-tavlan)
  /api/football?src=espn|highlightly&mins=60
                    AIK i Allsvenskan: tabell, föregående och nästa match (ESPN utan nyckel, eller Highlightly)
  /api/state        GET/POST: sparade inställningar, favoriter och senaste station
                    (fil i DATA_DIR, t.ex. en Railway-volym, så de överlever omstarter)
  /api/send?c=      skicka kommando till sidan: open, close, next, prev,
                    playpause, wake, viz:1-5, palette:svartvit|sepia|fosfor|farg
                    (wake = närvarostyrd uppvakning, tänkt för kameratriggern)
                    tradfri-refresh = ignoreras av sidan, pollas istället av
                    monitor.py (se den filen) som en begäran om att hämta en
                    färsk grupp-/scenlista från Trådfri-gatewayen direkt
  /api/sonos-now    GET: vad Sonos (Vardagsrum) spelar just nu, för sidans
                    nu-spelar-panel. POST: monitor.py rapporterar in det
                    (Sonos syns aldrig i Spotifys eget API, se monitor.py)
  /api/tradfri-list GET: lista över Trådfri-grupper/scener, för inställnings-
                    panelens förslag. POST: monitor.py rapporterar in den
                    (gatewayen är bara nåbar lokalt, se monitor.py)
  /deck             deck.html - konfiguratorn och emulatorn för Stream Controllern
  /nest             nest.html - visningsskärmen som hubben castar till Google Nest Hub
  /api/claim?id=&who=  den första sidan som frågar får köra kommandot (Spotify-kommandon ska
                    bara utföras en gång även om flera flikar är öppna)
  /api/deck         GET/POST: Stream Controllerns konfiguration (profiler, sidor,
                    knappar, rattar) med versionsnummer. POST kan också bära
                    "faces": färdigritade knappbilder som den fysiska enheten visar
  /api/deck/faces   GET: knappbilderna (?h=a,b för ett urval)
  /api/deck/live    GET/POST: delat körläge mellan emulatorn och den fysiska enheten
                    (aktuell sida/mapp, lägen, tryckhändelser, hubbens status)

Bara Pythons standardbibliotek. Inget att installera.
"""
import argparse
import base64
import hashlib
import hmac
import json
import re
import os
import secrets
import socket
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import hacast                      # Nest Hub med touch: en låtsas-Home Assistant för Cast-mottagaren
import appapi                      # appen: Spotify, radio, skärmbild, rum, ringsignal

ROOT = os.path.dirname(os.path.abspath(__file__))
UA = "Retrospelaren/1.0"
# en del tidningar (DN) svarar bara vanliga webbläsare
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
RADIO_MIRRORS = [
    "https://de1.api.radio-browser.info",
    "https://fi1.api.radio-browser.info",
    "https://nl1.api.radio-browser.info",
    "https://at1.api.radio-browser.info",
]
SSL_CTX = ssl.create_default_context()
CMD_LOCK = __import__("threading").Lock()
CMD_COND = __import__("threading").Condition(CMD_LOCK)   # väcker den som väntar på nästa kommando
# Kommandonumren börjar på klockslaget i tiondels sekunder, så att de fortsätter uppåt även efter
# en omstart av servern. Annars väntar öppna sidor och hubben på nummer som redan passerat, och
# missar allt tills de laddas om.
CMD_STATE = {"id": int(time.time() * 10), "list": []}
# Vad Sonos (Vardagsrum) spelar just nu - rapporteras in av monitor.py (som
# styr Sonos lokalt, se den filens kommentarer för varför: Sonos syns aldrig
# i Spotifys eget webb-API), och läses av sidan som ett eget, separat spår
# vid sidan av den vanliga Spotify-statusen.
SONOS_LOCK = __import__("threading").Lock()
SONOS_NOW = {"room": "", "title": "", "artist": "", "album": "", "art": "", "queue": [], "playing": False, "at": 0}
SONOS_MAX_AGE_S = 90  # om inget rapporterats in på så här länge räknas det som stoppat

# Lista över Trådfri-grupper och deras scener (moods) - rapporteras in av
# monitor.py (som har kontakt med gatewayen på det lokala nätverket) så
# inställningspanelen kan visa förslag. Själva valet (vilken grupp/scen som
# ska triggas vid väckning) sparas som vanligt via /api/state.
TRADFRI_LOCK = __import__("threading").Lock()
TRADFRI_LIST = {"groups": [], "at": 0}
OG_CACHE = {}
CLIP_STATE = {}       # klippljudet: hubben säger när Sonos har börjat spela (sidan startar då bilden)
# Lösenord för deck-redigeraren och inställningarna (Railway-variabeln ADMIN_PASSWORD). Utan den är
# allt öppet som förut. Den som loggat in får en kaka som gäller ett år; byts lösenordet blir alla
# gamla kakor ogiltiga. /api/send (knappar, jalusi, macropad) och hubbens anrop påverkas inte.
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
LOGIN_FAILS = []


def admin_token():
    return hmac.new(ADMIN_PASSWORD.encode("utf-8"), b"retrospelaren-admin-v1", hashlib.sha256).hexdigest()


LOGIN_PAGE = '''<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Logga in</title><style>
:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0f14;color:#e8e6e0;font:16px system-ui,sans-serif}
form{background:#171a22;border:1px solid #2a2f3b;border-radius:14px;padding:26px 24px;width:min(320px,86vw);display:flex;flex-direction:column;gap:12px}
h1{margin:0 0 4px;font-size:20px;letter-spacing:.08em}p{margin:0;color:#9aa0ad;font-size:13px}
input{font:inherit;padding:10px 12px;border-radius:9px;border:1px solid #2a2f3b;background:#0d0f14;color:inherit}
button{font:inherit;font-weight:600;padding:10px;border-radius:9px;border:0;background:#7c5cff;color:#fff;cursor:pointer}
.err{color:#ff8080;min-height:1em}</style></head><body>
<form id="f"><h1>BLAUPUNKT</h1><p>Lösenordet för knapparna och inställningarna.</p>
<input id="pw" type="password" autocomplete="current-password" placeholder="Lösenord" autofocus>
<button>Logga in</button><div class="err" id="err"></div></form>
<script>document.getElementById("f").onsubmit=async e=>{e.preventDefault();const r=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:document.getElementById("pw").value})});
if(r.ok)location.reload();else document.getElementById("err").textContent=r.status===429?"För många försök, vänta en minut":"Fel lösenord";};</script></body></html>'''
RR_COUNT = []          # tidpunkter för anrop till ResRobot (för /api/ping-statistik)
DEP_CACHE = {}
ALBUM_CACHE = {}
FOOTBALL_CACHE = {}
HOCKEY_CACHE = {"data": None, "at": 0, "fail": 0, "err": ""}
STEPS_CACHE = {"data": None, "at": 0}
# Var inställningarna sparas. På Railway: volymens monteringspunkt (RAILWAY_VOLUME_MOUNT_PATH).
DATA_DIR = (os.environ.get("DATA_DIR") or os.environ.get("RAILWAY_VOLUME_MOUNT_PATH") or os.path.join(ROOT, "data")).strip()
STATE_FILE = os.path.join(DATA_DIR, "state.json")
STATE_KEYS = ("settings", "favs", "lastStation")
STATE_LOCK = __import__("threading").Lock()
# ---- Stream Controller (deck) ----
# Konfigurationen (deck.json) och de färdigritade knappbilderna (deck-faces.json) sparas
# var för sig i DATA_DIR, skilt från state.json: de är stora och ska inte följa med varje
# gång sidan sparar en vanlig inställning. Körläget (vilken sida/mapp som visas, vilka
# tvålägesknappar som står i läge 2) delas mellan emulatorn i webbläsaren och hubben på
# Pi:n via DECK_LIVE; det sparas i deck-live.json så att det överlever en omstart.
DECK_FILE = os.path.join(DATA_DIR, "deck.json")
DECK_FACES_FILE = os.path.join(DATA_DIR, "deck-faces.json")
DECK_LIVE_FILE = os.path.join(DATA_DIR, "deck-live.json")
DECK_LOCK = __import__("threading").RLock()
DECK_COND = __import__("threading").Condition(DECK_LOCK)
DECK_CACHE = {"loaded": False, "rev": 0, "deck": None, "faces": {}}
DECK_LIVE = {"seq": int(time.time() * 10), "loaded": False, "nav": None, "navRev": 0, "st": {}, "stRev": 0, "vals": {}, "valsRev": 0,
             "ev": [], "evId": int(time.time() * 10), "hub": {"at": 0}}   # evId: se CMD_STATE
DECK_HUB_MAX_AGE_S = 8     # hubben räknas som frånkopplad om den inte hörts av på så här länge
DECK_EV_KEEP = 80
DECK_MAX_BYTES = 16 * 1024 * 1024


def _read_json(fp, default):
    try:
        with open(fp, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else default
    except (OSError, ValueError):
        return default


def _write_json(fp, obj):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = fp + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, fp)


CLAIMS = {}


def claim_cmd(cmd_id, who):
    """Den första öppna sidan som gör anspråk på ett kommando får köra det. Används för
    kommandon som bara får utföras en gång även om flera flikar har sidan öppen (Spotify)."""
    with CMD_LOCK:
        owner = CLAIMS.setdefault(cmd_id, who)
        if len(CLAIMS) > 300:
            for k in sorted(CLAIMS)[:150]:
                del CLAIMS[k]
        return {"ok": owner == who}


def _deck_load():
    with DECK_LOCK:
        if not DECK_CACHE["loaded"]:
            d = _read_json(DECK_FILE, {})
            DECK_CACHE["rev"] = int(d.get("rev") or 0)
            DECK_CACHE["deck"] = d.get("deck") if isinstance(d.get("deck"), dict) else None
            f = _read_json(DECK_FACES_FILE, {})
            DECK_CACHE["faces"] = f.get("faces") if isinstance(f.get("faces"), dict) else {}
            DECK_CACHE["loaded"] = True
        if not DECK_LIVE["loaded"]:
            l = _read_json(DECK_LIVE_FILE, {})
            DECK_LIVE["nav"] = l.get("nav") if isinstance(l.get("nav"), dict) else None
            DECK_LIVE["st"] = l.get("st") if isinstance(l.get("st"), dict) else {}
            DECK_LIVE["vals"] = l.get("vals") if isinstance(l.get("vals"), dict) else {}
            DECK_LIVE["loaded"] = True


def get_deck():
    _deck_load()
    with DECK_LOCK:
        return {"rev": DECK_CACHE["rev"], "deck": DECK_CACHE["deck"]}


def _face_ok(v):
    """En knappbild är en data-URL, eller för animerade knappar {"frames": [data-URL ...], "d": [ms ...]}."""
    def img(x):
        return isinstance(x, str) and x.startswith("data:image/") and len(x) < 400000
    if isinstance(v, dict):
        fr, d = v.get("frames"), v.get("d")
        return (isinstance(fr, list) and isinstance(d, list) and 0 < len(fr) <= 120 and len(d) == len(fr)
                and all(img(x) for x in fr) and all(isinstance(x, (int, float)) and 0 < x < 60000 for x in d))
    return img(v)


def save_deck(data):
    """Sparar hela konfigurationen. "faces" (valfritt) ersätter knappbilderna - de är
    nycklade på innehållets kontrollsumma, så samma bild lagras bara en gång."""
    deck = data.get("deck")
    if not isinstance(deck, dict):
        return {"ok": False, "error": "deck saknas"}
    _deck_load()
    with DECK_LOCK:
        DECK_CACHE["rev"] += 1
        DECK_CACHE["deck"] = deck
        DECK_LIVE["seq"] += 1
        DECK_COND.notify_all()
        try:
            _write_json(DECK_FILE, {"rev": DECK_CACHE["rev"], "deck": deck})
            faces = data.get("faces")
            if isinstance(faces, dict):
                faces = {str(k): v for k, v in faces.items() if _face_ok(v)}
                DECK_CACHE["faces"] = faces
                _write_json(DECK_FACES_FILE, {"rev": DECK_CACHE["rev"], "faces": faces})
        except OSError as e:
            return {"ok": False, "error": str(e)}
        return {"ok": True, "rev": DECK_CACHE["rev"]}


def patch_deck(data):
    """Appen ändrar bara vissa delar (larm, tider, scenernas "tryck igen", lampregler) utan att
    röra resten eller knappbilderna."""
    _deck_load()
    with DECK_LOCK:
        deck = dict(DECK_CACHE["deck"] or {})
        for k in ("alarms", "schedules", "lampRules", "appPrefs", "lightGroups", "gamepad", "ambience", "organ"):
            if isinstance(data.get(k), list) or (k in ("appPrefs", "gamepad", "ambience", "organ") and isinstance(data.get(k), dict)):
                deck[k] = data[k]
        DECK_CACHE["rev"] += 1
        DECK_CACHE["deck"] = deck
        DECK_LIVE["seq"] += 1
        DECK_COND.notify_all()
        try:
            _write_json(DECK_FILE, {"rev": DECK_CACHE["rev"], "deck": deck})
        except OSError as e:
            return {"ok": False, "error": str(e)}
        return {"ok": True, "rev": DECK_CACHE["rev"]}


# Skivomslag som hubben hämtat från en Sonos-högtalare (som bara går att nå hemma) och lagt upp
# här, så att sidan kan visa dem. Bara i minnet, de senaste 30.
SONOS_ART = {}
SCRCOL = {"seq": 0, "r": None, "at": 0.0, "want": 0.0}   # skärmens färger från Blaupunkt/Nest Hub-spelaren
SCRCOL_COND = threading.Condition()
ORGAN = {"seq": 0, "r": None, "at": 0.0, "want": 0.0}    # ljusorgeln på Blaupunkt (för ljuslisten)
ORGAN_COND = threading.Condition()
# Direktuppdatering: appar och Nest Hub väntar på /api/live och hämtar läget så fort lampor, musik,
# scener eller skärmen ändras (i stället för att fråga varannan sekund)
AMBGRID = {"g": None, "at": 0.0, "want": 0.0}    # datorns bild (via hubben) till Ambience-förhandsvisningen
LIVE = {"seq": 0}
LIVE_COND = threading.Condition()


def live_bump():
    with LIVE_COND:
        LIVE["seq"] += 1
        LIVE_COND.notify_all()
NEST_BEAT = {"at": 0.0}
INPUT_LEARN = {}                          # senaste knappen som hubben hittade i appens "Lyssna efter en knapp"
SCREEN_LAYOUT = {}                        # var delarna sitter på Blaupunkt-skärmen just nu (appens tryck-och-ändra)
SCREEN_BEAT = {"at": time.time()}         # när Blaupunkt-sidan på Pi:n senast hörde av sig (hubben startar om Chromium annars)           # när appen på Nest Hub senast hörde av sig (hubben kollar att den syns)
# ---------- torrentlänkar från telefonen till datorn ----------
# Telefonappen (kopplad med en egen nyckel) lämnar magnetlänkar och .torrent-filer här;
# datorns lilla program (med sin nyckel) hämtar dem och lämnar över till qBittorrent.
TORRENT_DIR = os.path.join(DATA_DIR, "torrents")
TORRENT_LOCK = threading.Lock()

def _keys():
    return _read_json(os.path.join(DATA_DIR, "devicekeys.json"), {})

def _key_ok(kind, k):
    if not k:
        return False
    for v in (_keys().get(kind) or []):
        if hmac.compare_digest(str(v), str(k)):
            return True
    return False

def _key_new(kind):
    import secrets as _sec
    d = _keys()
    k = _sec.token_urlsafe(24)
    d[kind] = ((d.get(kind) or []) + [k])[-5:]
    _write_json(os.path.join(DATA_DIR, "devicekeys.json"), d)
    return k

# mapparna på NAS:en som telefonen kan välja mellan (qBittorrent sparar där)
TORRENT_FOLDERS = [{"name": "Film", "path": "\\\\hddn\\Public\\Film"},
                   {"name": "Serier", "path": "\\\\hddn\\Public\\Serier"}]

def torrent_folders():
    f = _read_json(os.path.join(DATA_DIR, "torrent-folders.json"), {}).get("folders")
    return f if isinstance(f, list) and f else TORRENT_FOLDERS

def torrent_queue():
    return list(_read_json(os.path.join(TORRENT_DIR, "queue.json"), {}).get("items") or [])

def torrent_save(q):
    os.makedirs(TORRENT_DIR, exist_ok=True)
    _write_json(os.path.join(TORRENT_DIR, "queue.json"), {"items": q[-200:]})

def torrent_add(d, by):
    """Lägg en magnetlänk eller .torrent-fil i kön till datorn. Ger (posten, fel)."""
    import secrets as _sec
    it = {"id": _sec.token_hex(6), "at": time.time(), "state": "new", "name": str(d.get("name") or "")[:200], "by": by}
    for fo in torrent_folders():
        if fo.get("name") == d.get("folder"):
            it["folder"] = fo["name"]; it["save_path"] = fo.get("path") or ""
    mag = str(d.get("magnet") or d.get("url") or "")
    if mag.startswith("magnet:?") or mag.startswith("http://") or mag.startswith("https://"):
        it["magnet"] = mag[:8000]           # magnetlänk eller adress till en .torrent-fil (från sökningen)
        it["engine"] = re.sub(r"[^A-Za-z0-9_]", "", str(d.get("engine") or ""))[:40]   # sökmotorn som hittade den (dess sida måste läsas av qBittorrent)
    elif d.get("torrent"):
        try:
            raw = base64.b64decode(d["torrent"])
        except Exception:
            return None, "fel format"
        if not raw.startswith(b"d"):
            return None, "inte en torrentfil"
        os.makedirs(TORRENT_DIR, exist_ok=True)
        it["file"] = it["id"] + ".torrent"
        with open(os.path.join(TORRENT_DIR, it["file"]), "wb") as f:
            f.write(raw)
    else:
        return None, "ingen länk"
    with TORRENT_LOCK:
        qq = torrent_queue(); qq.append(it); torrent_save(qq)
    return it, None


# ---------- Plex-vänner: egna länkar så att andra kan skicka till datorn ----------
GUESTS_FILE = os.path.join(DATA_DIR, "guests.json")

def guests():
    return list(_read_json(GUESTS_FILE, {}).get("items") or [])

def guest_by_key(k):
    for g in guests():
        if k and hmac.compare_digest(str(g.get("key")), str(k)):
            return g
    return None

# ---------- sökning via qBittorrents egen sökfunktion (tilläggen väljer Mikael själv i qBittorrent) ----------
SEARCHES = {}                     # id -> {"q", "by", "at", "state": new|running|done, "results", "err"}
SEARCH_LOCK = threading.Lock()

SEARCH_CATS = ("movies", "tv", "anime")   # bara rörligt; "all" betyder alla tre

def search_new(q, by, cat="all"):
    import secrets as _sec
    with SEARCH_LOCK:
        for k in [k for k, v in SEARCHES.items() if time.time() - v["at"] > 900]:
            SEARCHES.pop(k, None)
        recent = [v for v in SEARCHES.values() if v["by"] == by and time.time() - v["at"] < 3600]
        if by != "Mikael" and len(recent) >= 30:
            return None, "max 30 sökningar i timmen"
        sid = _sec.token_hex(5)
        SEARCHES[sid] = {"q": q[:120], "cat": cat if cat in SEARCH_CATS else "all", "by": by, "at": time.time(), "state": "new", "results": [], "err": ""}
    return sid, None

ITEM_KEYS = ("id", "name", "state", "at", "done_at", "err", "folder", "by", "progress", "eta", "speed", "dl_state", "size")

def torrent_status(by=None):
    """Datorns läge, qBittorrent och nedladdningarna (med hur långt de kommit)."""
    seen = _read_json(os.path.join(DATA_DIR, "pc-seen.json"), {})
    on = time.time() - seen.get("at", 0) < 90
    items = [it for it in torrent_queue() if by is None or it.get("by") == by][-12:][::-1]
    return {"pc_online": on, "pc_seen": seen.get("at", 0), "qb": (seen.get("qb") or "") if on else "", "slow": bool(seen.get("slow")) and on,
            "folders": [x.get("name") for x in torrent_folders()],
            "items": [{k: it.get(k) for k in ITEM_KEYS} for it in items]}

def pc_cmd(cmd):
    fp = os.path.join(DATA_DIR, "pc-cmds.json")
    c = (_read_json(fp, {}).get("items") or [])[-5:] + [{"cmd": cmd, "at": time.time()}]
    _write_json(fp, {"items": c})

def pc_online():
    return time.time() - _read_json(os.path.join(DATA_DIR, "pc-seen.json"), {}).get("at", 0) < 90


_STATIC_CACHE = {}                # filer som skickas med gzip/ETag: (nyckel, rå, gzip, etag)
HUB_LOG = []                      # senaste raderna från hubbens och skärmens logg (se /api/hublog)


def _hacast_log(msg):
    HUB_LOG.append("nest: %s %s" % (time.strftime("%H:%M:%S"), msg))
    del HUB_LOG[:-400]


hacast.LOG = _hacast_log


def _hacast_secret():
    """Hemligheten för Nest Hubs nycklar sparas på volymen så att de gäller efter en omstart."""
    fp = os.path.join(DATA_DIR, "hacast.key")
    try:
        with open(fp, "rb") as f:
            k = f.read().strip()
        if len(k) >= 16:
            return k
    except OSError:
        pass
    k = secrets.token_hex(24).encode()
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(fp, "wb") as f:
            f.write(k)
    except OSError:
        pass
    return k


hacast.SECRET = _hacast_secret()
PLEX_LIST = {}                    # filmtips från Plex, skickade av hubben (bara i minnet)

# ---- Plex direkt från servern ----
# Med fjärråtkomst påslagen i Plex når servern filmerna själv. Token läggs som miljövariabeln
# PLEX_TOKEN på Railway (aldrig i sidans inställningar, som alla med adressen kan läsa).
# PLEX_URL kan anges om adressen ska vara fast; annars frågas plex.tv efter serverns adress.
PLEX_TOKEN = os.environ.get("PLEX_TOKEN", "").strip()
PLEX_STATE = {"base": os.environ.get("PLEX_URL", "").strip().rstrip("/"), "base_at": 0, "list": None, "list_at": 0, "err": ""}
PLEX_LOCK = __import__("threading").Lock()
PLEX_HDRS = {"Accept": "application/json", "X-Plex-Product": "Blaupunkt", "X-Plex-Client-Identifier": "blaupunkt-retrospelaren"}


def _plex_open(url, timeout=12, accept=None):
    sep = "&" if "?" in url else "?"
    h = dict(PLEX_HDRS)
    if accept:
        h["Accept"] = accept
    req = urllib.request.Request(url + sep + "X-Plex-Token=" + urllib.parse.quote(PLEX_TOKEN), headers=h)
    return urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX)


def plex_base():
    """Adressen till Plex-servern, utifrån sett. Hämtas från plex.tv och provas; sparas en timme."""
    if os.environ.get("PLEX_URL"):
        return PLEX_STATE["base"]
    if PLEX_STATE["base"] and time.time() - PLEX_STATE["base_at"] < 3600:
        return PLEX_STATE["base"]
    with _plex_open("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1") as r:
        res = json.loads(r.read().decode("utf-8"))
    conns = []
    for dev in res:
        if "server" not in (dev.get("provides") or ""):
            continue
        for c in dev.get("connections") or []:
            # utifrån: direkta adresser först, Plex egen relä sist
            conns.append((1 if c.get("relay") else 0, 1 if c.get("local") else 0, c.get("uri")))
    for _, local, uri in sorted(conns):
        if local or not uri:
            continue
        try:
            with _plex_open(uri.rstrip("/") + "/identity", timeout=5):
                PLEX_STATE.update(base=uri.rstrip("/"), base_at=time.time())
                return PLEX_STATE["base"]
        except Exception:
            continue
    raise RuntimeError("hittar ingen Plex-server som går att nå utifrån (är fjärråtkomst påslagen?)")


def plex_list():
    """Alla osedda filmer (högst 300), senast tillagda först. Sparas en halvtimme."""
    import random
    with PLEX_LOCK:
        if PLEX_STATE["list"] is not None and time.time() - PLEX_STATE["list_at"] < 1800:
            return PLEX_STATE["list"]
        base = plex_base()
        movies = []
        with _plex_open(base + "/library/sections") as r:
            secs = (json.loads(r.read().decode("utf-8")).get("MediaContainer") or {}).get("Directory") or []
        for sec in secs:
            if sec.get("type") != "movie":
                continue
            with _plex_open(base + "/library/sections/%s/all?type=1&unwatched=1&sort=addedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=300" % sec.get("key"), timeout=20) as r:
                for m in (json.loads(r.read().decode("utf-8")).get("MediaContainer") or {}).get("Metadata") or []:
                    if not m.get("viewCount") and not m.get("viewOffset"):
                        movies.append(m)
        movies.sort(key=lambda m: m.get("addedAt") or 0, reverse=True)
        # Hela listan skickas (nyast först); sidan själv håller reda på vad som redan visats.
        pick = movies[:300]
        for m in pick:
            v = _imdb_of(m)
            if v is None:
                v = PLEX_IMDB.get(str(m.get("ratingKey") or ""))
            m["_imdb"] = round(v, 1) if v is not None else None
        img = lambda p, w, h: ("/api/plex-img?w=%d&h=%d&p=%s" % (w, h, urllib.parse.quote(p, safe=""))) if p else ""
        items = [{"title": m.get("title") or "", "year": m.get("year"), "summary": m.get("summary") or "",
                  "minutes": round((m.get("duration") or 0) / 60000), "rating": m.get("audienceRating") or m.get("rating"),
                  "imdb": m.get("_imdb"), "key": str(m.get("ratingKey") or ""),
                  "genres": [g.get("tag") for g in (m.get("Genre") or [])][:3],
                  "director": ", ".join(d.get("tag") for d in (m.get("Director") or [])[:1]),
                  "added": m.get("addedAt"), "poster": img(m.get("thumb"), 400, 600), "art": img(m.get("art"), 960, 540)} for m in pick]
        PLEX_STATE.update(list={"items": items, "total": len(movies), "at": time.time(), "src": "server"}, list_at=time.time(), err="")
        # IMDb-betyg som inte fanns i listan hämtas film för film i bakgrunden och fylls i efterhand
        missing = [(m, it) for m, it in zip(pick, items) if it["imdb"] is None and str(m.get("ratingKey") or "") not in PLEX_IMDB]
        if missing:
            def bg():
                _imdb_fill(base, [m for m, _ in missing])
                for m, it in missing:
                    it["imdb"] = m.get("_imdb")
            __import__("threading").Thread(target=bg, daemon=True).start()
        return PLEX_STATE["list"]
PLEX_IMDB = {}     # ratingKey -> IMDb-betyg (eller None), sparas så varje film bara frågas en gång


def _imdb_of(m):
    """IMDb-betyget ur Plex-metadata: Rating-listan, eller audienceRating/rating om bilden säger imdb."""
    for r in m.get("Rating") or []:
        if str(r.get("image", "")).startswith("imdb://") and r.get("value") is not None:
            return float(r["value"])
    for v, im in (("audienceRating", "audienceRatingImage"), ("rating", "ratingImage")):
        if m.get(v) is not None and str(m.get(im, "")).startswith("imdb://"):
            return float(m[v])
    return None


def _imdb_fill(base, movies):
    from concurrent.futures import ThreadPoolExecutor

    def one(m):
        k = str(m.get("ratingKey") or "")
        v = _imdb_of(m)
        if v is None and k:
            if k in PLEX_IMDB:
                v = PLEX_IMDB[k]
            else:
                try:
                    with _plex_open(base + "/library/metadata/" + k, timeout=10) as r:
                        md = ((json.loads(r.read().decode("utf-8")).get("MediaContainer") or {}).get("Metadata") or [{}])[0]
                    v = _imdb_of(md)
                    PLEX_IMDB[k] = v
                except Exception:
                    v = None
        m["_imdb"] = round(v, 1) if v is not None else None

    with ThreadPoolExecutor(8) as ex:
        list(ex.map(one, movies))


SONOS_ART_LOCK = __import__("threading").Lock()


def set_sonos_art(data):
    import base64
    import hashlib
    try:
        raw = base64.b64decode(str(data.get("data") or ""), validate=True)
    except Exception:
        return {"error": "ogiltig bild"}
    ctype = str(data.get("type") or "image/jpeg")
    if not raw or len(raw) > 1500000 or ctype not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
        return {"error": "ogiltig bild"}
    v = hashlib.sha1(raw).hexdigest()[:16]
    with SONOS_ART_LOCK:
        SONOS_ART[v] = (ctype, raw)
        while len(SONOS_ART) > 200:
            SONOS_ART.pop(next(iter(SONOS_ART)))
    return {"url": "/api/sonos-art?v=" + v}


def page_version():
    """Ändras när index.html ändras (ny version utlagd). Öppna sidor laddar då om sig själva."""
    import hashlib
    try:
        st = os.stat(os.path.join(ROOT, "index.html"))
        if PAGE_VER.get("key") != (st.st_mtime, st.st_size):
            with open(os.path.join(ROOT, "index.html"), "rb") as f:
                PAGE_VER.update(key=(st.st_mtime, st.st_size), v=hashlib.sha1(f.read()).hexdigest()[:12])
    except OSError:
        pass
    return PAGE_VER.get("v", "")


PAGE_VER = {}


# ---- Hemmet: planritningen (rum, möbler och var lamporna, högtalarna och Blaupunkt står) ----
# Ritas i /hem (redigeras där) och visas på Nest Hub. Egen fil, skild från deck.json.
HOME_FILE = os.path.join(DATA_DIR, "home.json")
HOME_BG_FILE = os.path.join(DATA_DIR, "home-bg.jpg")
HOME = {"home": None, "rev": 0}


def get_home():
    if HOME["home"] is None:
        d = _read_json(HOME_FILE, {})
        HOME["home"] = d.get("home") if isinstance(d.get("home"), dict) else {}
        HOME["rev"] = int(d.get("rev") or 0)
    return {"home": HOME["home"], "rev": HOME["rev"]}


# ---------- signeringsnyckeln för telefonappen ----------
# Appen byggs av GitHub Actions (repot är publikt). Nyckeln som signerar appen ligger bara här på
# servern (volymen) och lämnas bara ut till ett bygge från main i det här repot, som visar en
# OIDC-token från GitHub (RS256-signerad; kontrolleras här utan extra paket).
APK_KEY_FILE = os.path.join(DATA_DIR, "apk-key.json")
_JWKS = {"at": 0, "keys": {}}


def _b64u(s):
    import base64
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def gh_oidc_ok(tok, aud="retrospelaren-apk"):
    try:
        h64, p64, s64 = tok.split(".")
        head, claims, sig = json.loads(_b64u(h64)), json.loads(_b64u(p64)), _b64u(s64)
        if head.get("alg") != "RS256":
            return False
        kid = head.get("kid")
        if kid not in _JWKS["keys"] or time.time() - _JWKS["at"] > 3600:
            with urllib.request.urlopen("https://token.actions.githubusercontent.com/.well-known/jwks", timeout=10) as r:
                ks = json.loads(r.read())["keys"]
            _JWKS["keys"] = {k["kid"]: (int.from_bytes(_b64u(k["n"]), "big"), int.from_bytes(_b64u(k["e"]), "big")) for k in ks if k.get("kty") == "RSA"}
            _JWKS["at"] = time.time()
        n, e = _JWKS["keys"][kid]
        k = (n.bit_length() + 7) // 8
        m = pow(int.from_bytes(sig, "big"), e, n).to_bytes(k, "big")
        di = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256((h64 + "." + p64).encode()).digest()
        if not hmac.compare_digest(m, b"\x00\x01" + b"\xff" * (k - len(di) - 3) + b"\x00" + di):
            return False
        now = time.time()
        return (claims.get("iss") == "https://token.actions.githubusercontent.com" and claims.get("aud") == aud
                and claims.get("repository") == "HansJohan89/retrospelaren" and claims.get("ref") == "refs/heads/main"
                and claims.get("exp", 0) > now and claims.get("nbf", 0) <= now + 60)
    except Exception:
        return False


# ---------- widget för telefonen (Android-appen i mappen android/) ----------
def _room_polys(bp):
    """Rummen i ritningen som (namn, hörn i ordning). Rummens nycklar är hörn-id:n; ordningen tas från väggarna."""
    fp = bp.get("floorplan") or {}
    C = fp.get("corners") or {}
    walls = [(w.get("corner1"), w.get("corner2")) for w in fp.get("walls") or []]
    out = []
    for key, r in ((get_home()["home"] or {}).get("rooms") or {}).items():
        ids = [i for i in key.split(",") if i in C]
        if len(ids) < 3:
            continue
        S = set(ids)
        nb = {i: [] for i in ids}
        for a, b in walls:
            if a in S and b in S:
                nb[a].append(b); nb[b].append(a)
        order, prev, cur = [ids[0]], None, ids[0]
        while True:
            nx = [n for n in nb[cur] if n != prev and n not in order[1:]]
            if not nx or nx[0] == ids[0]:
                break
            prev, cur = cur, nx[0]
            order.append(cur)
        if len(order) != len(ids):          # väggarna gick inte att följa: sortera runt mitten
            import math
            cx = sum(C[i]["x"] for i in ids) / len(ids); cy = sum(C[i]["y"] for i in ids) / len(ids)
            order = sorted(ids, key=lambda i: math.atan2(C[i]["y"] - cy, C[i]["x"] - cx))
        out.append(((r or {}).get("name") or "", [(C[i]["x"], C[i]["y"]) for i in order]))
    return out


def _pip(x, y, poly):
    ins, j = False, len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]; xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-9) + xi:
            ins = not ins
        j = i
    return ins


def get_widget():
    """Kort läge för telefonens widget: rummen med sina lampor (som i Hemmet) och musiken."""
    h = get_home()["home"] or {}
    try:
        bp = json.loads(h["bp"]) if isinstance(h.get("bp"), str) else (h.get("bp") or {})
    except Exception:
        bp = {}
    st = get_tradfri_list() or {}
    states = st.get("states") or {}
    known = {str(l.get("id")) for l in st.get("lamps") or []}
    rooms, seen = [], set()
    polys = _room_polys(bp)
    for name, poly in polys:
        ids, spk = [], []
        for it in bp.get("items") or []:
            ex = it.get("extra") or {}
            if not _pip(it.get("xpos", 0), it.get("zpos", 0), poly):
                continue
            if ex.get("dev") == "lamp":
                for i in ex.get("refs") or []:
                    if i and str(i) in known and str(i) not in ids:
                        ids.append(str(i))
                if ex.get("spk"):
                    spk.append(ex["spk"])
            elif ex.get("dev") in ("speaker", "blaupunkt") and ex.get("ref"):
                spk.append(ex["ref"])
        if not ids and not spk:
            continue
        on = [i for i in ids if (states.get(i) or {}).get("on")]
        dims = [(states.get(i) or {}).get("dim") for i in on]
        dims = [d for d in dims if isinstance(d, (int, float))]
        seen.update(ids)
        rooms.append({"name": name, "ids": ids, "on": len(on), "total": len(ids), "spk": sorted(set(spk)),
                      "dim": round(sum(dims) / len(dims)) if dims else None})
    order = ["Hall", "Vardagsrum", "Kök", "Sovrum", "Badrum"]
    rooms.sort(key=lambda r: order.index(r["name"]) if r["name"] in order else 99)
    allon = sum(1 for i in seen if (states.get(i) or {}).get("on"))
    son = appapi.rooms_get() or {}
    spks = st.get("speakers") or sorted(son)
    music = []
    for name in spks:
        r = son.get(name) or {}
        music.append({"room": name, "playing": bool(r.get("playing")), "title": r.get("title") or "", "artist": r.get("artist") or "",
                      "art": r.get("art") or "", "vol": r.get("vol")})
    # scenerna (widgeten visar den man valt i appen Hemmet) och nästa buss
    scenes = []
    try:
        _deck_load()
        with DECK_LOCK:
            deck = DECK_CACHE["deck"] if isinstance(DECK_CACHE.get("deck"), dict) else {}
        for sc in deck.get("scenes") or []:
            if isinstance(sc, dict) and sc.get("id") and sc.get("name") and not sc.get("hidden"):
                scenes.append({"id": str(sc["id"]), "name": str(sc["name"])})
    except Exception:
        pass
    bus = None
    try:
        cfg = (load_state().get("settings") or {}).get("bus") or {}
        if cfg:
            r = buslive().state(cfg)
            n = r if r.get("active") else (r.get("next") or {})
            if n.get("eta"):
                bus = {"line": str(n.get("line") or ""), "dest": n.get("dest") or "", "eta": n["eta"],
                       "delay": n.get("delay"), "stop": ((r.get("stop") or {}).get("name") or ""), "live": bool(r.get("active"))}
    except Exception:
        pass
    return {"at": time.time(), "lamps": {"on": allon, "total": len(seen), "ids": sorted(seen)}, "rooms": rooms, "music": music,
            "scenes": scenes[:20], "bus": bus}


def save_home(data):
    h = data.get("home")
    if not isinstance(h, dict) or len(json.dumps(h)) > 400000:
        return {"ok": False, "error": "ogiltig data"}
    get_home()
    HOME["home"], HOME["rev"] = h, HOME["rev"] + 1
    try:
        _write_json(HOME_FILE, {"rev": HOME["rev"], "home": h})
    except OSError as e:
        return {"ok": False, "error": str(e)}
    live_bump()
    return {"ok": True, "rev": HOME["rev"]}


def get_ambience():
    _deck_load()
    with DECK_LOCK:
        deck = DECK_CACHE["deck"] if isinstance(DECK_CACHE.get("deck"), dict) else {}
        a = deck.get("ambience")
        return {"ambience": a if isinstance(a, dict) else {}}


def set_ambience(data):
    """Ambience-reglagen sparas direkt (utan att hela konfigurationen skickas om); hubben hämtar
    dem var tredje sekund medan lamporna följer skärmen."""
    a = data.get("ambience")
    if not isinstance(a, dict) or len(json.dumps(a)) > 20000:
        return {"ok": False, "error": "ogiltig data"}
    _deck_load()
    with DECK_LOCK:
        deck = dict(DECK_CACHE["deck"] or {})
        deck["ambience"] = a
        DECK_CACHE["deck"] = deck
        try:
            _write_json(DECK_FILE, {"rev": DECK_CACHE["rev"], "deck": deck})
        except OSError as e:
            return {"ok": False, "error": str(e)}
    return {"ok": True}


def get_scenes():
    """Egna scener och sensorernas atgarder ur deck-konfigurationen. Hamtas av hubben nar en
    scen ska koras, sa att den alltid kor den senast sparade versionen."""
    _deck_load()
    with DECK_LOCK:
        deck = DECK_CACHE["deck"] if isinstance(DECK_CACHE.get("deck"), dict) else {}
        return {"rev": DECK_CACHE["rev"], "scenes": deck.get("scenes") if isinstance(deck.get("scenes"), list) else [],
                "sensors": deck.get("sensors") if isinstance(deck.get("sensors"), dict) else {},
                "inputs": deck.get("inputs") if isinstance(deck.get("inputs"), dict) else {},
                "schedules": deck.get("schedules") if isinstance(deck.get("schedules"), list) else [],
                "lampRules": deck.get("lampRules") if isinstance(deck.get("lampRules"), list) else [],
                "alarms": deck.get("alarms") if isinstance(deck.get("alarms"), list) else [],
                "lightGroups": deck.get("lightGroups") if isinstance(deck.get("lightGroups"), list) else [],
                "gamepad": deck.get("gamepad") if isinstance(deck.get("gamepad"), dict) else {},
                "organ": deck.get("organ") if isinstance(deck.get("organ"), dict) else {},
                "place": _place()}


def _place():
    """Var huset ligger (för soluppgång och solnedgång): samma plats som vädret på sidan."""
    try:
        e = (load_state().get("settings") or {}).get("edge") or {}
        return {"lat": float(e.get("lat", 60.6065)), "lon": float(e.get("lon", 15.6355)), "name": e.get("place") or "Falun"}
    except Exception:
        return {"lat": 60.6065, "lon": 15.6355, "name": "Falun"}


def get_deck_faces(want):
    _deck_load()
    with DECK_LOCK:
        faces = DECK_CACHE["faces"]
        if want:
            faces = {h: faces[h] for h in want if h in faces}
        return {"rev": DECK_CACHE["rev"], "faces": faces}


def _deck_hub_public():
    hub = DECK_LIVE["hub"]
    age = time.time() - (hub.get("at") or 0)
    online = age < DECK_HUB_MAX_AGE_S
    return {"online": online, "device": bool(online and hub.get("device")), "age": round(age, 1) if hub.get("at") else None,
            "sys": hub.get("sys") or [], "rooms": hub.get("rooms") or [], "ver": hub.get("ver") or "",
            "name": hub.get("name") or ""}


def get_deck_live(since_ev, seq=-1, wait=0.0):
    """seq + wait: håll kvar anropet tills något har ändrats sedan löpnumret seq."""
    _deck_load()
    with DECK_LOCK:
        L = DECK_LIVE
        if wait > 0 and seq >= 0 and L["seq"] <= seq:
            DECK_COND.wait(timeout=min(wait, 25.0))
        return {"seq": L["seq"], "deckRev": DECK_CACHE["rev"], "nav": L["nav"], "navRev": L["navRev"], "st": L["st"], "stRev": L["stRev"],
                "vals": L["vals"], "valsRev": L["valsRev"], "ev": [e for e in L["ev"] if e["id"] > since_ev],
                "evLast": L["evId"], "hub": _deck_hub_public()}


def patch_deck_live(data):
    """Slår ihop en ändring av körläget. nav ersätts helt (den som trycker senast vinner),
    st och vals slås ihop nyckel för nyckel (None tar bort), ev läggs till i händelseloggen
    och hub är hubbens livstecken."""
    _deck_load()
    with DECK_LOCK:
        L = DECK_LIVE
        persist = False
        if isinstance(data.get("nav"), dict):
            L["nav"] = data["nav"]; L["navRev"] += 1; persist = True
        if isinstance(data.get("st"), dict):
            for k, v in data["st"].items():
                if v is None:
                    L["st"].pop(str(k), None)
                else:
                    L["st"][str(k)] = v
            L["stRev"] += 1; persist = True
        if data.get("stReset"):
            L["st"] = {}; L["stRev"] += 1; persist = True
        if isinstance(data.get("vals"), dict):
            for k, v in data["vals"].items():
                if v is None:
                    L["vals"].pop(str(k), None)
                else:
                    L["vals"][str(k)] = v
            L["valsRev"] += 1; persist = True
        if isinstance(data.get("ev"), list):
            for e in data["ev"][:40]:
                if isinstance(e, dict):
                    L["evId"] += 1
                    e = dict(e); e["id"] = L["evId"]; e["t"] = round(time.time(), 2)
                    L["ev"].append(e)
            L["ev"] = L["ev"][-DECK_EV_KEEP:]
        if isinstance(data.get("hub"), dict):
            hub = dict(data["hub"]); hub["at"] = time.time()
            L["hub"] = hub
        if any(k in data for k in ("nav", "st", "stReset", "vals", "ev")):
            L["seq"] += 1
            DECK_COND.notify_all()
        if persist:
            try:
                _write_json(DECK_LIVE_FILE, {"nav": L["nav"], "st": L["st"], "vals": L["vals"]})
            except OSError:
                pass
        return {"ok": True, "navRev": L["navRev"], "stRev": L["stRev"], "valsRev": L["valsRev"], "evLast": L["evId"],
                "deckRev": DECK_CACHE["rev"]}


SOUMAYAPP_URL = os.environ.get("SOUMAYAPP_BASE_URL", "https://soumayapp-production.up.railway.app").rstrip("/")


def load_state():
    try:
        with open(STATE_FILE, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state(patch):
    """Slår ihop de kända nycklarna i patch med det sparade och skriver filen atomärt.
    "settings" slås ihop FÄLT FÖR FÄLT (inte en full ersättning) - annars kan en
    klient med en äldre/ofullständig kopia av S (t.ex. en flik som inte laddats
    om sedan en ny inställning lades till) radera fält den inte känner till bara
    genom att spara något helt orelaterat. Hände med Trådfri-valen 2026-11-01:
    en annan flik sparade sin äldre S utan de fälten och suddade ut dem."""
    with STATE_LOCK:
        d = load_state()
        for k in STATE_KEYS:
            if k not in patch:
                continue
            if patch[k] is None:
                d.pop(k, None)
            elif k == "settings" and isinstance(patch[k], dict):
                before = json.dumps(d.get("settings") or {}, sort_keys=True)
                merged = dict(d.get("settings") or {})
                for sk, sv in patch[k].items():
                    if sv is None:
                        merged.pop(sk, None)
                    else:
                        merged[sk] = sv
                d["settings"] = merged
                if json.dumps(merged, sort_keys=True) != before:
                    d["settingsRev"] = int(d.get("settingsRev") or 0) + 1
            else:
                d[k] = patch[k]
        # Ändringar i inställningarna skickas som en djup patch: bara de fält som ändrats,
        # ner på lägsta nivå. Två skärmar som ändrar olika saker samtidigt skriver då inte
        # över varandra (det gjorde de när hela objekt skickades).
        sp = patch.get("settingsPatch")
        if isinstance(sp, dict) and sp:
            cur = d.get("settings") or {}
            before = json.dumps(cur, sort_keys=True)
            merged = _deep_merge(cur, sp)
            d["settings"] = merged
            if json.dumps(merged, sort_keys=True) != before:
                d["settingsRev"] = int(d.get("settingsRev") or 0) + 1
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            tmp = STATE_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(d, f, ensure_ascii=False)
            os.replace(tmp, STATE_FILE)
        except OSError as e:
            return {"ok": False, "error": str(e)}
    return {"ok": True, "settings": d.get("settings") or {}, "settingsRev": int(d.get("settingsRev") or 0)}


def _deep_merge(base, patch):
    """patch: {"$del": true} tar bort fältet, objekt slås ihop rekursivt, allt annat ersätter."""
    out = dict(base) if isinstance(base, dict) else {}
    for k, v in patch.items():
        if isinstance(v, dict) and v.get("$del") is True:
            out.pop(k, None)
        elif isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def get_sonos_now():
    """Hamtas av sidan. 'playing' tvingas till False om inget rapporterats
    in nyligen (t.ex. om monitor.py inte kor just nu), sa en gammal latinfo
    inte ligger kvar och visas som om den fortfarande spelade."""
    with SONOS_LOCK:
        d = dict(SONOS_NOW)
    if time.time() - d.get("at", 0) > SONOS_MAX_AGE_S:
        d["playing"] = False
    return d


def set_sonos_now(patch):
    """Anropas av monitor.py (lokalt pa anvandarens natverk, inget skarmen
    sjalv kan na) nar Sonos-uppspelningen i Vardagsrum andras."""
    with SONOS_LOCK:
        for k in ("room", "title", "artist", "album", "art", "queue", "playing"):
            if k in patch:
                SONOS_NOW[k] = patch[k]
        SONOS_NOW["at"] = time.time()
        d = dict(SONOS_NOW)
    return {"ok": True, "now": d}


TRADFRI_FILE = os.path.join(DATA_DIR, "tradfri-list.json")
TRADFRI_KEEP = ("groups", "lamps", "other", "inputs", "speakers")   # sparas på disk: överlever omstarter


def _tradfri_load():
    try:
        with open(TRADFRI_FILE, encoding="utf-8") as f:
            d = json.load(f)
        with TRADFRI_LOCK:
            for k in TRADFRI_KEEP:
                if isinstance(d.get(k), list) and not TRADFRI_LIST.get(k):
                    TRADFRI_LIST[k] = d[k]
    except Exception:
        pass


def get_tradfri_list():
    """Hamtas av sidans installningspanel for att fylla i forslag pa
    Tradfri-grupper/scener (moods) - sjalva valet sparas som vanligt i
    S/settings via /api/state, bara forslagslistan kommer harifran."""
    with TRADFRI_LOCK:
        out = dict(TRADFRI_LIST)
    _deck_load()
    with DECK_LOCK:
        deck = DECK_CACHE["deck"] if isinstance(DECK_CACHE.get("deck"), dict) else {}
        own = [g for g in (deck.get("lightGroups") or []) if isinstance(g, dict) and str(g.get("name") or "").strip()]
        out["screen"] = (DECK_LIVE.get("vals") or {}).get("screen")     # Blaupunkt-skärmen på/av (hubben vet)
    out["nestAge"] = time.time() - NEST_BEAT["at"] if NEST_BEAT["at"] else None   # Nest Hub-appen hördes av senast
    out["homeRev"] = get_home()["rev"]                  # planritningen har ändrats: hämta /api/home igen
    if own:
        # Egna ljusgrupper (byggda i appen) ersätter Trådfris grupper överallt. Trådfris finns kvar
        # under tradfriGroups, för deras Trådfri-scener (en egen grupp med samma namn får dem också).
        tg = out.get("groups") or []
        by = {str(g.get("name") or "").strip().lower(): g for g in tg if isinstance(g, dict)}
        out["tradfriGroups"] = tg
        out["groups"] = [{"name": str(g["name"]).strip(), "lamps": [str(x) for x in g.get("lamps") or []], "custom": True, "id": g.get("id"),
                          "moods": (by.get(str(g["name"]).strip().lower()) or {}).get("moods") or []} for g in own]
        out["customGroups"] = True
    return out


def set_tradfri_list(patch):
    """Anropas av monitor.py (som har kontakt med Tradfri-gatewayen lokalt,
    den ar precis som Sonos helt onaba for sidan/Railway) med den senaste
    listan av grupper och deras scener."""
    with TRADFRI_LOCK:
        if "groups" in patch and isinstance(patch["groups"], list):
            TRADFRI_LIST["groups"] = patch["groups"]
        # alla enskilda lampor (for egna scener under /deck) och deras lage just nu
        if isinstance(patch.get("lamps"), list) and len(patch["lamps"]) <= 300:
            TRADFRI_LIST["lamps"] = [l for l in patch["lamps"] if isinstance(l, dict)]
        if isinstance(patch.get("other"), list) and len(patch["other"]) <= 200:
            TRADFRI_LIST["other"] = [i for i in patch["other"] if isinstance(i, dict)]
        if isinstance(patch.get("inputs"), list) and len(patch["inputs"]) <= 200:
            TRADFRI_LIST["inputs"] = [i for i in patch["inputs"] if isinstance(i, dict)]
        if isinstance(patch.get("speakers"), list) and len(patch["speakers"]) <= 100:
            TRADFRI_LIST["speakers"] = [str(x)[:80] for x in patch["speakers"]]
        # pågående scener och kommande tider, från hubben (visas i deck-redigeraren)
        if isinstance(patch.get("runs"), list) and len(patch["runs"]) <= 100:
            TRADFRI_LIST["runs"] = [r for r in patch["runs"] if isinstance(r, dict)]
            TRADFRI_LIST["runsAt"] = time.time()
        if isinstance(patch.get("health"), dict):
            TRADFRI_LIST["health"] = patch["health"]          # statussidan: hur hubben och enheterna mår
            TRADFRI_LIST["healthAt"] = time.time()
        if isinstance(patch.get("gamepad"), dict):
            TRADFRI_LIST["gamepad"] = patch["gamepad"]        # handkontrollen: ansluten, senaste knapp
        if isinstance(patch.get("sonos"), dict):
            TRADFRI_LIST["sonos"] = patch["sonos"]
            TRADFRI_LIST["sonosAt"] = time.time()
        # insomningstimern och snoozade larm (appen och Nest Hub visar dem)
        if isinstance(patch.get("sleep"), dict):
            TRADFRI_LIST["sleep"] = patch["sleep"]
        if isinstance(patch.get("timers"), list) and len(patch["timers"]) <= 50:
            TRADFRI_LIST["timers"] = patch["timers"]
        if isinstance(patch.get("snoozed"), dict) and len(patch["snoozed"]) <= 50:
            TRADFRI_LIST["snoozed"] = patch["snoozed"]
        if isinstance(patch.get("upcoming"), list) and len(patch["upcoming"]) <= 200:
            TRADFRI_LIST["upcoming"] = [r for r in patch["upcoming"] if isinstance(r, dict)]
        if isinstance(patch.get("states"), dict) and len(patch["states"]) <= 300:
            TRADFRI_LIST["states"] = {str(k): v for k, v in patch["states"].items() if isinstance(v, dict)}
            TRADFRI_LIST["statesAt"] = time.time()
        TRADFRI_LIST["at"] = time.time()
        d = dict(TRADFRI_LIST)
    if any(isinstance(patch.get(k), list) for k in TRADFRI_KEEP):
        try:
            _write_json(TRADFRI_FILE, {k: d.get(k) or [] for k in TRADFRI_KEEP})
        except Exception:
            pass
    return {"ok": True, "now": d}


def _get_json(url, headers=None, timeout=12):
    with open_url(url, headers or {}, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def match_window(data):
    """Sant från avspark till 2,5 timmar efter, för nästa AIK-match i cachad data."""
    import time
    from datetime import datetime
    try:
        nm = data["teams"][0].get("next_match") or {}
        t = datetime.fromisoformat(nm["date"].replace("Z", "+00:00")).timestamp()
    except Exception:
        return False
    return t - 300 <= time.time() <= t + 9000


# Vissa klubbar saknar emblem hos Highlightly (en riktig 404 på bildens egen CDN, inte bara
# ett tomt fält i svaret - t.ex. Leksand och Södertälje SK i Hockeyallsvenskan). Wikidata/
# Wikimedia Commons visade sig opålitligt (saknar ofta en riktig logga-egenskap för mindre
# klubbar, och fritextsökning på Commons kan träffa helt fel, overifierad bild). TheSportsDB
# har en gratis, strukturerad lag-databas med riktiga klubbmärken på en stabil CDN - filtrerat
# på sport så fel klubb med samma namn i en annan sport inte väljs av misstag.
# Cachas i minnet per processlivstid - varje klubb slås bara upp en gång.
_LOGO_CACHE = {}


def sportsdb_logo(name, sport_kw):
    if not name:
        return None
    key = f"{sport_kw}:{name}"
    if key in _LOGO_CACHE:
        return _LOGO_CACHE[key]
    url = None
    try:
        d = _get_json("https://www.thesportsdb.com/api/v1/json/123/searchteams.php?" + urllib.parse.urlencode({"t": name}))
        for t in d.get("teams") or []:
            if sport_kw.lower() in (t.get("strSport") or "").lower():
                url = t.get("strBadge") or t.get("strLogo") or None
                if url:
                    break
    except Exception:
        url = None
    _LOGO_CACHE[key] = url
    return url


def fill_missing_logos(team, sport_kw):
    """Fyller i saknade klubbemblem (tabellrader, egen standing, nästa motståndare) via sportsdb_logo()."""
    def ensure(obj, name_key, logo_key):
        if obj and not obj.get(logo_key):
            obj[logo_key] = sportsdb_logo(obj.get(name_key), sport_kw)
    for r in team.get("table") or []:
        ensure(r, "name", "logo")
    st = (team.get("standing") or {}).get("team")
    if st:
        ensure(st, "name", "logo")
    nm = team.get("next_match")
    if nm:
        ensure(nm, "opponent", "opponent_logo")
    return team


ESPN_LEAGUE = "swe.1"
ESPN_AIK = "994"


def football_espn():
    """Tabell och AIK:s matcher från ESPN:s öppna JSON (samma struktur som Highlightly-varianten)."""
    base = "https://site.api.espn.com/apis"
    st = _get_json(f"{base}/v2/sports/soccer/{ESPN_LEAGUE}/standings")
    entries = st["children"][0]["standings"]["entries"]
    logo = lambda t: ((t.get("logos") or [{}])[0].get("href") or
                      f"https://a.espncdn.com/i/teamlogos/soccer/500/{t.get('id')}.png")
    table = []
    for e in entries:
        v = {x["name"]: x.get("value") for x in e.get("stats", [])}
        i = lambda k: None if v.get(k) is None else int(v[k])
        t = e["team"]
        table.append({"position": i("rank"), "points": i("points"), "name": t.get("displayName"), "id": t.get("id"),
                      "logo": logo(t), "g": i("gamesPlayed"), "w": i("wins"), "d": i("ties"), "l": i("losses"),
                      "gf": i("pointsFor"), "ga": i("pointsAgainst")})
    table.sort(key=lambda r: r["position"] or 99)

    events = []
    for extra in ("", "?fixture=true"):
        try:
            events += _get_json(f"{base}/site/v2/sports/soccer/{ESPN_LEAGUE}/teams/{ESPN_AIK}/schedule{extra}").get("events", [])
        except Exception:
            if not extra:
                raise
    seen, done, upcoming = set(), [], []
    for ev in events:
        if ev.get("id") in seen:
            continue
        seen.add(ev.get("id"))
        comp = (ev.get("competitions") or [{}])[0]
        cs = comp.get("competitors") or []
        me = next((x for x in cs if str(x.get("team", {}).get("id")) == ESPN_AIK), None)
        opp = next((x for x in cs if x is not me), None)
        if not me or not opp:
            continue
        home = next((x for x in cs if x.get("homeAway") == "home"), cs[0])
        away = next((x for x in cs if x.get("homeAway") == "away"), cs[-1])
        sc = lambda x: (x.get("score") or {}).get("displayValue") if isinstance(x.get("score"), dict) else x.get("score")
        m = {"opponent": opp["team"].get("displayName"), "opponent_logo": logo(opp["team"]),
             "is_home": me is home, "date": ev.get("date")}
        state = ((comp.get("status") or {}).get("type") or {})
        if state.get("completed"):
            m["score"] = f"{sc(home)} - {sc(away)}"
            done.append(m)
        else:
            if state.get("state") == "in":
                m["live"] = f"{sc(home)} - {sc(away)}"
            upcoming.append(m)
    done.sort(key=lambda m: m["date"], reverse=True)
    upcoming.sort(key=lambda m: m["date"])
    me_row = next((r for r in table if r["id"] == ESPN_AIK), None)
    standing = {"position": me_row["position"], "points": me_row["points"],
                "team": {"id": ESPN_AIK, "name": "AIK", "logo": me_row["logo"]}} if me_row else None
    return {"team_name": "AIK", "team_id": ESPN_AIK, "league": "Allsvenskan", "standing": standing, "table": table,
            "next_match": upcoming[0] if upcoming else None, "recent_results": done[:3]}


def football_highlightly(key):
    def get(path, params):
        return _get_json(f"https://soccer.highlightly.net{path}?{urllib.parse.urlencode(params)}", {"x-rapidapi-key": key})
    league, team = 96947, 321611
    table = sorted((get("/standings", {"leagueId": league, "season": 2026}).get("groups") or [{}])[0].get("standings", []),
                   key=lambda s: s.get("position", 99))
    allm = get("/matches", {"homeTeamId": team, "limit": 15}).get("data", []) + \
           get("/matches", {"awayTeamId": team, "limit": 15}).get("data", [])
    up = [m for m in allm if (m.get("state") or {}).get("description") == "Not started"]
    done = sorted([m for m in allm if (m.get("state") or {}).get("description") == "Finished"], key=lambda m: m["date"], reverse=True)[:3]

    def summary(m):
        if not m:
            return None
        home = m["homeTeam"]["id"] == team
        opp = m["awayTeam"] if home else m["homeTeam"]
        return {"opponent": opp.get("name"), "opponent_logo": opp.get("logo"), "is_home": home,
                "date": m.get("date"), "score": ((m.get("state") or {}).get("score") or {}).get("current")}
    tot = lambda s, k: (s.get("total") or {}).get(k)
    result = {"team_name": "AIK", "team_id": team, "league": "Allsvenskan",
              "standing": next((s for s in table if s["team"]["id"] == team), None),
              "table": [{"position": s.get("position"), "points": s.get("points"), "name": s["team"].get("name"),
                         "id": s["team"].get("id"), "logo": s["team"].get("logo"), "g": tot(s, "games"), "w": tot(s, "wins"),
                         "d": tot(s, "draws"), "l": tot(s, "loses"), "gf": tot(s, "scoredGoals"), "ga": tot(s, "receivedGoals")}
                        for s in table],
              "next_match": summary(min(up, key=lambda m: m["date"]) if up else None),
              "recent_results": [summary(m) for m in done]}
    fill_missing_logos(result, "Soccer")
    return result


HOCKEY_LEAGUE = 42483    # Hockeyallsvenskan
HOCKEY_AIK = 440751


def hockey_season():
    """Highlightlys hockey-API vill ha säsongen som startårtalet (26/27 -> 2026)."""
    from datetime import datetime
    now = datetime.now()
    return now.year if now.month >= 7 else now.year - 1


def hockey_highlightly(key):
    """AIK i Hockeyallsvenskan. Samma Highlightly-nyckel som fotbollen, annan domän.
    Standings-fälten skiljer sig från fotbollens: ingen 'points' (IIHF-poäng 3-2-1-0
    räknas ut här ur wins/winsOvertime/losesOvertime) och ingen oavgjord (d=0)."""
    def get(path, params):
        return _get_json(f"https://hockey.highlightly.net{path}?{urllib.parse.urlencode(params)}", {"x-rapidapi-key": key})
    league, team, season = HOCKEY_LEAGUE, HOCKEY_AIK, hockey_season()
    groups = get("/standings", {"leagueId": league, "season": season}).get("groups") or [{}]
    raw = groups[0].get("standings", [])

    def pts(s):
        w, wo, lo = s.get("wins") or 0, s.get("winsOvertime") or 0, s.get("losesOvertime") or 0
        return w * 3 - wo + lo

    table = sorted([{"position": s.get("position"), "points": pts(s), "name": s["team"].get("name"),
                      "id": s["team"].get("id"), "logo": s["team"].get("logo"), "g": s.get("gamesPlayed"),
                      "w": s.get("wins"), "d": 0, "l": s.get("loses"),
                      "gf": s.get("scoredGoals"), "ga": s.get("receivedGoals")} for s in raw],
                   key=lambda r: r["position"] or 99)
    allm = get("/matches", {"leagueId": league, "season": season, "homeTeamId": team, "limit": 10}).get("data", []) + \
           get("/matches", {"leagueId": league, "season": season, "awayTeamId": team, "limit": 10}).get("data", [])
    up = [m for m in allm if (m.get("state") or {}).get("description") == "Not started"]

    def summary(m):
        if not m:
            return None
        home = m["homeTeam"]["id"] == team
        opp = m["awayTeam"] if home else m["homeTeam"]
        return {"opponent": opp.get("name"), "opponent_logo": opp.get("logo"), "is_home": home, "date": m.get("date")}
    # OBS: "standing" ska (som i football_highlightly) ha ett nästlat team-objekt - inte
    # plockas ur den redan utplattade "table" (som saknar "team" helt). Annars försvinner
    # AIK:s eget emblem i "nästa match", eftersom frontend läser standing.team.logo.
    own = next((s for s in raw if s["team"].get("id") == team), None)
    standing = {"position": own.get("position"), "points": pts(own), "team": own.get("team")} if own else None
    result = {"team_name": "AIK", "team_id": team, "league": "Hockeyallsvenskan",
              "standing": standing, "table": table,
              "next_match": summary(min(up, key=lambda m: m["date"]) if up else None),
              "recent_results": []}
    fill_missing_logos(result, "Hockey")
    return result


def secret(name):
    """Hemlig nyckel: miljövariabeln NAME, annars filen name.key bredvid servern (filerna finns i .gitignore)."""
    k = os.environ.get(name, "").strip()
    if not k:
        try:
            with open(os.path.join(ROOT, name.lower().replace("_api_key", "") + ".key"), encoding="utf-8") as f:
                k = f.read().strip()
        except OSError:
            pass
    return k


_BUSLIVE = None


def buslive():
    """Bussen kommer (buslive.py): Dalatrafiks bussar live, från GTFS Regional hos Trafiklab."""
    global _BUSLIVE
    if _BUSLIVE is None:
        import buslive as _bl
        _BUSLIVE = _bl.BusLive(DATA_DIR, lambda: secret("GTFS_STATIC_KEY"), lambda: secret("GTFS_RT_KEY"),
                               lambda u, h, t: open_url(u, h, t), log=lambda m: HUB_LOG.append("server: %s %s" % (time.strftime("%H:%M:%S"), m)))
    return _BUSLIVE


# Kartans färger per tema: bakgrund, hus, gata, större väg, vatten, grönområde, text
TILE_THEMES = {
    "nest": [(17, 21, 31), (29, 35, 49), (58, 66, 84), (98, 76, 44), (14, 34, 56), (19, 36, 32), (170, 178, 194)],
    "bp":   [(11, 12, 11), (24, 26, 24), (60, 63, 60), (92, 95, 92), (26, 28, 26), (17, 19, 17), (186, 190, 186)],
}
TILE_STYLE_AT = 1797030000     # ändras när färgerna ändras, så att sparade bilder görs om


def stylize_tile(png, theme):
    """Färgar om en OSM-kartbild efter vad pixeln är (land, hus, gata, väg, vatten, park, text)."""
    from PIL import Image
    import io
    bg, bld, road, major, water, green, text = TILE_THEMES[theme]
    im = Image.open(io.BytesIO(png)).convert("RGB")
    lut = {}
    out = []
    for px in im.getdata():
        c = lut.get(px)
        if c is None:
            r, g, b = px
            L = (r * 299 + g * 587 + b * 114) // 1000
            mx, mn = max(px), min(px)
            if b > r + 25 and b >= g:
                c = water
            elif g > r + 12 and g > b + 4:
                c = green
            elif L < 150:
                c = text
            elif mx - mn > 55 and r > b:
                c = major if g >= 165 else bld      # gula/orange vägar; laxröda gångstigar tonas ned
            elif L >= 249:
                c = road
            elif L >= 226:
                c = bg
            else:
                c = bld
            lut[px] = c
        out.append(c)
    im.putdata(out)
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def resrobot_key():
    """ResRobot-nyckeln (samma som e-ink-tavlan): RESROBOT_API_KEY eller filen resrobot.key."""
    return secret("RESROBOT_API_KEY")


def shrink_image(data, ctype, maxw):
    """Skalar ner en bild till högst maxw px bred (JPEG, eller PNG om den har genomskinlighet).
    Utan Pillow, eller om något går fel, skickas originalet."""
    try:
        from PIL import Image
        import io
        im = Image.open(io.BytesIO(data))
        if getattr(im, "is_animated", False) or (im.width <= maxw and len(data) < 400 * 1024):
            return data, ctype
        im.draft("RGB", (maxw, maxw * 2))
        if im.width > maxw:
            im = im.resize((maxw, max(1, round(im.height * maxw / im.width))), Image.LANCZOS)
        out = io.BytesIO()
        if im.mode in ("RGBA", "LA", "P") and ("transparency" in im.info or im.mode != "P"):
            im.save(out, "PNG", optimize=True)
            return out.getvalue(), "image/png"
        im.convert("RGB").save(out, "JPEG", quality=82, optimize=True, progressive=True)
        return out.getvalue(), "image/jpeg"
    except Exception:
        return data, ctype


SVT_LATEST = {}


def svt_latest(prog):
    """Senaste färdigsända avsnittet av ett program på SVT Play (t.ex. rapport, sportnytt).
    Programsidan listar avsnitten nyast först; ett avsnitt räknas när det har sänts klart."""
    import re
    from datetime import datetime, timezone
    prog = re.sub(r"[^a-z0-9-]", "", prog.lower())[:60] or "rapport"
    hit = SVT_LATEST.get(prog)
    if hit and time.time() - hit[0] < 120:
        return hit[1]
    out = {"item": None, "error": ""}
    try:
        with open_url("https://www.svtplay.se/" + prog, {"User-Agent": BROWSER_UA}, timeout=12) as r:
            page = r.read(4 * 1024 * 1024).decode("utf-8", "ignore")
        ids = []
        for vid in re.findall(r"/video/(\w+)/" + re.escape(prog) + r"\b", page):
            if vid not in ids:
                ids.append(vid)
        now = datetime.now(timezone.utc)
        best = None
        for vid in ids[:6]:
            try:
                j = _get_json("https://api.svt.se/video/" + vid, timeout=10)
            except Exception:
                continue
            frm = (j.get("rights") or {}).get("validFrom") or ""
            try:
                start = datetime.fromisoformat(frm)
            except ValueError:
                continue
            secs = j.get("contentDuration") or 0
            if (now - start).total_seconds() < secs + 60:      # sänds fortfarande, eller inte börjat
                continue
            item = {"src": "svt", "id": vid, "title": j.get("episodeTitle") or "", "program": j.get("programTitle") or prog,
                    "at": frm, "secs": secs}
            if best is None or item["at"] > best["at"]:
                best = item
        out["item"] = best
        if not best:
            out["error"] = "Hittar inget sänt avsnitt av %s på SVT Play." % prog
    except Exception as e:
        out["error"] = "SVT Play: %s" % e
    SVT_LATEST[prog] = (time.time(), out)
    return out


# ---- TV på Nest Hub: SVT:s kanaler och Plex-biblioteket ----
SVT_CHANNELS = [("ch-svt1", "SVT1", "#1d5fbf"), ("ch-svt2", "SVT2", "#6c3bb5"), ("ch-svt24", "SVT24", "#c0392b"),
                ("ch-barnkanalen", "Barnkanalen", "#e08a00"), ("ch-kunskapskanalen", "Kunskapskanalen", "#178a62")]
TV_CACHE = {}


SVT_GQL = "https://contento.svt.se/graphql"
# SVT Plays egna frågor (samma som svtplay.se/kanaler använder). Byter SVT dem slutar tablån att
# fyllas i (kanalerna går att spela ändå) och servern loggar det en gång.
SVT_Q = {"ChannelsQuery": "06aefc1348fed02c1364ea062549c80b715ef35ee10fa0db492ec04d09ff7e45",
         "BroadcastSchedule": "db89f95e242f883254e70a423a0bf6bc440e8db0aec69a650e06330fbf390c72"}
SVT_WARNED = set()


def _svt_gql(op, variables):
    u = SVT_GQL + "?" + urllib.parse.urlencode({
        "ua": "svtplaywebb-render-prod-client", "operationName": op,
        "variables": json.dumps(variables, separators=(",", ":")),
        "extensions": json.dumps({"persistedQuery": {"sha256Hash": SVT_Q[op], "version": 1}}, separators=(",", ":"))})
    j = _get_json(u, timeout=8)
    if j.get("errors") and op not in SVT_WARNED:
        SVT_WARNED.add(op)
        print("[svt] tablån: %s svarade %s" % (op, str(j.get("errors"))[:200]), flush=True)
    return ((j.get("data") or {}).get("channels") or {}).get("channels") or []


def _svt_img(im, w=800):
    return "https://www.svtstatic.se/image/custom/%d/%s/%s" % (w, im["id"], im.get("changed") or 0) if isinstance(im, dict) and im.get("id") else ""


def svt_channels():
    """SVT:s kanaler med tablån: vad som sänds nu (titel, avsnitt, beskrivning, bild, hur långt det
    kommit) och de närmaste programmen. Nu-läget sparas en minut, dagens tablå tio minuter."""
    hit = TV_CACHE.get("svt")
    if hit and time.time() - hit[0] < 60:
        return hit[1]
    from datetime import datetime, timedelta, timezone
    running, sched = {}, {}
    try:
        for c in _svt_gql("ChannelsQuery", {"abTestVariants": []}):
            running[c.get("id")] = c.get("running") or {}
    except Exception as e:
        print("[svt] kanalerna: %s" % e, flush=True)
    try:
        sched = _svt_sched()
    except Exception as e:
        print("[svt] tablån: %s" % e, flush=True)
    out = []
    for cid, name, color in SVT_CHANNELS:
        it = {"src": "svt", "id": cid, "name": name, "color": color, "now": "", "img": "", "title": "", "sub": "",
              "desc": "", "progress": None, "start": "", "end": "", "next": [], "pause": False}
        r = running.get(cid) or {}
        items = sched.get(cid) or []
        live = next((i for i, x in enumerate(items) if x.get("state") in ("running", "live")), None)
        cur = items[live] if live is not None else {}
        title = (r.get("name") or cur.get("name") or "").strip()
        if title:
            it.update(title=title, sub=(r.get("subHeading") or cur.get("subHeading") or "").strip(),
                      desc=(r.get("description") or cur.get("descriptionRaw") or "").strip(),
                      img=_svt_img(r.get("image") or cur.get("image")),
                      progress=r.get("progress") if r.get("progress") is not None else cur.get("progress"),
                      pause=bool(r.get("isBroadcastIntermission") or cur.get("isBroadcastIntermission")),
                      start=cur.get("startTime") or "")
            it["now"] = title + (" – " + it["sub"] if it["sub"] else "")
        if live is not None:
            nxt = [x for x in items[live + 1:] if not x.get("isBroadcastIntermission")][:5]
            if live + 1 < len(items):
                it["end"] = items[live + 1].get("startTime") or ""
            it["next"] = [{"time": x.get("startTime") or "", "title": (x.get("name") or "").strip(),
                           "sub": (x.get("subHeading") or "").strip(), "desc": (x.get("descriptionRaw") or "").strip()[:300],
                           "img": _svt_img(x.get("image"), 400)} for x in nxt]
        out.append(it)
    TV_CACHE["svt"] = (time.time(), out)
    return out


def _svt_sched():
    """Dagens tablå för SVT:s kanaler (sparas tio minuter)."""
    from datetime import datetime, timedelta, timezone
    sh = TV_CACHE.get("svt-sched")
    if sh and time.time() - sh[0] < 600:
        return sh[1]
    sched = {}
    day = (datetime.now(timezone.utc) + timedelta(hours=1)).strftime("%Y-%m-%d")
    for c in _svt_gql("BroadcastSchedule", {"abTestVariants": [], "day": day}):
        sched[c.get("id")] = c.get("schedule") or []
    TV_CACHE["svt-sched"] = (time.time(), sched)
    return sched


def svt_epg():
    """Resten av dagens tablå per kanal (för tablårutnätet och påminnelser)."""
    sched = _svt_sched()
    out = []
    for cid, name, color in SVT_CHANNELS:
        items = sched.get(cid) or []
        progs = []
        for i, x in enumerate(items):
            if x.get("state") == "ended":
                continue
            progs.append({"at": x.get("start") or "", "time": x.get("startTime") or "",
                          "end": (items[i + 1].get("startTime") if i + 1 < len(items) else "") or "",
                          "title": (x.get("name") or "").strip(), "sub": (x.get("subHeading") or "").strip(),
                          "desc": (x.get("descriptionRaw") or "").strip()[:400], "img": _svt_img(x.get("image"), 400),
                          "now": x.get("state") in ("running", "live"), "pause": bool(x.get("isBroadcastIntermission"))})
        out.append({"id": cid, "name": name, "color": color, "progs": progs})
    return {"channels": out}


SVT_SEARCH_HASH = "f1fb40ea2cc259d6afa70efb2ad54daae4e373e40d5492b3e05c97fc8fe26aa7"


def svt_search(q):
    """Sök på SVT Play (program och avsnitt som går att spela på skärmen)."""
    import re
    q = (q or "").strip()[:80]
    if not q:
        return {"items": []}
    key = "svts:" + q.lower()
    hit = TV_CACHE.get(key)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    u = "https://contento-search.svt.se/graphql?" + urllib.parse.urlencode({
        "ua": "svtplaywebb-render-prod-client", "operationName": "SearchPage",
        "variables": json.dumps({"abTestVariants": [], "kidsFilter": False, "onlyKidsContent": False, "query": q, "searchClickHistory": []}),
        "extensions": json.dumps({"persistedQuery": {"sha256Hash": SVT_SEARCH_HASH, "version": 1}})})
    j = _get_json(u, timeout=10)
    if j.get("errors"):
        return {"items": [], "error": "SVT Play-sökningen svarade inte som väntat"}
    hits = (((j.get("data") or {}).get("searchPage") or {}).get("flat") or {}).get("hits") or []
    out = []
    strip = lambda t: re.sub(r"<[^>]+>", "", t or "").strip()
    for h in hits:
        t = (h or {}).get("teaser") or {}
        it = t.get("item") or {}
        vid = it.get("videoSvtId")
        if not vid:
            continue
        img = ""
        ims = t.get("images") or {}
        for v in (ims.values() if isinstance(ims, dict) else ims if isinstance(ims, list) else []):
            if isinstance(v, dict) and v.get("id"):
                img = _svt_img(v, 400)
                break
        out.append({"id": vid, "title": strip(t.get("heading")), "sub": strip(t.get("subHeading")) or strip(t.get("byline")),
                    "dur": t.get("durationFormatted") or "", "live": bool(t.get("liveNow")), "img": img,
                    "kind": it.get("__typename") or "", "url": "https://www.svtplay.se" + ((it.get("urls") or {}).get("svtplay") or "")})
    res = {"items": out}
    TV_CACHE[key] = (time.time(), res)
    return res


# ---- Sportguiden: sport på TV och streaming (från tv.nu:s sportsida) ----
SVT_NAMES = {"svt1": "ch-svt1", "svt2": "ch-svt2", "svt24": "ch-svt24", "svt barn": "ch-barnkanalen", "barnkanalen": "ch-barnkanalen",
             "kunskapskanalen": "ch-kunskapskanalen"}
PROVIDER_URLS = {"viaplay": "https://viaplay.se", "tv4 play": "https://www.tv4play.se", "tv4play": "https://www.tv4play.se",
                 "max": "https://www.max.com/se", "svt play": "https://www.svtplay.se", "discovery+": "https://www.discoveryplus.com/se",
                 "c more": "https://www.tv4play.se", "prime video": "https://www.primevideo.com", "dazn": "https://www.dazn.com",
                 "allsvenskan.tv": "https://www.allsvenskan.tv", "netflix": "https://www.netflix.com"}


def sport_day(day=None):
    """En dags sportsändningar: tid, sport, turnering, titel, kanaler och strömningstjänster.
    Det som går på SVT kan startas direkt på skärmen. Sparas en kvart."""
    import re
    key = "sport:" + (day or "idag")
    hit = TV_CACHE.get(key)
    if hit and time.time() - hit[0] < 900:
        return hit[1]
    url = "https://www.tv.nu/sport" + ("?date=" + urllib.parse.quote(day) if day else "")
    with open_url(url, {"User-Agent": BROWSER_UA, "Accept-Language": "sv-SE"}, timeout=15) as r:
        page = r.read(6 * 1024 * 1024).decode("utf-8", "ignore")
    m = re.search(r'__INITIAL_STATE__\s*=\s*("(?:[^"\\]|\\.)*")', page)
    if not m:
        raise RuntimeError("sportsidan såg inte ut som väntat")
    st = json.loads(json.loads(m.group(1)))
    out = []
    sched = st.get("sportPageSchedule") or []
    for e in (sched.values() if isinstance(sched, dict) else sched):
        if not isinstance(e, dict):
            continue
        chans = []
        for b in e.get("broadcasts") or []:
            n = ((b.get("channel") or {}).get("name") or "").strip()
            if n and n not in chans:
                chans.append(n)
        provs = []
        for p in e.get("playEpisodes") or []:
            pv = p.get("playProvider") or {}
            n = (pv.get("name") or "").strip()
            if n and n not in [x["name"] for x in provs]:
                provs.append({"name": n, "url": pv.get("url") or PROVIDER_URLS.get(n.lower(), "")})
        svt = next((SVT_NAMES[c.lower()] for c in chans if c.lower() in SVT_NAMES), "")
        if not svt and any(p["name"].lower() == "svt play" for p in provs):
            svt = "play"
        out.append({"id": e.get("id"), "at": e.get("eventTime"), "title": (e.get("title") or "").strip(),
                    "sport": e.get("sport") or e.get("sportGroup") or "", "tournament": e.get("tournament") or "",
                    "desc": (e.get("description") or "").strip()[:300], "live": bool(e.get("isLive")), "rerun": bool(e.get("isRerun")),
                    "img": e.get("imageLandscape") or "", "channels": chans, "providers": provs, "svt": svt})
    out.sort(key=lambda x: x.get("at") or 0)
    res = {"items": out, "day": day or "", "source": "tv.nu"}
    if not out:
        print("[sport] inga sändningar: sidan %d tecken, schema %s (%s)" % (len(page), type(sched).__name__, len(sched or {})), flush=True)
    TV_CACHE[key] = (time.time(), res)
    return res


# ---- Matchkollen (egen app): sändningar från barn- och ungdomscuper, t.ex. handboll ----
MATCHKOLLEN = os.environ.get("MATCHKOLLEN_URL", "https://matchkollen-production.up.railway.app").rstrip("/")


def matchkollen_items(day=None):
    """Matchkollens sändningar för en dag (idag om day saknas) i sportguidens form. Sparas en minut."""
    from datetime import datetime, timedelta
    from zoneinfo import ZoneInfo
    hit = TV_CACHE.get("matchkollen")
    if hit and time.time() - hit[0] < 60:
        st = hit[1]
    else:
        st = _get_json(MATCHKOLLEN + "/api/state", timeout=8)
        TV_CACHE["matchkollen"] = (time.time(), st)
    tz = ZoneInfo("Europe/Stockholm")
    want = day or datetime.now(tz).strftime("%Y-%m-%d")
    cups = {str(c.get("id")): c for c in st.get("cups") or [] if isinstance(c, dict)}
    out = []
    for x in st.get("streams") or []:
        if not isinstance(x, dict) or x.get("ended"):
            continue
        start = str(x.get("start") or "")
        try:
            dt = datetime.fromisoformat(start)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=tz)
        except ValueError:
            continue
        if dt.astimezone(tz).strftime("%Y-%m-%d") != want and not x.get("live"):
            continue
        cup = cups.get(str(x.get("cupId"))) or {}
        title = (x.get("title") or "").strip() or " – ".join(t for t in (x.get("home"), x.get("away")) if t)
        plat = (x.get("platform") or "").strip()
        # sporten som Matchkollen anger (för matchen eller cupen); saknas den räknas det som övrig sport
        sport = (x.get("sport") or cup.get("sport") or "").strip()
        sport = sport[:1].upper() + sport[1:] if sport else "Övrig sport"
        out.append({"id": "mk-" + str(x.get("id")), "at": int(dt.timestamp() * 1000), "title": title,
                    "home": x.get("home") or "", "away": x.get("away") or "", "team": " ".join(t for t in (x.get("home"), x.get("away")) if t),
                    "sport": sport, "tournament": " · ".join(t for t in (cup.get("name"), x.get("cls"), x.get("court")) if t),
                    "desc": "", "live": bool(x.get("live")), "rerun": False, "img": "", "channels": [plat] if plat else [],
                    "providers": [{"name": plat or "Ström", "url": x.get("url") or ""}], "svt": "", "web": x.get("url") or "",
                    "source": "matchkollen"})
    return out


# ---- påminnelser: när ett program börjar byter Blaupunkt-skärmen till kanalen ----
REMIND_FILE = os.path.join(DATA_DIR, "reminders.json")


def _remind_load():
    try:
        with open(REMIND_FILE, encoding="utf-8") as f:
            return [r for r in json.load(f) if isinstance(r, dict)]
    except Exception:
        return []


def _remind_save(lst):
    try:
        _write_json(REMIND_FILE, lst)
    except OSError:
        pass


REMIND_LOCK = threading.Lock()


def remind_api(data):
    """{add: {ch, name, title, at (ms)}} lägger till, {del: id} tar bort; svarar med listan."""
    with REMIND_LOCK:
        lst = _remind_load()
        a = data.get("add")
        if isinstance(a, dict) and a.get("ch") and a.get("at"):
            rid = "%s-%s" % (a["ch"], int(a["at"]))
            if not any(r.get("id") == rid for r in lst):
                lst.append({"id": rid, "ch": str(a["ch"])[:40], "name": str(a.get("name") or "")[:40],
                            "title": str(a.get("title") or "")[:120], "at": int(a["at"]),
                            "web": str(a.get("web") or "")[:600] if str(a.get("web") or "").startswith("http") else ""})
        if data.get("del"):
            lst = [r for r in lst if r.get("id") != data["del"]]
        lst = [r for r in lst if r["at"] > time.time() * 1000 - 3600000]
        lst.sort(key=lambda r: r["at"])
        _remind_save(lst)
        return {"items": lst}


def _remind_loop():
    while True:
        time.sleep(15)
        try:
            with REMIND_LOCK:
                lst = _remind_load()
                now = time.time() * 1000
                due = [r for r in lst if r["at"] - 20000 <= now and not r.get("done")]
                for r in due:
                    r["done"] = True
                if due:
                    _remind_save(lst)
            for r in due:
                c = ("webplay:" + json.dumps({"url": r["web"], "title": r.get("title") or ""}, ensure_ascii=False)) if r.get("web") else \
                    "svtlive:" + json.dumps({"id": r["ch"], "name": r.get("name") or "", "now": r.get("title") or ""}, ensure_ascii=False)
                with CMD_LOCK:
                    for cmd in ("screen-on", c):
                        CMD_STATE["id"] += 1
                        CMD_STATE["list"].append({"id": CMD_STATE["id"], "c": cmd})
                    CMD_STATE["list"] = CMD_STATE["list"][-60:]
                    CMD_COND.notify_all()
                print("[påminnelse] %s börjar på %s: byter till kanalen" % (r.get("title"), r.get("name")), flush=True)
        except Exception as e:
            print("[påminnelse] %s" % e, flush=True)


threading.Thread(target=_remind_loop, daemon=True, name="paminnelser").start()


def plex_lib(section=None, sort="titleSort", start=0):
    """Plex-biblioteket: utan section listan över bibliotek (filmer och serier), annars ett biblioteks
    titlar, 60 åt gången. Sparas tio minuter."""
    if not PLEX_TOKEN:
        raise RuntimeError("Plex är inte inställt (PLEX_TOKEN saknas på servern)")
    key = "plex:%s:%s:%s" % (section, sort, start)
    hit = TV_CACHE.get(key)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    base = plex_base()
    img = lambda p, w, h: ("/api/plex-img?w=%d&h=%d&p=%s" % (w, h, urllib.parse.quote(p, safe=""))) if p else ""
    if not section:
        with _plex_open(base + "/library/sections") as r:
            secs = (json.loads(r.read().decode("utf-8")).get("MediaContainer") or {}).get("Directory") or []
        out = {"sections": [{"key": str(d.get("key")), "title": d.get("title") or "", "type": d.get("type")}
                            for d in secs if d.get("type") in ("movie", "show")]}
    else:
        sort = sort if sort in ("titleSort", "addedAt:desc", "year:desc", "rating:desc") else "titleSort"
        with _plex_open(base + "/library/sections/%s/all?sort=%s&X-Plex-Container-Start=%d&X-Plex-Container-Size=60"
                        % (urllib.parse.quote(str(section)), urllib.parse.quote(sort), max(0, int(start))), timeout=20) as r:
            mc = json.loads(r.read().decode("utf-8")).get("MediaContainer") or {}
        items = [_plex_item(m, img) for m in mc.get("Metadata") or []]
        out = {"items": items, "total": mc.get("totalSize") or mc.get("size") or len(items), "start": int(start)}
    TV_CACHE[key] = (time.time(), out)
    if len(TV_CACHE) > 200:
        for k in sorted(TV_CACHE, key=lambda k: TV_CACHE[k][0])[:80]:
            TV_CACHE.pop(k, None)
    return out


def _plex_item(m, img):
    """En titel (film, serie, säsong eller avsnitt) i den form Nest Hub visar."""
    t = m.get("type")
    return {"src": "plex", "key": str(m.get("ratingKey") or ""), "type": t, "title": m.get("title") or "", "year": m.get("year"),
            "summary": (m.get("summary") or "")[:1200], "minutes": round((m.get("duration") or 0) / 60000),
            "offset": round((m.get("viewOffset") or 0) / 1000),
            "seen": bool(m.get("viewCount")) if t in ("movie", "episode") else (m.get("viewedLeafCount") or 0) >= (m.get("leafCount") or 1),
            "eps": m.get("leafCount"), "seasons": m.get("childCount"), "index": m.get("index"), "parent": m.get("parentIndex"),
            "show": m.get("grandparentTitle") or m.get("parentTitle") or "",
            "genres": [g.get("tag") for g in (m.get("Genre") or [])][:4],
            "director": ", ".join(d.get("tag") for d in (m.get("Director") or [])[:2]),
            "cast": [r.get("tag") for r in (m.get("Role") or [])][:6],
            "rated": m.get("contentRating") or "", "imdb": _imdb_of(m), "studio": m.get("studio") or "",
            "aired": m.get("originallyAvailableAt") or "",
            "poster": img(m.get("thumb") if t != "episode" else (m.get("grandparentThumb") or m.get("thumb")), 300, 450),
            "thumb": img(m.get("thumb"), 480, 270) if t == "episode" else "",
            "art": img(m.get("art") or m.get("grandparentArt"), 960, 540)}


def plex_ondeck():
    """Fortsätt titta: påbörjade filmer och nästa avsnitt i serier man håller på med (Plex On Deck)."""
    if not PLEX_TOKEN:
        return {"items": [], "error": "Plex är inte inställt"}
    hit = TV_CACHE.get("plex:ondeck")
    if hit and time.time() - hit[0] < 120:
        return hit[1]
    base = plex_base()
    img = lambda p, w, h: ("/api/plex-img?w=%d&h=%d&p=%s" % (w, h, urllib.parse.quote(p, safe=""))) if p else ""
    with _plex_open(base + "/library/onDeck?X-Plex-Container-Start=0&X-Plex-Container-Size=20", timeout=15) as r:
        mc = json.loads(r.read().decode("utf-8")).get("MediaContainer") or {}
    out = {"items": [_plex_item(m, img) for m in mc.get("Metadata") or []]}
    TV_CACHE["plex:ondeck"] = (time.time(), out)
    return out


def plex_meta(key, children=False):
    """En titel med allt om den, eller dess delar (seriens säsonger, säsongens avsnitt)."""
    if not PLEX_TOKEN:
        raise RuntimeError("Plex är inte inställt")
    key = "".join(c for c in str(key) if c.isdigit())
    ck = "plexmeta:%s:%s" % (key, children)
    hit = TV_CACHE.get(ck)
    if hit and time.time() - hit[0] < 120:
        return hit[1]
    base = plex_base()
    img = lambda p, w, h: ("/api/plex-img?w=%d&h=%d&p=%s" % (w, h, urllib.parse.quote(p, safe=""))) if p else ""
    with _plex_open(base + "/library/metadata/%s%s" % (key, "/children" if children else ""), timeout=15) as r:
        mc = json.loads(r.read().decode("utf-8")).get("MediaContainer") or {}
    items = [_plex_item(m, img) for m in mc.get("Metadata") or []]
    out = {"items": items} if children else {"item": items[0] if items else None}
    TV_CACHE[ck] = (time.time(), out)
    return out


PLEX_PLAY = {"tok": "", "at": 0, "conns": [], "conns_at": 0}


def plex_stream(key, offset=0):
    """Adresser som Blaupunkt-skärmen kan spela en film eller ett avsnitt från (HLS, 720p, omkodat av
    Plex). Skärmen står hemma, så Plex-serverns adress på hemnätet provas först och den utifrån sedan.
    Adresserna bär en tillfällig token från Plex (inte den riktiga), som slutar gälla av sig själv."""
    if not PLEX_TOKEN:
        raise RuntimeError("Plex är inte inställt")
    import uuid
    key = "".join(c for c in str(key) if c.isdigit())
    base = plex_base()
    if not PLEX_PLAY["tok"] or time.time() - PLEX_PLAY["at"] > 6 * 3600:
        with _plex_open(base + "/security/token?type=delegation&scope=all") as r:
            PLEX_PLAY["tok"] = (json.loads(r.read().decode("utf-8")).get("MediaContainer") or {}).get("token") or ""
            PLEX_PLAY["at"] = time.time()
    if not PLEX_PLAY["tok"]:
        raise RuntimeError("Plex gav ingen tillfällig token")
    if not PLEX_PLAY["conns"] or time.time() - PLEX_PLAY["conns_at"] > 3600:
        conns = []
        try:
            with _plex_open("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1") as r:
                for dev in json.loads(r.read().decode("utf-8")):
                    if "server" in (dev.get("provides") or ""):
                        for c in dev.get("connections") or []:
                            if c.get("uri"):
                                conns.append((0 if c.get("local") else 1 if not c.get("relay") else 2, c["uri"].rstrip("/")))
        except Exception:
            pass
        PLEX_PLAY["conns"] = [u for _, u in sorted(conns)] or [base]
        PLEX_PLAY["conns_at"] = time.time()
    meta = plex_meta(key).get("item") or {}

    def url(u):
        # en egen session per adress: Plex svarar 400 om samma session startas två gånger
        sess = uuid.uuid4().hex[:16]
        q = urllib.parse.urlencode({"path": "/library/metadata/" + key, "mediaIndex": 0, "partIndex": 0, "protocol": "hls", "fastSeek": 1,
                                    "directPlay": 0, "directStream": 1, "subtitleSize": 100, "audioBoost": 100, "location": "lan",
                                    "maxVideoBitrate": 6000, "videoResolution": "1280x720", "videoQuality": 90, "offset": max(0, int(offset)),
                                    "session": sess, "X-Plex-Session-Identifier": sess, "X-Plex-Platform": "Chrome", "X-Plex-Product": "Blaupunkt",
                                    "X-Plex-Client-Identifier": "blaupunkt-screen-" + sess[:6], "X-Plex-Device": "Blaupunkt", "X-Plex-Token": PLEX_PLAY["tok"]})
        return u + "/video/:/transcode/universal/start.m3u8?" + q
    # Utifrån först: skärmens webbläsare stoppar sidor på internet från att hämta från hemnätets
    # adresser (192.168…), men adressen utifrån når Plex även hemifrån.
    conns = sorted(PLEX_PLAY["conns"], key=lambda u: (0 if not re.search(r"//(192-168|10-|172-(1[6-9]|2\d|3[01])-)", u) and ":8443" not in u else 1 if ":8443" not in u else 2))
    return {"urls": [url(u) for u in conns],
            "title": meta.get("title") or "", "show": meta.get("show") or "", "secs": (meta.get("minutes") or 0) * 60}


HL_CACHE = {}
HL_YT_HOCKEY = "UCXwGjjrSiyHPTHXJlvYrEtQ"     # HockeyAllsvenskans egen YouTube-kanal (highlights efter varje match)


def highlights(team="AIK", fresh=False):
    """Höjdpunkter från lagets senaste match. Fotboll: SVT Plays "Allsvenskan: Höjdpunkter"
    (spelas av sidan själv, bara i Sverige). Hockey: HockeyAllsvenskans YouTube-kanal.
    Sparas en kvart."""
    import re
    import html as _html
    key = team.lower()
    hit = HL_CACHE.get(key)
    if hit and not fresh and time.time() - hit[0] < 900:
        return hit[1]
    word = re.compile(r"(?<![\wåäö-])" + re.escape(team.lower()) + r"(?![\wåäö])")
    out = {"team": team, "fb": None, "hk": None, "errors": []}
    # fotboll: SVT Play
    try:
        with open_url("https://www.svtplay.se/allsvenskan-hojdpunkter", {"User-Agent": BROWSER_UA}, timeout=12) as r:
            page = r.read(4 * 1024 * 1024).decode("utf-8", "ignore")
        seen = []
        for vid, slug in re.findall(r"/klipp/(\w+)/([\w-]+)", page):
            if vid not in seen and word.search(slug.replace("-", " ")):
                seen.append(vid)
        best = None
        for vid in seen[:6]:
            try:
                j = _get_json("https://api.svt.se/video/" + vid, timeout=10)
            except Exception:
                continue
            rights = j.get("rights") or {}
            title = j.get("episodeTitle") or ""
            if not word.search(title.lower()):
                continue
            item = {"src": "svt", "id": vid, "title": title, "program": j.get("programTitle") or "",
                    "at": rights.get("validFrom") or "", "until": rights.get("validTo") or "", "secs": j.get("contentDuration") or 0,
                    "img": ("https://www.svtstatic.se/image/wide/992/%s/" % j["imageId"]) if j.get("imageId") else ""}
            if best is None or item["at"] > best["at"]:
                best = item
        out["fb"] = best
    except Exception as e:
        out["errors"].append("SVT Play: %s" % e)
    # hockey: YouTube
    try:
        with open_url("https://www.youtube.com/feeds/videos.xml?channel_id=" + HL_YT_HOCKEY, {"User-Agent": BROWSER_UA}, timeout=12) as r:
            x = r.read(2 * 1024 * 1024).decode("utf-8", "ignore")
        for m in re.finditer(r"<entry>.*?<yt:videoId>(.*?)</yt:videoId>.*?<title>(.*?)</title>.*?<published>(.*?)</published>", x, re.S):
            vid, title, pub = m.group(1), _html.unescape(m.group(2)), m.group(3)
            low = title.lower()
            if word.search(low) and "highlights" in low:
                out["hk"] = {"src": "youtube", "id": vid, "title": title, "program": "HockeyAllsvenskan", "at": pub,
                             "img": "https://i.ytimg.com/vi/%s/hqdefault.jpg" % vid}
                break
    except Exception as e:
        out["errors"].append("YouTube: %s" % e)
    HL_CACHE[key] = (time.time(), out)
    return out


def og_fetch(url):
    """Delningsbild och ingress ur artikelsidans metataggar. Sparas i minnet."""
    import re
    import html
    cached = OG_CACHE.get(url)
    if cached is not None:
        return cached if isinstance(cached, dict) else {"img": cached, "desc": ""}
    img = desc = ""
    try:
        with open_url(url, {"User-Agent": BROWSER_UA}, timeout=7) as r:
            page = r.read(600 * 1024).decode("utf-8", "ignore")
        for pat in (r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)',
                    r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image["\']',
                    r'<meta[^>]+name=["\']twitter:image["\'][^>]+content=["\']([^"\']+)'):
            m = re.search(pat, page, re.I)
            if m:
                img = html.unescape(m.group(1))
                break
        for pat in (r'<meta[^>]+property=["\']og:description["\'][^>]+content=["\']([^"\']+)',
                    r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:description["\']',
                    r'<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']+)',
                    r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+name=["\']description["\']'):
            m = re.search(pat, page, re.I)
            if m:
                desc = re.sub(r"\s+", " ", html.unescape(m.group(1))).strip()
                break
    except Exception as e:
        OG_CACHE[url] = {"img": "", "desc": "", "error": str(e)}    # försök inte igen varje gång
        return OG_CACHE[url]
    if len(OG_CACHE) > 3000:
        OG_CACHE.clear()
    OG_CACHE[url] = {"img": img, "desc": desc}
    return OG_CACHE[url]


PH_MODELS = {"sofa_02", "sofa_03", "Sofa_01", "modern_arm_chair_01", "ArmChair_01", "mid_century_lounge_chair", "Ottoman_01",
              "modern_coffee_table_01", "modern_coffee_table_02", "coffee_table_round_01", "side_table_01", "side_table_tall_01",
              "dining_chair_02", "dining_table", "round_wooden_table_01", "modern_wooden_cabinet", "drawer_cabinet",
              "potted_plant_01", "potted_plant_02", "potted_plant_04", "pachira_aquatica_01", "calathea_orbifolia_01",
              "throw_pillows_01", "decorative_book_set_01", "ceramic_vase_01", "wicker_basket_01", "television_02",
              "painted_wooden_nightstand", "ClassicNightstand_01", "GreenChair_01", "wall_clock", "fancy_picture_frame_01"}
_PH_LOCK = threading.Lock()


def ph_fetch(pid):
    """Hämtar modellens glTF (1k-texturer) från Poly Haven en gång och returnerar mappen."""
    d = os.path.join(DATA_DIR, "ph", pid)
    if os.path.isfile(os.path.join(d, ".ok")):
        return d
    with _PH_LOCK:
        if os.path.isfile(os.path.join(d, ".ok")):
            return d
        with open_url("https://api.polyhaven.com/files/" + pid, timeout=20) as r:
            info = json.loads(r.read().decode("utf-8"))
        g = info["gltf"]["1k"]["gltf"]
        os.makedirs(os.path.join(d, "textures"), exist_ok=True)
        files = [(pid + "_1k.gltf", g["url"])] + [(k, v["url"]) for k, v in (g.get("include") or {}).items()]
        for rel, url in files:
            if ".." in rel or not re.fullmatch(r"(?:textures/)?[A-Za-z0-9_.-]+", rel):
                continue
            with open_url(url, timeout=60) as r:
                data = r.read()
            with open(os.path.join(d, rel), "wb") as f:
                f.write(data)
        open(os.path.join(d, ".ok"), "w").close()
    return d


def open_url(url, headers=None, timeout=10):
    req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
    return urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX)


def read_icy_title(url, timeout=8):
    """Läs första metadatablocket ur en Shoutcast/Icecast-ström."""
    with open_url(url, {"Icy-MetaData": "1"}, timeout=timeout) as r:
        metaint = r.headers.get("icy-metaint")
        info = {
            "name": r.headers.get("icy-name"),
            "genre": r.headers.get("icy-genre"),
            "title": None,
        }
        if not metaint:
            return info
        metaint = int(metaint)
        # Läs förbi ljuddatat fram till metadatat (högst två block).
        for _ in range(2):
            remaining = metaint
            while remaining > 0:
                chunk = r.read(min(remaining, 16384))
                if not chunk:
                    return info
                remaining -= len(chunk)
            length_byte = r.read(1)
            if not length_byte:
                return info
            length = length_byte[0] * 16
            if length == 0:
                continue
            raw = r.read(length).rstrip(b"\0")
            text = None
            for enc in ("utf-8", "latin-1"):
                try:
                    text = raw.decode(enc)
                    break
                except UnicodeDecodeError:
                    pass
            if text and "StreamTitle='" in text:
                start = text.index("StreamTitle='") + len("StreamTitle='")
                end = text.find("';", start)
                title = text[start:end if end != -1 else None].strip()
                info["title"] = title or None
            return info
        return info


SPOTIFY = appapi.Spotify(DATA_DIR, lambda: str((load_state().get("settings") or {}).get("clientId") or "").strip())


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        if "/api/stream" in (args[0] if args else ""):
            return
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def send_header(self, k, v):
        if k.lower() == "cache-control":
            self._cc_set = True
        super().send_header(k, v)

    def end_headers(self):
        # Svar utan egen cache-regel sparas inte. Förut lades "no-store" till på ALLA svar, även på
        # 3D-möblerna som skulle sparas en vecka; då hämtades allt på nytt varje gång Hemmet öppnades.
        if not getattr(self, "_cc_set", False):
            super().send_header("Cache-Control", "no-store")
        self._cc_set = False
        super().end_headers()

    def _static(self, fp, ctype, cc):
        """Skickar en fil med ETag (oförändrad fil = kort svar 304) och gzip för text (bp3d.js 900 kB blir ca 250 kB)."""
        import gzip as _gz, hashlib as _hl
        st = os.stat(fp)
        key = (fp, st.st_mtime, st.st_size)
        c = _STATIC_CACHE.get(fp)
        if not c or c[0] != key:
            with open(fp, "rb") as f:
                raw = f.read()
            text = ctype.startswith("text/") or "javascript" in ctype or "json" in ctype or "svg" in ctype
            gz = _gz.compress(raw, 6) if text and len(raw) > 1500 else None
            c = (key, raw, gz, '"%s"' % _hl.sha1(raw).hexdigest()[:20])
            if len(raw) < 8 * 1024 * 1024:
                _STATIC_CACHE[fp] = c
        _, raw, gz, etag = c
        if (self.headers.get("If-None-Match") or "") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cc)
            self.end_headers()
            return
        use_gz = gz is not None and "gzip" in (self.headers.get("Accept-Encoding") or "")
        body = gz if use_gz else raw
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cc)
        if gz is not None:
            self.send_header("Vary", "Accept-Encoding")
        if use_gz:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def authed(self):
        if not ADMIN_PASSWORD:
            return True
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "rs_admin" and hmac.compare_digest(v, admin_token()):
                return True
        return False

    def login(self, data):
        now = time.time()
        LOGIN_FAILS[:] = [t for t in LOGIN_FAILS if now - t < 60]
        if len(LOGIN_FAILS) >= 10:
            return self._json({"error": "för många försök"}, 429)
        if not ADMIN_PASSWORD or not hmac.compare_digest(str(data.get("password", "")).encode("utf-8"), ADMIN_PASSWORD.encode("utf-8")):
            LOGIN_FAILS.append(now)
            time.sleep(1)
            return self._json({"error": "fel lösenord"}, 401)
        body = b'{"ok": true}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Set-Cookie", "rs_admin=%s; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax" % admin_token())
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        # Svaren ska aldrig hämtas ur webbläsarens cache (annars kan gamla sparade inställningar läsas in)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        hacast.options(self)

    def do_HEAD(self):
        path = urllib.parse.urlparse(self.path).path
        name = path[len("/assets/"):] if path.startswith("/assets/") else ""
        ok = path in ("/", "/callback", "/index.html", "/deck", "/deck.html", "/app", "/app-pad", "/hem", "/nest", "/nestapp", "/api/ping") or (
            name and ("/" not in name or name.startswith("hem/")) and ".." not in name and not name.startswith(".") and os.path.isfile(os.path.join(ROOT, "assets", name)))
        self.send_response(200 if ok else 404)
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(parsed.query)
        path = parsed.path
        try:
            if path in ("/", "/callback", "/index.html"):
                return self._static(os.path.join(ROOT, "index.html"), "text/html; charset=utf-8", "no-cache")
            if path == "/api/websocket":
                return hacast.session(self)
            if path == "/nest-card.js":
                return hacast.card_js(self)
            if path == "/nestapp":
                # appen på Nest Hub (inuti Home Assistants Cast-mottagare): styra går, ändra konfigurationen inte
                ua = self.headers.get("User-Agent") or ""
                if "CrKey" in ua or "Fuchsia" in ua:
                    _hacast_log("Nest Hub hämtar /nestapp (%s)" % ua[:110])
                return self._static(os.path.join(ROOT, "nestapp.html"), "text/html; charset=utf-8", "no-cache")
            if path == "/api/sp/status":
                return self._json(SPOTIFY.status())
            if path == "/api/sp/api":
                try:
                    sp_path = (q.get("path") or [""])[0]
                    query = {k: v[0] for k, v in q.items() if k != "path"}
                    return self._json(SPOTIFY.read(sp_path, query))
                except PermissionError as e:
                    return self._json({"error": str(e), "login": True}, 401)
                except urllib.error.HTTPError as e:
                    return self._json({"error": "Spotify svarade %s" % e.code}, 502)
                except Exception as e:
                    return self._json({"error": str(e)}, 400)
            if path == "/api/radio":
                try:
                    return self._json(appapi.radio((q.get("q") or [""])[0].strip() or None, (q.get("top") or ["SE"])[0]))
                except Exception as e:
                    return self._json({"error": str(e)}, 502)
            if path == "/api/screenshot":
                jpg, at = appapi.shot_get()
                if q.get("meta"):
                    return self._json({"at": at})
                if not jpg:
                    return self._json({"error": "ingen bild än"}, 404)
                self.send_response(200)
                self.send_header("Content-Type", "image/png" if jpg.startswith(b"\x89PNG") else "image/jpeg")
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Shot-At", str(at))
                self.send_header("Content-Length", str(len(jpg)))
                self.end_headers()
                self.wfile.write(jpg)
                return
            if path == "/api/sonos-rooms":
                return self._json(appapi.rooms_get())
            if path == "/api/chime.wav":
                b = appapi.chime()
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Cache-Control", "public, max-age=86400")
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)
                return
            if path in ("/nest", "/nest.html"):
                # Nest Hub-skärmen (castas dit av hubben): bara visning, ingen inloggning
                self.path = "/nest.html"
                return super().do_GET()
            if path == "/app.webmanifest":
                body = json.dumps({"name": "Blaupunkt", "short_name": "Blaupunkt", "start_url": "/app", "scope": "/",
                                   "display": "standalone", "orientation": "any", "background_color": "#121316", "theme_color": "#121316",
                                   "icons": [{"src": "/assets/app-icon-192.png", "sizes": "192x192", "type": "image/png"},
                                             {"src": "/assets/app-icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"}]}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/manifest+json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if path == "/api/home":
                return self._json(get_home())
            if path == "/api/home-bg":
                if not os.path.isfile(HOME_BG_FILE):
                    return self._json({"error": "ingen bild"}, 404)
                with open(HOME_BG_FILE, "rb") as f:
                    img = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Content-Length", str(len(img)))
                self.end_headers()
                self.wfile.write(img)
                return
            if path in ("/deck", "/deck.html", "/app", "/app-pad", "/hem"):
                if not self.authed():
                    body = LOGIN_PAGE.encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                # /app = appen (app.html); /app-pad = Stream Controller-emulatorn som appen visar under Skärmen
                fn = "app.html" if path == "/app" else "home.html" if path == "/hem" else "deck.html"
                return self._static(os.path.join(ROOT, fn), "text/html; charset=utf-8", "no-cache")
            if path == "/api/auth":
                return self._json({"required": bool(ADMIN_PASSWORD), "ok": self.authed()})
            if path == "/api/deck":
                return self._json(get_deck())
            if path == "/api/scenes":
                return self._json(get_scenes())
            if path == "/api/ambience":
                return self._json(get_ambience())
            if path == "/api/deck/faces":
                want = [h for h in (q.get("h", [""])[0] or "").split(",") if h]
                return self._json(get_deck_faces(want))
            if path == "/api/deck/live":
                return self._json(get_deck_live(int(q.get("ev", ["0"])[0] or 0), int(q.get("seq", ["-1"])[0] or -1), float(q.get("wait", ["0"])[0] or 0)))
            if path == "/api/stream":
                return self.proxy_stream(q.get("url", [""])[0])
            if path == "/api/icy":
                return self.icy(q.get("url", [""])[0])
            if path == "/api/radio":
                return self.radio(q)
            if path == "/api/img":
                return self.img(q.get("url", [""])[0])
            if path == "/api/cover":
                return self.cover(q.get("term", [""])[0])
            if path == "/api/rss":
                return self.rss(q.get("url", [""])[0], rich=q.get("rich", [""])[0] == "1")
            if path == "/api/ogimage":
                return self.ogimage(q.get("url", [""])[0])
            if path == "/api/stops":
                return self.stops(q.get("q", [""])[0])
            if path == "/api/departures":
                return self.departures(q.get("id", [""])[0])
            if path == "/api/trip":
                return self.trip(q.get("from", [""])[0], q.get("to", [""])[0])
            if path == "/api/steps":
                return self.steps()
            if path == "/api/album":
                return self.album(q.get("url", [""])[0])
            if path == "/api/football":
                return self.football(q)
            if path == "/api/hockey":
                return self.hockey(q)
            if path == "/api/send":
                return self.send_cmd(q.get("c", [""])[0])
            if path == "/api/cmd":
                return self.poll_cmd(int(q.get("since", ["0"])[0] or 0), float(q.get("wait", ["0"])[0] or 0))
            if path == "/api/claim":
                return self._json(claim_cmd(int(q.get("id", ["0"])[0] or 0), q.get("who", [""])[0]))
            if path == "/api/state":
                return self._json(load_state())
            if path == "/api/sonos-now":
                return self._json(get_sonos_now())
            if path == "/api/sonos-art":
                return self._sonos_art(q.get("v", [""])[0])
            if path == "/api/clipstate":
                return self._json(CLIP_STATE)
            if path == "/api/svtlatest":
                return self._json(svt_latest(q.get("p", ["rapport"])[0] or "rapport"))
            if path == "/api/highlights":
                return self._json(highlights(q.get("team", ["AIK"])[0] or "AIK", q.get("fresh", [""])[0] == "1"))
            if path == "/api/plex":
                if PLEX_TOKEN:
                    try:
                        return self._json(plex_list())
                    except Exception as e:
                        PLEX_STATE["err"] = str(e)
                        if PLEX_STATE["list"]:
                            return self._json(PLEX_STATE["list"])
                        return self._json({"items": [], "error": "Plex: %s" % e})
                return self._json(PLEX_LIST or {"items": [], "error": "Plex är inte inställt (PLEX_TOKEN saknas på servern)."})
            if path == "/api/plex-img":
                return self._plex_img(q)
            if path == "/api/tv":
                # TV-delen på Nest Hub: ?svt=1 kanalerna, ?libs=1 Plex-biblioteken, ?plex=<nyckel>&sort=&start= titlarna
                try:
                    if q.get("svt"):
                        return self._json({"channels": svt_channels()})
                    if q.get("epg"):
                        return self._json(svt_epg())
                    if q.get("search") is not None:
                        return self._json(svt_search(q.get("search", [""])[0]))
                    if q.get("sport") is not None:
                        d = (q.get("sport", [""])[0] or "").strip()
                        day = d if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) else None
                        res, errs = {"items": []}, []
                        try:
                            res = dict(sport_day(day))
                        except Exception as e:
                            errs.append("tv.nu: %s" % e)
                        try:
                            mk = matchkollen_items(day)
                        except Exception as e:
                            mk, _ = [], errs.append("Matchkollen: %s" % e)
                        res["items"] = sorted(list(res.get("items") or []) + mk, key=lambda x: x.get("at") or 0)
                        if errs and not res["items"]:
                            res["error"] = "; ".join(errs)
                        return self._json(res)
                    if q.get("ondeck"):
                        return self._json(plex_ondeck())
                    if q.get("libs"):
                        return self._json(plex_lib(None))
                    if q.get("meta"):
                        return self._json(plex_meta(q["meta"][0]))
                    if q.get("children"):
                        return self._json(plex_meta(q["children"][0], children=True))
                    if q.get("stream"):
                        return self._json(plex_stream(q["stream"][0], int(float((q.get("offset") or ["0"])[0] or 0))))
                    return self._json(plex_lib((q.get("plex") or [""])[0] or None, (q.get("sort") or ["titleSort"])[0], int((q.get("start") or ["0"])[0] or 0)))
                except Exception as e:
                    return self._json({"error": str(e)}, 200)
            if path == "/api/apk-key":
                auth = self.headers.get("Authorization") or ""
                if not (auth.startswith("Bearer ") and gh_oidc_ok(auth[7:].strip())):
                    return self._json({"error": "nej"}, 403)
                d = _read_json(APK_KEY_FILE, {})
                return self._json(d) if d.get("ks") else self._json({"error": "ingen nyckel"}, 404)
            if path == "/api/buslive":
                try:
                    bus = (load_state().get("settings") or {}).get("bus") or {}
                    if q.get("siri"):
                        # felsökning: SIRI-VM (fordonspositioner i SIRI-format) för Dalatrafik
                        import gzip as _gz
                        with open_url("https://opendata.samtrafiken.se/siri/dt/VehicleMonitoring.xml?key=%s" % secret("SIRI_KEY"), {"Accept-Encoding": "gzip"}, 20) as r:
                            b = r.read(); lm = r.headers.get("Last-Modified")
                        if b[:2] == b"\x1f\x8b": b = _gz.decompress(b)
                        t = b.decode("utf-8", "ignore")
                        rec = re.findall(r"<RecordedAtTime>([^<]+)</RecordedAtTime>", t)
                        acts = t.count("<VehicleActivity")
                        i = t.find("<VehicleActivity")
                        return self._json({"bytes": len(b), "Last-Modified": lm, "activities": acts, "recorded_max": max(rec) if rec else None,
                                           "recorded_min": min(rec) if rec else None, "line11": len(re.findall(r"<LineRef>[^<]*11</LineRef>", t)),
                                           "sample": t[i:i + 1500] if i >= 0 else t[:800]})
                    if q.get("se"):
                        # felsökning: GTFS Sweden 3 (samma bussar, annat flöde hos Samtrafiken)
                        import buslive as _bl, gzip as _gz
                        with open_url("https://opendata.samtrafiken.se/gtfs-rt-sweden/dt/VehiclePositionsSweden.pb?key=%s" % secret("GTFS_SE_RT_KEY"), {"Accept-Encoding": "gzip"}, 15) as r:
                            b = r.read(); lm = r.headers.get("Last-Modified")
                        if b[:2] == b"\x1f\x8b": b = _gz.decompress(b)
                        v = _bl.parse_vehicles(b)
                        ts = sorted(x.get("ts") or 0 for x in v.values())
                        return self._json({"bytes": len(b), "Last-Modified": lm, "vehicles": len(v), "newest_age": round(time.time() - ts[-1]) if ts else None,
                                           "sample": [{"trip": k, "lat": x["lat"], "lon": x["lon"], "age": round(time.time() - (x.get("ts") or 0))} for k, x in list(v.items())[:3]]})
                    if q.get("feed"):
                        # felsökning: hur färskt ett av Samtrafikens flöden för Dalatrafik är
                        fn = q["feed"][0] if q["feed"][0] in ("TripUpdates", "ServiceAlerts", "VehiclePositions") else "TripUpdates"
                        with open_url("https://opendata.samtrafiken.se/gtfs-rt/dt/%s.pb?key=%s" % (fn, secret("GTFS_RT_KEY")), {"Accept-Encoding": "gzip"}, 10) as r:
                            b = r.read()
                            return self._json({"feed": fn, "bytes": len(b), "Last-Modified": r.headers.get("Last-Modified"), "Date": r.headers.get("Date")})
                    if q.get("probe"):
                        buslive().state(bus)
                        return self._json(buslive().probe())
                    r = buslive().state(bus)
                    hm = _read_json(os.path.join(DATA_DIR, "bushome.json"), {})
                    if hm.get("lat"):
                        r["home"] = hm
                    return self._json(r)
                except Exception as e:
                    return self._json({"active": False, "why": "fel: %s" % e})
            if path in ("/api/appshot.png", "/api/appshot.txt"):
                if not self.authed():
                    return self._json({"error": "logga in"}, 401)
                fp = os.path.join(DATA_DIR, path.split("/")[-1])
                if not os.path.exists(fp):
                    return self._json({"error": "ingen"}, 404)
                return self._static(fp, "image/png" if fp.endswith(".png") else "text/plain; charset=utf-8", "no-store")
            if path == "/api/phone-pair":
                # öppnas i telefonens webbläsare (inloggad): ger telefonappen en egen nyckel och skickar tillbaka till appen
                if not self.authed():
                    self.send_response(302); self.send_header("Location", "/app?pair=1"); self.end_headers(); return
                k = _key_new("phone")
                link = "intent://pair?t=%s#Intent;scheme=hemmet;package=nu.retrospelaren.hemmet;end" % k
                html = ("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
                        "<title>Koppla ihop</title><body style='margin:0;background:#16181d;color:#eee;font:18px system-ui;"
                        "display:grid;place-items:center;height:100vh;text-align:center'><div><p>Telefonen kopplas ihop med hemmet.</p>"
                        "<a href='%s' style='display:inline-block;margin-top:14px;padding:16px 26px;border-radius:28px;background:#f0a63a;"
                        "color:#1b1206;font-weight:700;text-decoration:none'>Tillbaka till Hemmet-appen</a></div>"
                        "<script>setTimeout(function(){location.href=%s},300)</script>" % (link, json.dumps(link)))
                b = html.encode()
                self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b); return
            if path == "/api/pc-key":
                # nyckeln till datorns torrentprogram (bara inloggad)
                if not self.authed():
                    return self._json({"error": "logga in"}, 401)
                return self._json({"key": _key_new("pc")})
            if path == "/skicka":
                return self._static(os.path.join(ROOT, "skicka.html"), "text/html; charset=utf-8", "no-cache")
            if path == "/skicka.webmanifest":
                # egen start-adress per vän, så att appen på hemskärmen (även iPhone) minns länken
                k = (q.get("k") or [""])[0]
                g = guest_by_key(k)
                man = {"name": "Skicka till Plex", "short_name": "Till Plex", "start_url": "/skicka?k=" + urllib.parse.quote(k) if g else "/skicka",
                       "scope": "/skicka", "display": "standalone", "background_color": "#14161b", "theme_color": "#14161b",
                       "icons": [{"src": "/assets/skicka-icon.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"}],
                       "share_target": {"action": "/skicka", "method": "GET", "params": {"title": "title", "text": "text", "url": "url"}}}
                b = json.dumps(man, ensure_ascii=False).encode()
                self.send_response(200); self.send_header("Content-Type", "application/manifest+json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b); return
            if path == "/api/guest/me":
                g = guest_by_key(self.headers.get("X-Guest-Key") or (q.get("k") or [""])[0])
                if not g:
                    return self._json({"error": "länken gäller inte längre"}, 403)
                st = torrent_status(by=g["name"])
                return self._json({"name": g["name"], "folders": st["folders"], "pc_online": st["pc_online"], "qb": st["qb"], "slow": st["slow"], "mine": st["items"][:8]})
            if path == "/api/guests":
                if not self.authed():
                    return self._json({"error": "logga in"}, 401)
                st = torrent_status()
                return self._json({"guests": guests(), "recent": st["items"], "pc_online": st["pc_online"], "qb": st["qb"], "slow": st["slow"]})
            if path == "/api/search":
                g = guest_by_key(self.headers.get("X-Guest-Key"))
                if not (g or self.authed() or _key_ok("phone", self.headers.get("X-Hemmet-Key"))):
                    return self._json({"error": "nej"}, 403)
                v = SEARCHES.get((q.get("id") or [""])[0])
                if not v:
                    return self._json({"error": "sökningen finns inte"}, 404)
                if v["state"] == "running" and time.time() - v.get("started", v["at"]) > 60:
                    v.update(state="done", err="datorn svarade inte")
                if v["state"] == "new" and time.time() - v["at"] > 30 and not pc_online():
                    v.update(state="done", err="datorn är avstängd")
                return self._json({"state": v["state"], "results": v["results"], "err": v["err"], "q": v["q"]})
            if path == "/api/torrent/next":
                # datorn hämtar det som väntar (och säger samtidigt att den lever)
                if not _key_ok("pc", self.headers.get("X-Hemmet-Key") or q.get("key", [""])[0]):
                    return self._json({"error": "nej"}, 403)
                with TORRENT_LOCK:
                    qq = torrent_queue()
                    seen = {"at": time.time(), "qb": (q.get("qb") or [""])[0], "slow": (q.get("slow") or [""])[0] == "1"}
                    _write_json(os.path.join(DATA_DIR, "pc-seen.json"), seen)
                    cmds = _read_json(os.path.join(DATA_DIR, "pc-cmds.json"), {}).get("items") or []
                    if cmds:
                        _write_json(os.path.join(DATA_DIR, "pc-cmds.json"), {"items": []})
                    out = []
                    for it in qq:
                        if it.get("state") == "new":
                            o = {"id": it["id"], "name": it.get("name", ""), "magnet": it.get("magnet"), "engine": it.get("engine") or "", "save_path": it.get("save_path") or ""}
                            if it.get("file"):
                                try:
                                    with open(os.path.join(TORRENT_DIR, it["file"]), "rb") as f:
                                        o["torrent"] = base64.b64encode(f.read()).decode()
                                except Exception:
                                    continue
                            out.append(o)
                agent_v = int(((q.get("v") or ["0"])[0] or "0") if ((q.get("v") or ["0"])[0] or "0").isdigit() else 0)
                with SEARCH_LOCK:
                    srch = []
                    for sid, v in SEARCHES.items():
                        if v["state"] == "new":
                            if agent_v < 2:
                                v.update(state="done", err="Programmet på datorn är en äldre version som inte kan söka – kör installera.bat på datorn")
                                continue
                            v["state"] = "running"; v["started"] = time.time()
                            srch.append({"id": sid, "q": v["q"], "cat": v.get("cat", "all")})
                    hurry = any(v["state"] == "running" or time.time() - v["at"] < 60 for v in SEARCHES.values())
                return self._json({"items": out, "cmds": [c for c in cmds if time.time() - c.get("at", 0) < 600],
                                   "searches": srch, "hurry": hurry})
            if path == "/api/torrent/status":
                if not (self.authed() or _key_ok("phone", self.headers.get("X-Hemmet-Key"))):
                    return self._json({"error": "nej"}, 403)
                return self._json(torrent_status())
            if path == "/api/applog":
                if not self.authed():
                    return self._json({"error": "logga in"}, 401)
                return self._json(_read_json(os.path.join(DATA_DIR, "applog.json"), {}).get("items") or [])
            if path == "/api/widget":
                return self._json(get_widget())
            if path == "/app.apk":
                # telefonappen med widgetar (byggs av GitHub Actions från mappen android/)
                self.send_response(302)
                self.send_header("Location", "https://github.com/HansJohan89/retrospelaren/releases/download/hemmet-app/hemmet.apk")
                self.end_headers()
                return
            if path == "/api/tradfri-list":
                return self._json(get_tradfri_list())
            if path in ("/api/hubfiles", "/api/hubfile"):
                # Hubbens programfiler (mappen pi-hub), så att hubben kan uppdatera sig själv
                # (kommandot hub-update). Bara kod; hubbens inställningar finns bara på Pi:n.
                import hashlib
                d = os.path.join(ROOT, "pi-hub")
                ok = lambda n: re.fullmatch(r"[a-z0-9_]+\.py|airplay-setup\.sh", n or "")
                if path == "/api/hubfiles":
                    files = {}
                    for n in sorted(os.listdir(d)) if os.path.isdir(d) else []:
                        if ok(n):
                            with open(os.path.join(d, n), "rb") as f:
                                files[n] = hashlib.sha256(f.read()).hexdigest()
                    return self._json({"files": files})
                n = (q.get("n") or [""])[0]
                if not ok(n) or not os.path.isfile(os.path.join(d, n)):
                    return self._json({"error": "finns inte"}, 404)
                with open(os.path.join(d, n), "rb") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(data)
                return
            if path == "/api/scrcol":
                # Hubben hämtar skärmens färger (Skärmfärg-effekten) när någon lampa följer skärmen
                since = int(q.get("since", ["0"])[0] or 0)
                wait = max(0.0, min(15.0, float(q.get("wait", ["0"])[0] or 0)))
                with SCRCOL_COND:
                    SCRCOL["want"] = time.time()
                    end = time.time() + wait
                    while SCRCOL["seq"] <= since and time.time() < end:
                        SCRCOL_COND.wait(end - time.time())
                    out = {"seq": SCRCOL["seq"], "r": SCRCOL["r"], "age": time.time() - SCRCOL["at"] if SCRCOL["at"] else 1e9}
                return self._json(out)
            if path == "/api/remind":
                return self._json(remind_api({}))
            if path == "/api/ambgrid":
                AMBGRID["want"] = time.time()
                return self._json({"grid": AMBGRID["g"], "age": time.time() - AMBGRID["at"] if AMBGRID["at"] else 1e9})
            if path == "/api/live":
                since = int(q.get("since", ["0"])[0] or 0)
                wait = max(0.0, min(25.0, float(q.get("wait", ["0"])[0] or 0)))
                with LIVE_COND:
                    end = time.time() + wait
                    while LIVE["seq"] <= since and time.time() < end:
                        LIVE_COND.wait(end - time.time())
                    return self._json({"seq": LIVE["seq"]})
            if path == "/api/organ":
                # Hubben följer ljusorgeln på Blaupunkt (ljuslisten följer den när musik spelas)
                since = int(q.get("since", ["0"])[0] or 0)
                wait = max(0.0, min(15.0, float(q.get("wait", ["0"])[0] or 0)))
                with ORGAN_COND:
                    ORGAN["want"] = time.time()
                    end = time.time() + wait
                    while ORGAN["seq"] <= since and time.time() < end:
                        ORGAN_COND.wait(end - time.time())
                    out = {"seq": ORGAN["seq"], "r": ORGAN["r"], "age": time.time() - ORGAN["at"] if ORGAN["at"] else 1e9}
                return self._json(out)
            if path == "/api/screenbeat":
                if q.get("ping"):
                    SCREEN_BEAT["at"] = time.time()
                    try:
                        SCREEN_BEAT["fps"] = int(q.get("fps", ["0"])[0] or 0)
                        SCREEN_BEAT["low"] = q.get("low", ["0"])[0] == "1"
                    except ValueError:
                        pass
                return self._json({"age": time.time() - SCREEN_BEAT["at"] if SCREEN_BEAT["at"] else None,
                                   "fps": SCREEN_BEAT.get("fps"), "low": SCREEN_BEAT.get("low", False)})
            if path == "/api/nestbeat":
                if q.get("ping"):
                    NEST_BEAT["at"] = time.time()
                return self._json({"at": NEST_BEAT["at"], "now": time.time()})
            if path == "/api/input-learn":
                if not self.authed():
                    return self._json({"error": "logga in"}, 401)
                return self._json(INPUT_LEARN)
            if path == "/api/screenlayout":
                return self._json(dict(SCREEN_LAYOUT, age=(time.time() - SCREEN_LAYOUT["at"]) if SCREEN_LAYOUT.get("at") else None))
            if path == "/api/hublog":
                if not self.authed():
                    return self._json({"error": "inloggning krävs"}, 401)
                return self._json({"lines": HUB_LOG[-300:]})
            if path == "/api/ping":
                return self._json({"ok": True})
            if path == "/api/version":
                return self._json({"v": page_version()})
            if path == "/api/logo":
                f = next((n for n in ("dalatrafik-logo.svg", "dalatrafik-logo.png") if os.path.isfile(os.path.join(ROOT, "assets", n))), None)
                return self._json({"url": "/assets/" + f if f else ""})
            if path.startswith("/api/tile/"):
                return self.map_tile(path[len("/api/tile/"):])
            if path.startswith("/assets/ph/"):
                return self.ph_asset(path[len("/assets/ph/"):])
            if path.startswith("/assets/"):
                return self.asset(path[len("/assets/"):])
            # Inga andra filer serveras: nyckelfiler och källkod ska inte gå att hämta.
            return self._json({"error": "hittades inte"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def map_tile(self, rest):
        """Kartbilder till bussidan: OpenStreetMaps vanliga karta (ingen nyckel), via servern och sparade
        på volymen, så att varje bild bara hämtas en gång från OSM (enligt deras regler för användning).
        Med tema (nest/bp) färgas bilden om här till appens stil, så att Nest Hub slipper filter."""
        m = re.fullmatch(r"(?:(nest|bp)/)?(\d{1,2})/(\d{1,7})/(\d{1,7})\.png", rest)
        if not m or not (5 <= int(m.group(2)) <= 18):
            return self._json({"error": "ogiltig"}, 400)
        theme, z, x, y = m.groups()
        fp = os.path.join(DATA_DIR, "tiles", z, x, y + ".png")
        data = None
        if os.path.isfile(fp) and time.time() - os.path.getmtime(fp) < 60 * 86400:
            with open(fp, "rb") as f:
                data = f.read()
        if data is None:
            try:
                with open_url("https://tile.openstreetmap.org/%s/%s/%s.png" % (z, x, y), {"User-Agent": "Retrospelaren-hemskarm/1.0 (privat, Falun)"}, 15) as r:
                    data = r.read()
                os.makedirs(os.path.dirname(fp), exist_ok=True)
                with open(fp + ".tmp", "wb") as f:
                    f.write(data)
                os.replace(fp + ".tmp", fp)
                for t in ("nest", "bp"):            # gamla omfärgade kopior gäller inte längre
                    try: os.remove(fp[:-4] + "." + t + ".png")
                    except OSError: pass
            except Exception as e:
                if os.path.isfile(fp):
                    with open(fp, "rb") as f:
                        data = f.read()
                else:
                    return self._json({"error": "kartbilden kunde inte hämtas: %s" % e}, 502)
        if theme:
            sp = fp[:-4] + "." + theme + ".png"
            if os.path.isfile(sp) and os.path.getmtime(sp) >= os.path.getmtime(fp) and os.path.getmtime(sp) >= TILE_STYLE_AT:
                with open(sp, "rb") as f:
                    data = f.read()
            else:
                try:
                    data = stylize_tile(data, theme)
                    with open(sp + ".tmp", "wb") as f:
                        f.write(data)
                    os.replace(sp + ".tmp", sp)
                except Exception as e:
                    print("kartbild: kunde inte färga om: %s" % e)
        self.send_response(200)
        self.send_header("Content-Type", "image/png")
        self.send_header("Cache-Control", "public, max-age=604800")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/auth/token":
            n = int(self.headers.get("Content-Length") or 0)
            return hacast.token(self, self.rfile.read(n) if 0 < n < 8192 else b"")
        if path == "/api/sp/proxy":
            n = int(self.headers.get("Content-Length") or 0)
            try:
                d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 65536 else {}
                code, data = SPOTIFY.proxy(d.get("path"), d.get("method"), d.get("body"))
            except Exception as e:
                code, data = 502, {"error": str(e)}
            return self._json({"status": code, "data": data})
        if path == "/api/appshot":
            # Provkörningen i GitHub (emulatorn) lämnar en skärmbild och sin logg här; samma OIDC-kontroll som nyckeln
            auth = self.headers.get("Authorization") or ""
            if not (auth.startswith("Bearer ") and gh_oidc_ok(auth[7:].strip())):
                return self._json({"error": "nej"}, 403)
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n < 8_000_000:
                return self._json({"error": "storlek"}, 400)
            name = "appshot.png" if (self.headers.get("Content-Type") or "").startswith("image/") else "appshot.txt"
            with open(os.path.join(DATA_DIR, name), "wb") as f:
                f.write(self.rfile.read(n))
            return self._json({"ok": True})
        if path == "/api/torrent":
            # från telefonappen: {"magnet": "..."} eller {"torrent": base64, "name": "..."}
            if not _key_ok("phone", self.headers.get("X-Hemmet-Key")):
                return self._json({"error": "telefonen är inte ihopkopplad"}, 403)
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n < 15_000_000:
                return self._json({"error": "för stor"}, 400)
            try:
                d = json.loads(self.rfile.read(n))
            except Exception:
                return self._json({"error": "fel format"}, 400)
            it, err = torrent_add(d, "Mikael")
            if err:
                return self._json({"error": err}, 400)
            seen = _read_json(os.path.join(DATA_DIR, "pc-seen.json"), {}).get("at", 0)
            return self._json({"ok": True, "id": it["id"], "pc_online": time.time() - seen < 90})
        if path == "/api/guest/torrent":
            # från en Plex-vän (sidan /skicka med egen länk)
            g = guest_by_key(self.headers.get("X-Guest-Key"))
            if not g:
                return self._json({"error": "länken gäller inte längre"}, 403)
            recent = [it for it in torrent_queue() if it.get("by") == g["name"] and time.time() - it.get("at", 0) < 86400]
            if len(recent) >= 25:
                return self._json({"error": "max 25 om dagen"}, 429)
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n < 15_000_000:
                return self._json({"error": "för stor"}, 400)
            try:
                d = json.loads(self.rfile.read(n))
            except Exception:
                return self._json({"error": "fel format"}, 400)
            it, err = torrent_add(d, g["name"])
            if err:
                return self._json({"error": err}, 400)
            return self._json({"ok": True, "id": it["id"], "pc_online": pc_online()})
        if path == "/api/guests":
            # Mikael: lägg till eller ta bort en Plex-vän
            if not self.authed():
                return self._json({"error": "logga in"}, 401)
            n = int(self.headers.get("Content-Length") or 0)
            d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 10000 else {}
            gl = guests()
            if d.get("remove"):
                gl = [g for g in gl if g.get("key") != d["remove"]]
            elif str(d.get("name") or "").strip():
                import secrets as _sec
                gl.append({"name": str(d["name"]).strip()[:40], "key": _sec.token_urlsafe(18), "at": time.time()})
            _write_json(GUESTS_FILE, {"items": gl})
            return self._json({"ok": True})
        if path == "/api/torrent/progress":
            # från datorn: hur långt nedladdningarna kommit {"items": [{"id", "progress", "eta", "speed", "state", "size"}]}
            if not _key_ok("pc", self.headers.get("X-Hemmet-Key")):
                return self._json({"error": "nej"}, 403)
            n = int(self.headers.get("Content-Length") or 0)
            d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 200000 else {}
            by_id = {str(x.get("id")): x for x in (d.get("items") or []) if isinstance(x, dict)}
            with TORRENT_LOCK:
                qq = torrent_queue()
                for it in qq:
                    x = by_id.get(it["id"])
                    if x:
                        it["progress"] = round(float(x.get("progress") or 0), 4)
                        it["eta"] = int(x.get("eta") or 0); it["speed"] = int(x.get("speed") or 0)
                        it["dl_state"] = str(x.get("state") or "")[:30]; it["size"] = int(x.get("size") or 0)
                        if x.get("name") and not it.get("name"): it["name"] = str(x["name"])[:200]
                torrent_save(qq)
            return self._json({"ok": True})
        if path == "/api/torrent/clear":
            # Mikael: rensa listan från klara, misslyckade och gamla (det som väntar eller laddas ner ligger kvar)
            if not self.authed():
                return self._json({"error": "logga in"}, 401)
            with TORRENT_LOCK:
                qq = [it for it in torrent_queue() if it.get("state") == "new" or
                      (it.get("state") == "added" and it.get("progress") is not None and it["progress"] < 1 and not str(it.get("dl_state", "")).endswith("UP"))]
                torrent_save(qq)
            return self._json({"ok": True})
        if path == "/api/qb":
            # stäng av eller starta qBittorrent på datorn: {"cmd": "stop"|"start"} (Mikael inloggad, eller hans telefonapp)
            g = guest_by_key(self.headers.get("X-Guest-Key"))
            if not (self.authed() or _key_ok("phone", self.headers.get("X-Hemmet-Key")) or g):
                return self._json({"error": "nej"}, 403)
            n = int(self.headers.get("Content-Length") or 0)
            d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 1000 else {}
            if g and not (self.authed() or _key_ok("phone", self.headers.get("X-Hemmet-Key"))) and d.get("cmd") != "stop":
                return self._json({"error": "gäster kan bara stänga av"}, 403)
            if g:
                print("Nedladdningar: %s bad om %s" % (g["name"], d.get("cmd")), flush=True)
            if d.get("cmd") not in ("stop", "start", "pause", "resume"):
                return self._json({"error": "okänt"}, 400)
            pc_cmd(d["cmd"])
            return self._json({"ok": True, "pc_online": pc_online()})
        if path == "/api/search":
            g = guest_by_key(self.headers.get("X-Guest-Key"))
            if not (g or self.authed() or _key_ok("phone", self.headers.get("X-Hemmet-Key"))):
                return self._json({"error": "nej"}, 403)
            n = int(self.headers.get("Content-Length") or 0)
            d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 2000 else {}
            qq = str(d.get("q") or "").strip()
            if len(qq) < 2:
                return self._json({"error": "skriv minst två tecken"}, 400)
            sid, err = search_new(qq, g["name"] if g else "Mikael", str(d.get("cat") or "all"))
            if err:
                return self._json({"error": err}, 429)
            return self._json({"id": sid, "pc_online": pc_online()})
        if path == "/api/torrent/web":
            # Mikael i appen (inloggad): lägg till från sökningen
            if not self.authed():
                return self._json({"error": "logga in"}, 401)
            n = int(self.headers.get("Content-Length") or 0)
            d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 20000 else {}
            it, err = torrent_add(d, "Mikael")
            if err:
                return self._json({"error": err}, 400)
            return self._json({"ok": True, "id": it["id"], "pc_online": pc_online()})
        if path == "/api/search/result":
            # från datorn: {"id", "results": [...], "err"}
            if not _key_ok("pc", self.headers.get("X-Hemmet-Key")):
                return self._json({"error": "nej"}, 403)
            n = int(self.headers.get("Content-Length") or 0)
            d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 2_000_000 else {}
            with SEARCH_LOCK:
                v = SEARCHES.get(str(d.get("id")))
                if v:
                    res = []
                    for r in (d.get("results") or [])[:60]:
                        if isinstance(r, dict) and r.get("link"):
                            res.append({"name": str(r.get("name") or "")[:200], "size": int(r.get("size") or 0),
                                        "seeds": int(r.get("seeds") or 0), "site": str(r.get("site") or "")[:60],
                                        "link": str(r.get("link"))[:4000], "engine": str(r.get("engine") or "")[:40]})
                    v.update(state="done", results=res, err=str(d.get("err") or "")[:200])
            return self._json({"ok": True})
        if path == "/api/torrent/done":
            # från datorn: {"id": "...", "ok": true/false, "err": "..."}
            if not _key_ok("pc", self.headers.get("X-Hemmet-Key")):
                return self._json({"error": "nej"}, 403)
            n = int(self.headers.get("Content-Length") or 0)
            d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 10000 else {}
            with TORRENT_LOCK:
                qq = torrent_queue()
                for it in qq:
                    if it["id"] == d.get("id"):
                        it["state"] = "added" if d.get("ok") else "error"
                        it["done_at"] = time.time()
                        if d.get("err"): it["err"] = str(d["err"])[:300]
                        if it.get("file"):
                            try: os.remove(os.path.join(TORRENT_DIR, it["file"]))
                            except Exception: pass
                torrent_save(qq)
            return self._json({"ok": True})
        if path == "/api/applog":
            # Telefonappen skickar sina krascher hit (felsökning); bara text, högst 20 sparas
            n = int(self.headers.get("Content-Length") or 0)
            t = self.rfile.read(n).decode("utf-8", "replace")[:12000] if 0 < n < 65536 else ""
            if t:
                fp = os.path.join(DATA_DIR, "applog.json")
                log = list(_read_json(fp, {}).get("items") or [])[-19:] + [{"at": time.time(), "text": t}]
                _write_json(fp, {"items": log})
            return self._json({"ok": True})
        if path == "/api/bushome":
            # Mitt hus på busskartan (tryck länge på kartan på Nest Hub): bara en position
            n = int(self.headers.get("Content-Length") or 0)
            try:
                d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 512 else {}
                lat, lon = float(d["lat"]), float(d["lon"])
                if not (55 < lat < 70 and 10 < lon < 25):
                    raise ValueError("utanför Sverige")
            except (ValueError, KeyError, TypeError) as e:
                return self._json({"error": "ogiltig position: %s" % e}, 400)
            _write_json(os.path.join(DATA_DIR, "bushome.json"), {"lat": round(lat, 6), "lon": round(lon, 6)})
            return self._json({"ok": True})
        if path == "/api/apk-key":
            # första bygget skapar nyckeln och lämnar den här (samma OIDC-kontroll); skrivs aldrig över
            n = int(self.headers.get("Content-Length") or 0)
            auth = self.headers.get("Authorization") or ""
            if not (auth.startswith("Bearer ") and gh_oidc_ok(auth[7:].strip())):
                return self._json({"error": "nej"}, 403)
            d = json.loads(self.rfile.read(n) or b"{}") if 0 < n < 65536 else {}
            if _read_json(APK_KEY_FILE, {}).get("ks"):
                return self._json({"error": "finns redan"}, 409)
            if not (isinstance(d.get("ks"), str) and isinstance(d.get("pw"), str)):
                return self._json({"error": "ogiltig"}, 400)
            os.makedirs(DATA_DIR, exist_ok=True)
            _write_json(APK_KEY_FILE, {"ks": d["ks"], "pw": d["pw"], "alias": d.get("alias") or "hemmet"})
            return self._json({"ok": True})
        if path == "/api/home-bg":
            # planritningens bakgrundsbild (en inskannad ritning att rita av), redan förminskad i webbläsaren
            n = int(self.headers.get("Content-Length") or 0)
            if not self.authed():
                return self._json({"error": "inloggning krävs"}, 401)
            if not 0 < n < 4 * 1024 * 1024:
                return self._json({"error": "fel storlek"}, 400)
            img = self.rfile.read(n)
            if img[:3] != b"\xff\xd8\xff":
                return self._json({"error": "inte en jpeg-bild"}, 400)
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(HOME_BG_FILE + ".tmp", "wb") as f:
                f.write(img)
            os.replace(HOME_BG_FILE + ".tmp", HOME_BG_FILE)
            return self._json({"ok": True})
        if path == "/api/home":
            n = int(self.headers.get("Content-Length") or 0)
            if not self.authed():
                return self._json({"error": "inloggning krävs"}, 401)
            try:
                data = json.loads(self.rfile.read(n).decode("utf-8")) if 0 < n < 512 * 1024 else {}
            except ValueError:
                data = {}
            return self._json(save_home(data if isinstance(data, dict) else {}))
        if path == "/api/screenshot":
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n < 3 * 1024 * 1024:
                return self._json({"error": "fel storlek"}, 400)
            try:
                appapi.shot_put(self.rfile.read(n))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            return self._json({"ok": True})
        if path in ("/api/sp/connect", "/api/sp/logout", "/api/sp/like", "/api/sonos-rooms", "/api/deck-patch", "/api/ambience"):
            try:
                n = int(self.headers.get("Content-Length") or 0)
                data = json.loads(self.rfile.read(n).decode("utf-8")) if 0 < n < 256 * 1024 else {}
            except ValueError:
                data = {}
            if path == "/api/sonos-rooms":
                if appapi.rooms_put(data):
                    live_bump()
                return self._json({"ok": True})
            if not self.authed():
                return self._json({"error": "inloggning krävs"}, 401)
            if path == "/api/deck-patch":
                return self._json(patch_deck(data))
            if path == "/api/ambience":
                return self._json(set_ambience(data))
            try:
                if path == "/api/sp/connect":
                    return self._json(SPOTIFY.connect(str(data.get("code") or ""), str(data.get("verifier") or ""),
                                                      str(data.get("redirect") or ""), str(data.get("clientId") or "") or None))
                if path == "/api/sp/logout":
                    SPOTIFY.logout()
                    return self._json({"ok": True})
                return self._json(SPOTIFY.like(str(data.get("id") or ""), bool(data.get("on"))))
            except urllib.error.HTTPError as e:
                return self._json({"error": "Spotify svarade %s: %s" % (e.code, e.read()[:200].decode("utf-8", "replace"))}, 502)
            except Exception as e:
                return self._json({"error": str(e)}, 400)
        if path not in ("/api/input-learn", "/api/screenlayout", "/api/sched-toggle", "/api/scrcol", "/api/organ", "/api/remind", "/api/ambgrid", "/api/gamepad-map", "/api/hublog", "/api/clipstate", "/api/login", "/api/state", "/api/sonos-now", "/api/tradfri-list", "/api/deck", "/api/deck/live", "/api/sonos-art", "/api/plex"):
            return self._json({"error": "hittades inte"}, 404)
        limit = DECK_MAX_BYTES if path == "/api/deck" else 2500 * 1024 if path == "/api/sonos-art" else 512 * 1024
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > limit:
                return self._json({"error": "fel storlek"}, 400)
            data = json.loads(self.rfile.read(n).decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("inte ett objekt")
        except Exception as e:
            return self._json({"error": "ogiltig data: %s" % e}, 400)
        if path == "/api/login":
            return self.login(data)
        if path == "/api/gamepad-map":
            # Inlärningen på Nest Hub sparar vilken knapp som är vilken. Bara handkontrollens egna
            # funktioner (gp:…) går att sätta härifrån, så sidan behöver ingen inloggning.
            m = data.get("map") if isinstance(data.get("map"), dict) else {}
            clean = {str(k)[:40]: str(v) for k, v in m.items() if re.fullmatch(r"[A-Z0-9_]+[+-]?", str(k)[:40]) and re.fullmatch(r"gp:[a-z+-]+|", str(v))}
            _deck_load()
            with DECK_LOCK:
                deck = dict(DECK_CACHE["deck"] or {})
                gp = dict(deck.get("gamepad") or {})
                gm = dict(gp.get("map") or {})
                if data.get("replace"):
                    gm = {}
                    gp["learned"] = True
                gm.update(clean)
                gp["map"] = gm
                deck["gamepad"] = gp
                DECK_CACHE["rev"] += 1
                DECK_CACHE["deck"] = deck
                DECK_LIVE["seq"] += 1
                DECK_COND.notify_all()
                _write_json(DECK_FILE, {"rev": DECK_CACHE["rev"], "deck": deck})
            return self._json({"ok": True, "n": len(clean)})
        if path == "/api/sched-toggle":
            # Nest Hub slår på/av en scen på tid eller ett larm (bara på/av, inget annat går att ändra härifrån)
            kind = "alarms" if data.get("kind") == "alarm" else "schedules"
            sid, on = str(data.get("id") or ""), bool(data.get("on"))
            _deck_load()
            with DECK_LOCK:
                deck = dict(DECK_CACHE["deck"] or {})
                lst = [dict(x) for x in (deck.get(kind) or []) if isinstance(x, dict)]
                hit = next((x for x in lst if str(x.get("id")) == sid), None)
                if hit is None:
                    return self._json({"error": "finns inte"}, 404)
                hit["on"] = on
                deck[kind] = lst
                DECK_CACHE["rev"] += 1
                DECK_CACHE["deck"] = deck
                DECK_LIVE["seq"] += 1
                DECK_COND.notify_all()
                _write_json(DECK_FILE, {"rev": DECK_CACHE["rev"], "deck": deck})
            return self._json({"ok": True})
        if path == "/api/scrcol":
            # Spelaren på Blaupunkt (eller Nest Hub) skickar bildens färger; svaret säger om hubben vill ha dem
            r = data.get("r") if isinstance(data.get("r"), dict) else {}
            clean = {}
            for k in ("all", "left", "right", "top", "bottom", "center"):
                v = r.get(k)
                if isinstance(v, list) and 4 <= len(v) <= 5 and all(isinstance(x, (int, float)) for x in v):
                    clean[k] = [float(x) for x in v]
            g = r.get("grid")
            if isinstance(g, str) and len(g) == 2304 and re.fullmatch(r"[A-Za-z0-9+/=]+", g):
                clean["grid"] = g                      # 32x18 rgb i base64 (Ambience)
            with SCRCOL_COND:
                if clean:
                    SCRCOL.update(seq=SCRCOL["seq"] + 1, r=clean, at=time.time())
                    SCRCOL_COND.notify_all()
                want = time.time() - SCRCOL["want"] < 20
            return self._json({"want": want})
        if path == "/api/organ":
            # Blaupunkt-spelaren skickar ljusorgelns nivå och färger medan musik spelas
            r = data.get("r") if isinstance(data.get("r"), dict) else {}
            clean = {}
            if r.get("stop"):
                clean["stop"] = True
            else:
                for k in ("lv", "beat"):
                    if isinstance(r.get(k), (int, float)):
                        clean[k] = max(0.0, min(1.0, float(r[k])))
                cols = r.get("cols")
                if isinstance(cols, list) and 1 <= len(cols) <= 4 and all(isinstance(c, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", c) for c in cols):
                    clean["cols"] = cols
                clean["fake"] = bool(r.get("fake"))
            with ORGAN_COND:
                if clean:
                    ORGAN.update(seq=ORGAN["seq"] + 1, r=clean, at=time.time())
                    ORGAN_COND.notify_all()
                want = time.time() - ORGAN["want"] < 20
            return self._json({"want": want})
        if path == "/api/input-learn":
            INPUT_LEARN.clear()      # från hubben (som andra hubbmeddelanden utan inloggning); bara ett kvitto åt appen
            INPUT_LEARN.update({"at": time.time(), "key": str(data.get("key") or "")[:80], "event": str(data.get("event") or "")[:60],
                                "name": str(data.get("name") or "")[:80], "groups": [str(g)[:40] for g in (data.get("groups") or [])[:6]],
                                "also": [{"key": str(a.get("key"))[:80], "name": str(a.get("name"))[:80]} for a in (data.get("also") or [])[:6] if isinstance(a, dict)]})
            return self._json({"ok": True})
        if path == "/api/screenlayout":
            # Blaupunkt-skärmen berättar vilken sida den visar och var delarna sitter (andelar av skärmen)
            parts = []
            for x in (data.get("parts") or [])[:40]:
                if isinstance(x, dict) and re.fullmatch(r"[a-zA-Z0-9_-]{1,24}", str(x.get("k") or "")):
                    try:
                        parts.append({"k": x["k"], "x": round(float(x["x"]), 4), "y": round(float(x["y"]), 4),
                                      "w": round(float(x["w"]), 4), "h": round(float(x["h"]), 4)})
                    except (KeyError, TypeError, ValueError):
                        pass
            fit = data.get("fit") if isinstance(data.get("fit"), dict) else {}
            SCREEN_LAYOUT.clear()
            try:
                vw, vh = int(data.get("vw") or 0), int(data.get("vh") or 0)
            except (TypeError, ValueError):
                vw = vh = 0
            SCREEN_LAYOUT.update({"page": str(data.get("page") or "")[:20], "parts": parts, "at": time.time(),
                                  "vw": vw if 200 < vw < 8000 else 0, "vh": vh if 200 < vh < 8000 else 0,
                                  "fit": {str(k)[:20]: v for k, v in list(fit.items())[:10] if isinstance(v, (int, float, bool, str))}})
            return self._json({"ok": True})
        if path == "/api/hublog":
            # Hubbens och skärmens logg (det viktiga): skrivs ut här så att den syns i Railways logg
            lines = data.get("lines") if isinstance(data.get("lines"), list) else []
            src = str(data.get("src") or "hubb")[:12]
            for ln in lines[:80]:
                ln = str(ln)[:400]
                HUB_LOG.append("%s: %s" % (src, ln))
                print("[%s] %s" % (src, ln), flush=True)
            del HUB_LOG[:-400]
            return self._json({"ok": True})
        if path == "/api/clipstate":
            CLIP_STATE.clear()
            CLIP_STATE.update({k: data.get(k) for k in ("cid", "state", "msg", "at")})
            return self._json({"ok": True})
        if path == "/api/sonos-now":
            return self._json(set_sonos_now(data))
        if path == "/api/sonos-art":
            return self._json(set_sonos_art(data))
        if path == "/api/plex":
            if isinstance(data.get("items"), list) and len(data["items"]) <= 200:
                PLEX_LIST.clear(); PLEX_LIST.update({"items": data["items"], "total": data.get("total"), "at": time.time()})
            return self._json({"ok": True})
        if path == "/api/remind":
            return self._json(remind_api(data))
        if path == "/api/ambgrid":
            g = data.get("grid")
            if isinstance(g, str) and len(g) == 2304 and re.fullmatch(r"[A-Za-z0-9+/=]+", g):
                AMBGRID.update(g=g, at=time.time())
            return self._json({"want": time.time() - AMBGRID["want"] < 10})
        if path == "/api/tradfri-list":
            out = set_tradfri_list(data)
            if set(data) - {"health", "gamepad"}:
                live_bump()
            return self._json(out)
        if path == "/api/deck":
            if not self.authed():
                return self._json({"error": "inloggning krävs"}, 401)
            return self._json(save_deck(data))
        if path == "/api/deck/live":
            return self._json(patch_deck_live(data))
        if not self.authed() and ("settings" in data or "settingsPatch" in data):
            # bara den som loggat in får ändra inställningarna (t.ex. skärmen i skåpet läser bara)
            data = {k: v for k, v in data.items() if k not in ("settings", "settingsPatch")}
            if not data:
                return self._json({"error": "inloggning krävs"}, 401)
        return self._json(save_state(data))

    def _plex_img(self, q):
        """Omslag från Plex, hämtade av servern (så att token aldrig hamnar i webbläsaren)."""
        p = q.get("p", [""])[0]
        if not PLEX_TOKEN or not p.startswith("/library/"):
            return self._json({"error": "hittades inte"}, 404)
        try:
            w = max(50, min(1920, int(q.get("w", ["400"])[0]))); h = max(50, min(1920, int(q.get("h", ["600"])[0])))
            url = plex_base() + "/photo/:/transcode?" + urllib.parse.urlencode({"url": p, "width": w, "height": h, "minSize": 1, "upscale": 1})
            with _plex_open(url, timeout=15, accept="image/*") as r:
                data, ctype = r.read(3000000), (r.headers.get("Content-Type") or "image/jpeg").split(";")[0]
        except Exception as e:
            return self._json({"error": str(e)}, 502)
        self.send_response(200)
        self.send_header("Content-Type", ctype if ctype.startswith("image/") else "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "public, max-age=604800")
        self.end_headers()
        self.wfile.write(data)

    def _sonos_art(self, v):
        with SONOS_ART_LOCK:
            item = SONOS_ART.get(v)
        if not item:
            return self._json({"error": "hittades inte"}, 404)
        self.send_response(200)
        self.send_header("Content-Type", item[0])
        self.send_header("Content-Length", str(len(item[1])))
        self.send_header("Cache-Control", "public, max-age=86400")
        self.end_headers()
        self.wfile.write(item[1])

    def asset(self, name):
        """Bilder i mappen assets (t.ex. Dalatrafiks logotyp). Bara enkla filnamn och bildformat."""
        import re
        types = {".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
                 ".html": "text/html; charset=utf-8",       # html: bara testsidor som ligger i förrådet
                 ".js": "application/javascript; charset=utf-8", ".glb": "model/gltf-binary", ".txt": "text/plain; charset=utf-8", ".json": "application/json; charset=utf-8"}
        ext = os.path.splitext(name)[1].lower()
        if not re.fullmatch(r"(hem/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*", name) or ext not in types:
            return self._json({"error": "hittades inte"}, 404)
        fp = os.path.join(ROOT, "assets", name)
        if not os.path.isfile(fp):
            return self._json({"error": "hittades inte"}, 404)
        # 3D-möblerna och golven i hem/ ändras aldrig (nya får nya namn): får sparas en vecka.
        # Skript med versionsnummer i adressen (?v=…) byts ut genom att numret ändras: får också sparas.
        versioned = "?v=" in (self.path or "") or "&v=" in (self.path or "")
        if (name.startswith("hem/") and ext in (".glb", ".jpg")) or name.startswith("maplibre-gl-4") or versioned:
            cc = "public, max-age=2592000"
        else:
            cc = "no-cache"                     # frågar varje gång, men oförändrad fil ger bara 304
        return self._static(fp, types[ext], cc)

    # --- detaljerade möbler från Poly Haven (CC0), hämtas första gången och sparas på volymen ---
    def ph_asset(self, rest):
        m = re.fullmatch(r"([A-Za-z0-9_]+)/((?:textures/)?[A-Za-z0-9_.-]+)", rest)
        if not m or m.group(1) not in PH_MODELS or ".." in rest:
            return self._json({"error": "hittades inte"}, 404)
        pid, rel = m.group(1), m.group(2)
        try:
            d = ph_fetch(pid)
        except Exception as e:
            return self._json({"error": "kunde inte hämta: %s" % e}, 502)
        fp = os.path.join(d, rel)
        if not os.path.isfile(fp):
            return self._json({"error": "hittades inte"}, 404)
        ext = os.path.splitext(fp)[1].lower()
        ctype = {".gltf": "model/gltf+json", ".bin": "application/octet-stream", ".jpg": "image/jpeg", ".png": "image/png"}.get(ext, "application/octet-stream")
        with open(fp, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "public, max-age=2592000")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    # --- radioström med CORS ---
    def proxy_stream(self, url):
        if not url.startswith(("http://", "https://")):
            return self._json({"error": "ogiltig url"}, 400)
        try:
            upstream = open_url(url, timeout=12)
        except Exception as e:
            return self._json({"error": str(e)}, 502)
        ctype = (upstream.headers.get("Content-Type") or "audio/mpeg").lower()
        if "mpegurl" in ctype or "x-scpls" in ctype or url.lower().endswith((".m3u", ".pls", ".m3u8")):
            # Spellistor: plocka första ljudlänken och följ den.
            text = upstream.read(65536).decode("utf-8", "ignore")
            upstream.close()
            for line in text.splitlines():
                line = line.strip()
                if line.lower().startswith("file") and "=" in line:
                    line = line.split("=", 1)[1].strip()
                if line.startswith(("http://", "https://")) and not line.endswith(".m3u8"):
                    return self.proxy_stream(line)
            return self._json({"error": "spellistan saknar ljudlänk (HLS stöds inte)"}, 415)
        if not (ctype.startswith(("audio/", "application/ogg", "application/octet-stream", "video/mp2t"))):
            upstream.close()
            return self._json({"error": f"inte en ljudström ({ctype})"}, 415)
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            while True:
                chunk = upstream.read(8192)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, socket.timeout, OSError):
            pass
        finally:
            upstream.close()
            self.close_connection = True

    def icy(self, url):
        if not url.startswith(("http://", "https://")):
            return self._json({"error": "ogiltig url"}, 400)
        try:
            return self._json(read_icy_title(url))
        except Exception as e:
            return self._json({"error": str(e), "title": None}, 200)

    def radio(self, q):
        params = {
            "hidebroken": "true",
            "order": "clickcount",
            "reverse": "true",
            "limit": q.get("limit", ["40"])[0],
        }
        for key in ("tag", "name", "country", "countrycode", "tagList"):
            if key in q and q[key][0]:
                params[key] = q[key][0]
        qs = urllib.parse.urlencode(params)
        last = None
        for base in RADIO_MIRRORS:
            try:
                with open_url(f"{base}/json/stations/search?{qs}", timeout=8) as r:
                    data = json.loads(r.read().decode("utf-8"))
                out = []
                seen = set()
                for s in data:
                    u = s.get("url_resolved") or s.get("url")
                    if not u or u in seen or u.endswith(".m3u8") or s.get("hls") == 1:
                        continue
                    seen.add(u)
                    out.append({
                        "id": s.get("stationuuid"),
                        "name": (s.get("name") or "").strip(),
                        "url": u,
                        "favicon": s.get("favicon") or "",
                        "tags": s.get("tags") or "",
                        "country": s.get("countrycode") or "",
                        "codec": s.get("codec") or "",
                        "bitrate": s.get("bitrate") or 0,
                    })
                return self._json(out)
            except Exception as e:
                last = e
        return self._json({"error": f"radio-browser svarar inte: {last}"}, 502)

    def cover(self, term):
        """Omslag, album och år för en radiolåt via iTunes sök-API."""
        term = term.strip()
        if not term:
            return self._json({})
        qs = urllib.parse.urlencode({"term": term, "entity": "song", "limit": 5, "country": "SE"})
        try:
            with open_url(f"https://itunes.apple.com/search?{qs}", timeout=8) as r:
                res = json.loads(r.read().decode("utf-8")).get("results") or []
        except Exception as e:
            return self._json({"error": str(e)})
        import re
        STOP = {"the", "and", "och", "feat", "ft", "with", "med", "de", "la", "le"}
        words = lambda x: [w for w in re.split(r"[^a-z0-9åäöéü]+", re.sub(r"\(.*?\)|\[.*?\]", " ", (x or "").lower())) if len(w) > 1 and w not in STOP]
        tw = set(words(term))
        def hit(x):
            w = words(x)
            return bool(w) and sum(1 for v in w if v in tw) / len(w) >= 0.6
        s = next((r for r in res if hit(r.get("artistName")) and hit(r.get("trackName"))), None)
        if not s:
            return self._json({})
        art = (s.get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
        return self._json({
            "cover": art,
            "album": s.get("collectionName") or "",
            "year": (s.get("releaseDate") or "")[:4],
            "artist": s.get("artistName") or "",
            "title": s.get("trackName") or "",
        })

    def rss(self, url, rich=False):
        """Rubriker, ingress, länk och bild ur ett RSS- eller Atom-flöde, som JSON."""
        import re
        import html
        import xml.etree.ElementTree as ET
        from email.utils import parsedate_to_datetime
        if not url.startswith(("http://", "https://")):
            return self._json({"error": "ogiltig url"}, 400)
        try:
            with open_url(url, {"User-Agent": BROWSER_UA, "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5"}, timeout=10) as r:
                raw = r.read(3 * 1024 * 1024)
            root = ET.fromstring(raw)
        except Exception as e:
            return self._json({"error": str(e)}, 502)

        def local(tag):
            return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""

        def child(el, *names):
            for c in el:
                if local(c.tag) in names and (c.text or "").strip():
                    return c.text.strip()
            return ""

        def clean(s):
            s = html.unescape(re.sub(r"<[^>]+>", " ", s or ""))
            return re.sub(r"\s+", " ", s).strip()

        def image(el):
            for c in el.iter():
                n, a = local(c.tag), c.attrib
                if n == "enclosure" and a.get("url") and a.get("type", "image").startswith("image"):
                    return a["url"]
                if n in ("content", "thumbnail") and a.get("url") and (a.get("medium") == "image" or a.get("type", "image").startswith("image")):
                    return a["url"]
            for c in el.iter():
                m = re.search(r'<img[^>]+src="([^"]+)"', c.text or "")
                if m:
                    return html.unescape(m.group(1))
            return ""

        def link(el):
            for c in el:
                if local(c.tag) == "link":
                    if (c.text or "").strip():
                        return c.text.strip()
                    if c.attrib.get("href") and c.attrib.get("rel", "alternate") == "alternate":
                        return c.attrib["href"]
            return ""

        out = []
        for el in root.iter():
            if local(el.tag) not in ("item", "entry"):
                continue
            title = clean(child(el, "title"))
            if not title:
                continue
            date = child(el, "pubDate", "published", "updated", "date")
            iso = ""
            if date:
                try:
                    iso = parsedate_to_datetime(date).isoformat()
                except Exception:
                    iso = date
            desc = clean(child(el, "description", "summary", "encoded", "content"))
            if len(desc) > 600:
                desc = desc[:597].rsplit(" ", 1)[0] + "..."
            lk = link(el)
            # Bings nyhetssök länkar via sig själv; plocka fram artikelns riktiga adress
            if "bing.com/news/apiclick" in lk or ("bing.com" in lk and "url=" in lk):
                q = urllib.parse.parse_qs(urllib.parse.urlparse(lk).query)
                lk = (q.get("url") or [lk])[0]
            out.append({"title": title, "desc": desc, "date": iso, "link": lk, "img": image(el)})
            if len(out) >= 50:
                break
        if rich:
            # Fyll i bild och längre ingress från artikelsidan där flödet saknar det
            from concurrent.futures import ThreadPoolExecutor
            need = [a for a in out if a["link"] and (not a["img"] or len(a["desc"]) < 140)][:40]
            with ThreadPoolExecutor(8) as ex:
                for a, og in zip(need, ex.map(lambda a: og_fetch(a["link"]), need)):
                    if not a["img"] and og.get("img"):
                        a["img"] = og["img"]
                    if len(og.get("desc") or "") > len(a["desc"]):
                        a["desc"] = og["desc"][:600]
        return self._json(out)

    def ogimage(self, url):
        """Artikelns delningsbild (og:image) och ingress (og:description), för flöden som saknar det."""
        if not url.startswith(("http://", "https://")):
            return self._json({"error": "ogiltig url"}, 400)
        return self._json(og_fetch(url))

    # --- kollektivtrafik via Trafiklab ResRobot v2.1, samma API och nyckel som e-ink-tavlan (fetchers/bus.py) ---
    def rr_get(self, endpoint, params):
        key = resrobot_key()
        if not key:
            raise LookupError("Ingen RESROBOT_API_KEY på servern")
        qs = urllib.parse.urlencode({**params, "format": "json", "accessId": key})
        RR_COUNT.append(time.time())
        try:
            with open_url(f"https://api.resrobot.se/v2.1/{endpoint}?{qs}", timeout=10) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            # Trafiklab säger varför i svaret (t.ex. att nyckelns kvot är slut); ta med det i felet
            try:
                body = e.read().decode("utf-8", "ignore")[:300]
            except Exception:
                body = ""
            raise RuntimeError("ResRobot svarade %s %s %s" % (e.code, e.reason, body.replace(key, "***"))) from None

    def stops(self, q):
        q = q.strip()
        if not q:
            return self._json([])
        try:
            j = self.rr_get("location.name", {"input": q})
        except LookupError as e:
            return self._json({"error": str(e), "nokey": True}, 200)
        except Exception as e:
            return self._json({"error": str(e)}, 502)
        out = [{"id": s["StopLocation"].get("extId"), "name": s["StopLocation"].get("name")}
               for s in j.get("stopLocationOrCoordLocation") or [] if "StopLocation" in s]
        return self._json(out[:15])

    def departures(self, sid):
        import time
        sid = "".join(ch for ch in sid if ch.isalnum())
        if not sid:
            return self._json({"error": "ange id"}, 400)
        hit = DEP_CACHE.get(sid)
        if hit and time.time() - hit[0] < 300:
            return self._json(hit[1])
        try:
            # Minst 8 avgångar om det går: först 3 timmar framåt, vid gles trafik (t.ex. en avgång i timmen) upp till 12 timmar
            for minutes in (180, 720):
                j = self.rr_get("departureBoard", {"id": sid, "duration": minutes, "maxJourneys": 40})
                deps = j.get("Departure") or []
                if isinstance(deps, dict):  # ResRobot ger ett objekt i stället för en lista när det bara finns en avgång
                    deps = [deps]
                if len(deps) >= 8:
                    break
        except LookupError as e:
            return self._json({"error": str(e), "nokey": True}, 200)
        except Exception as e:
            if hit and time.time() - hit[0] < 3 * 3600:
                return self._json(hit[1])
            return self._json({"error": str(e)}, 502)
        out = []
        for d in deps:
            prod = d.get("ProductAtStop") or d.get("Product") or {}
            if isinstance(prod, list):
                prod = prod[0] if prod else {}
            sched = f"{d.get('date', '')}T{d.get('time', '')}"
            rt = f"{d.get('rtDate') or d.get('date', '')}T{d['rtTime']}" if d.get("rtTime") else None
            out.append({"line": prod.get("displayNumber") or prod.get("line") or prod.get("num") or "",
                        "dest": re.sub(r"\s*\(.*?\)\s*$", "", d.get("direction") or ""),
                        "mode": prod.get("catOutL") or "", "sched": sched, "rt": rt, "live": bool(rt),
                        "canceled": bool(d.get("cancelled")), "plat": d.get("rtTrack") or d.get("track") or ""})
        out.sort(key=lambda x: x["rt"] or x["sched"])
        DEP_CACHE[sid] = (time.time(), out)
        return self._json(out)

    def trip(self, src, dst):
        """Resor från en hållplats till en annan (ResRobot /trip, som e-ink-tavlans fetch_trip): avgång, ankomst, linjer och byten."""
        import time
        src = "".join(ch for ch in src if ch.isalnum()); dst = "".join(ch for ch in dst if ch.isalnum())
        if not src or not dst:
            return self._json({"error": "ange from och to"}, 400)
        key = src + ">" + dst
        hit = DEP_CACHE.get(key)
        # ResRobots gratisnyckel räcker till 30 000 anrop i månaden: en resesökning är upp till två
        # anrop, så svaret sparas i fem minuter (minuterna till avgång räknas ändå fram av sidan)
        if hit and time.time() - hit[0] < 300:
            return self._json(hit[1])
        # Bara resor med en buss direkt från starthållplatsen hela vägen (ingen promenad till annan hållplats, inget byte),
        # så att skylten visar de linjer som faktiskt går från hållplatsen.
        def legs_of(t):
            legs = (t.get("LegList") or {}).get("Leg") or []
            return [legs] if isinstance(legs, dict) else legs

        def direct(t):
            legs = legs_of(t)
            jny = [l for l in legs if l.get("type") == "JNY"]
            if len(jny) != 1 or not legs or legs[0].get("type") != "JNY":
                return False
            ext = str((jny[0].get("Origin") or {}).get("extId") or "")
            return not ext or ext == src

        # ResRobot ger högst 6 resor per sökning: hämtar nya omgångar från minuten efter den sista avgången
        trips, params = [], {"originId": src, "destId": dst, "numF": 6}
        try:
            for _ in range(2):
                j = self.rr_get("trip", params)
                got = j.get("Trip") or []
                if isinstance(got, dict):    # en enda resa kommer som objekt, inte lista
                    got = [got]
                trips += [t for t in got if direct(t)]
                if len(got) < 6 or len(trips) >= 8:
                    break
                last = None
                for t in got:
                    legs = (t.get("LegList") or {}).get("Leg") or []
                    legs = [legs] if isinstance(legs, dict) else legs
                    o = next((l.get("Origin") for l in legs if l.get("type") == "JNY"), None)
                    if o and o.get("date") and o.get("time"):
                        last = max(last or "", f"{o['date']}T{o['time']}")
                if not last:
                    break
                import datetime as _dt
                nxt = _dt.datetime.fromisoformat(last) + _dt.timedelta(minutes=1)
                params = {**params, "date": nxt.strftime("%Y-%m-%d"), "time": nxt.strftime("%H:%M")}
        except LookupError as e:
            return self._json({"error": str(e), "nokey": True}, 200)
        except Exception as e:
            if not trips:
                if hit and time.time() - hit[0] < 3 * 3600:
                    return self._json(hit[1])          # ResRobot svarar inte: visa det senaste vi har
                return self._json({"error": str(e)}, 502)
        out, seen = [], set()
        for t in trips:
            legs = (t.get("LegList") or {}).get("Leg") or []
            if isinstance(legs, dict):
                legs = [legs]
            jny = [l for l in legs if l.get("type") == "JNY"]
            if not jny:
                continue
            def line(l):
                p = l.get("Product") or {}
                if isinstance(p, list):
                    p = p[0] if p else {}
                return p.get("displayNumber") or p.get("num") or p.get("line") or ""
            o, d = jny[0]["Origin"], jny[-1]["Destination"]
            rt_dep = f"{o.get('rtDate') or o.get('date')}T{o['rtTime']}" if o.get("rtTime") else None
            rt_arr = f"{d.get('rtDate') or d.get('date')}T{d['rtTime']}" if d.get("rtTime") else None
            sched = f"{o.get('date')}T{o.get('time')}"
            lines = "/".join(dict.fromkeys(line(l) for l in jny))
            if (sched, lines) in seen:
                continue
            seen.add((sched, lines))
            p0 = jny[0].get("Product") or {}
            p0 = (p0[0] if p0 else {}) if isinstance(p0, list) else p0
            out.append({"line": lines, "mode": p0.get("catOutL") or "", "sched": sched, "rt": rt_dep,
                        "arr": rt_arr or f"{d.get('date')}T{d.get('time')}", "changes": len(jny) - 1,
                        "canceled": any(l.get("cancelled") for l in jny), "live": bool(rt_dep)})
        out.sort(key=lambda x: x["rt"] or x["sched"])
        DEP_CACHE[key] = (time.time(), out)
        return self._json(out)

    # --- Steg: samma källa som e-ink-tavlan (fetchers/steps.py): SoumayApps /api/steps, dagens summa ---
    def steps(self):
        import time
        if STEPS_CACHE["data"] and time.time() - STEPS_CACHE["at"] < 60:
            return self._json(STEPS_CACHE["data"])
        try:
            with open_url(SOUMAYAPP_URL + "/api/steps", timeout=10) as r:
                d = json.loads(r.read().decode("utf-8"))
        except Exception as e:
            return self._json({"ok": False, "error": f"Kunde inte hämta steg: {e}"})
        out = {"ok": True, "date": d.get("date"), "steps": int(d.get("steps") or 0),
               "has_data": bool(d.get("has_data")), "updated": d.get("updated")}
        STEPS_CACHE.update(data=out, at=time.time())
        return self._json(out)

    # --- Google Foto: publikt delade album, samma metod som e-ink-tavlan (fetchers/google_photos.py) ---
    # Inte Googles API (stängt för det här sedan mars 2025) utan bildadresserna som ligger inbäddade i
    # albumets publika sida. Bara /pw/-adresser är albumbilder; profilbilder och Googles standardavatar filtreras bort.
    def album(self, url):
        import re
        import time
        url = url.strip()
        if not re.match(r"^https://(photos\.app\.goo\.gl|photos\.google\.com|goo\.gl)/", url):
            return self._json({"error": "Länken måste vara en delningslänk från Google Foto (photos.app.goo.gl/...)"}, 400)
        hit = ALBUM_CACHE.get(url)
        if hit and time.time() - hit[0] < 3600:
            return self._json({"urls": hit[1]})
        try:
            with open_url(url, {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                                              "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"}, timeout=15) as r:
                page = r.read(8 * 1024 * 1024).decode("utf-8", "ignore")
        except Exception as e:
            if hit:
                return self._json({"urls": hit[1], "error": f"{e} (visar sparad lista)"})
            return self._json({"error": f"Nätverksfel: {e}"}, 502)
        found = re.findall(r"https:\\?/\\?/lh3\.googleusercontent\.com\\?/pw(?:\\?/[A-Za-z0-9_.\-]+)+", page)
        urls = list(dict.fromkeys(u.replace("\\/", "/") for u in found if "AAAAAAAAAAI/AAAAAAAAAAA" not in u))
        if not urls:
            return self._json({"error": "Hittade inga bilder. Är länken skapad med 'Skapa länk' (inte 'Bjud in personer')?"})
        ALBUM_CACHE[url] = (time.time(), urls)
        return self._json({"urls": urls})

    # --- Fotboll: Highlightly, samma lag och ligor som e-ink-tavlan (fetchers/football.py) ---
    # Bara AIK här. Gratisnivån ger 100 anrop/dygn och delas med e-ink-tavlan (~58/dygn). Den här servern
    # hämtar högst var tredje timme (3 anrop per hämtning = 24/dygn), så de båda tillsammans håller sig under taket.
    def football(self, q):
        """
        AIK i Allsvenskan. Källa väljs i inställningarna:
          espn         ESPN:s öppna JSON (ingen nyckel, ingen dagskvot) - standard
          highlightly  Highlightly (nyckel, 100 anrop/dygn delade med e-ink-tavlan, 3 anrop per hämtning)
        Hämtningsintervallet (minuter) styrs också från inställningarna. Under en AIK-match
        (avspark till 2,5 h efter) hämtar ESPN var 5:e minut så att resultat och tabell kommer direkt.
        Cachen sparas på volymen, så omstarter kostar inga extra anrop.
        """
        import time
        src = (q.get("src", ["espn"])[0] or "espn").lower()
        if src not in ("espn", "highlightly"):
            src = "espn"
        try:
            mins = max(5, min(24 * 60, int(q.get("mins", ["60"])[0] or 60)))
        except ValueError:
            mins = 60
        if src == "highlightly":
            mins = max(mins, 60)  # skyddar dagskvoten
        c = FOOTBALL_CACHE.setdefault(src, {"data": None, "at": 0, "fail": 0, "err": ""})
        fp = os.path.join(DATA_DIR, f"football-{src}.json")
        if not c["data"]:
            try:
                with open(fp, encoding="utf-8") as f:
                    d = json.load(f)
                c.update(data=d["data"], at=d["at"])
            except (OSError, ValueError, KeyError):
                pass
        ttl = mins * 60
        if src == "espn" and c["data"] and match_window(c["data"]):
            ttl = 5 * 60
        now = time.time()
        if c["data"] and now - c["at"] < ttl:
            return self._json(c["data"])
        if now - c["fail"] < 1800:
            return self._json(c["data"] or {"ok": False, "error": c["err"]})
        try:
            if src == "espn":
                team = football_espn()
            else:
                key = secret("HIGHLIGHTLY_API_KEY")
                if not key:
                    return self._json({"ok": False, "nokey": True, "error": "Ingen HIGHLIGHTLY_API_KEY på servern"})
                team = football_highlightly(key)
            data = {"ok": True, "at": int(now * 1000), "src": src, "teams": [team]}
        except Exception as e:
            name = "ESPN" if src == "espn" else "Highlightly"
            c.update(fail=now, err=f"{name}: {e}")
            return self._json(c["data"] or {"ok": False, "error": c["err"]})
        c.update(data=data, at=now, fail=0)
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(fp + ".tmp", "w", encoding="utf-8") as f:
                json.dump({"data": data, "at": now}, f, ensure_ascii=False)
            os.replace(fp + ".tmp", fp)
        except OSError:
            pass
        return self._json(data)

    # --- Hockey: Highlightly, AIK i Hockeyallsvenskan (samma nyckel/kvot som fotbollens Highlightly-källa) ---
    def hockey(self, q):
        import time
        try:
            mins = max(60, min(24 * 60, int(q.get("mins", ["60"])[0] or 60)))
        except ValueError:
            mins = 60
        c = HOCKEY_CACHE
        # v3: bytt loggokälla (Wikidata -> TheSportsDB) - nytt filnamn så gammal cachad data
        # (med saknade loggor för t.ex. Leksand/Södertälje) inte används vidare upp till en timme.
        fp = os.path.join(DATA_DIR, "hockey-highlightly-v3.json")
        if not c["data"]:
            try:
                with open(fp, encoding="utf-8") as f:
                    d = json.load(f)
                c.update(data=d["data"], at=d["at"])
            except (OSError, ValueError, KeyError):
                pass
        now = time.time()
        if c["data"] and now - c["at"] < mins * 60:
            return self._json(c["data"])
        if now - c["fail"] < 1800:
            return self._json(c["data"] or {"ok": False, "error": c["err"]})
        try:
            key = secret("HIGHLIGHTLY_API_KEY")
            if not key:
                return self._json({"ok": False, "nokey": True, "error": "Ingen HIGHLIGHTLY_API_KEY på servern"})
            team = hockey_highlightly(key)
            data = {"ok": True, "at": int(now * 1000), "src": "highlightly", "teams": [team]}
        except Exception as e:
            c.update(fail=now, err=f"Highlightly: {e}")
            return self._json(c["data"] or {"ok": False, "error": c["err"]})
        c.update(data=data, at=now, fail=0)
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(fp + ".tmp", "w", encoding="utf-8") as f:
                json.dump({"data": data, "at": now}, f, ensure_ascii=False)
            os.replace(fp + ".tmp", fp)
        except OSError:
            pass
        return self._json(data)

    # --- styrning utifrån (t.ex. jalusins reedbrytare på Pi:n) ---
    # curl "http://127.0.0.1:8888/api/send?c=open"   (open, close, next, prev, playpause, viz:3)
    def send_cmd(self, c):
        c = c.strip()
        if not c:
            return self._json({"error": "ange c="}, 400)
        with CMD_LOCK:
            CMD_STATE["id"] += 1
            CMD_STATE["list"].append({"id": CMD_STATE["id"], "c": c})
            CMD_STATE["list"] = CMD_STATE["list"][-60:]
            cid = CMD_STATE["id"]
            CMD_COND.notify_all()
        return self._json({"ok": True, "id": cid})

    def poll_cmd(self, since, wait=0.0):
        """wait > 0: håll kvar anropet tills ett nytt kommando kommer (högst wait sekunder).
        Hubben använder det, så att ett tryck når fram direkt i stället för vid nästa fråga."""
        with CMD_LOCK:
            if wait > 0 and CMD_STATE["id"] <= since:
                CMD_COND.wait(timeout=min(wait, 25.0))
            items = [x for x in CMD_STATE["list"] if x["id"] > since]
            last = CMD_STATE["id"]
        return self._json({"last": last, "items": items})

    def img(self, url):
        if not url.startswith(("http://", "https://")):
            return self._json({"error": "ogiltig url"}, 400)
        try:
            with open_url(url, timeout=8) as r:
                data = r.read(8 * 1024 * 1024)
                ctype = r.headers.get("Content-Type", "image/jpeg")
        except Exception as e:
            return self._json({"error": str(e)}, 502)
        if not ctype.startswith("image/"):
            return self._json({"error": "inte en bild"}, 415)
        # Artikelbilder kan vara flera tusen pixlar breda. Skärmen i skåpet (1 GB minne) visar dem
        # högst ~900 px breda, så de skalas ner här; annars fylls minnet av avkodade jättebilder.
        data, ctype = shrink_image(data, ctype, 960)
        self.send_response(200)
        self.send_header("Cache-Control", "public, max-age=86400")
        self.send_header("Content-Type", ctype)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    ap = argparse.ArgumentParser()
    # På Railway/molnet sätts PORT; då lyssnar vi på alla gränssnitt.
    env_port = os.environ.get("PORT")
    ap.add_argument("--host", default="0.0.0.0" if env_port else "127.0.0.1")
    ap.add_argument("--port", type=int, default=int(env_port or 8888))
    a = ap.parse_args()
    _tradfri_load()                       # lampor och grupper från förra körningen (tills hubben hör av sig)
    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    srv.daemon_threads = True
    print(f"Retrospelaren: http://{'127.0.0.1' if a.host in ('0.0.0.0', '') else a.host}:{a.port}/")
    print("Stäng med Ctrl+C.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
