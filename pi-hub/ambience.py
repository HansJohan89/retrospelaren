"""
Ambience: varje lampa tar färgen från den del av bilden där den står i rummet (som SignalRGB
"Soft Ambience"). Bilden kommer som 32x18 punkter (rgb) från spelaren på Blaupunkt/Nest Hub eller
från Skärmfärg-programmet på datorn.

Inställningarna (deck.ambience, ändras i redigeraren under Ambience):
  smooth      0-100  Mjuk rörelse: hur länge färgerna glider (0 = direkt, 100 = ca 6 s)
  cropH/cropV 0-40   Beskär bilden från sidorna / uppe och nere (procent per sida)
  autoBarsV   bool   Ta bort svarta fält uppe och nere (film i bredbild)
  autoBarsH   bool   Ta bort svarta fält på sidorna (4:3 och stående)
  blur        0-100  Filter: suddar ihop bilden så att lamporna får lugnare, bredare färger
  blurMix     0-100  Filtrets inverkan
  vivid       0-100  Färgprioritet: starka, ljusa färger väger tyngre än gråa och mörka partier
  dither      0-100  Liv: ett svagt, långsamt brus i ljuset
  hue        -180..180 Nyansförskjutning (grader)
  gamma       30-300 Gamma (100 = oförändrat; högre = mörka partier blir mörkare)
  sat         0-300  Färgmättnad (procent)
  temp       -100..100 Färgtemperatur (minus = kallare, plus = varmare)
  minLight    0-60   Minsta ljus (procent): lamporna slocknar aldrig helt
  bright      5-100  Ljusstyrka totalt (procent av scenens ljusstyrka)
  zoneW/zoneH 5-100  Hur stor del av bilden varje lampa tittar på (procent)
  zoneX/zoneY -50..50 Flyttar alla lampors zoner (procent)
  lamps       {lampans id: {"x": 0-1, "y": 0-1, "w": valfri zonbredd, "h": valfri zonhöjd}}

Samma beräkning finns i deck.html (förhandsvisningen), håll dem lika.
"""
import colorsys
import math
import random

GW, GH = 32, 18

DEFAULTS = {"smooth": 60, "cropH": 0, "cropV": 0, "autoBarsV": True, "autoBarsH": True, "blur": 50,
            "blurMix": 70, "vivid": 50, "dither": 0, "hue": 0, "gamma": 110, "sat": 130, "temp": 0,
            "minLight": 4, "bright": 100, "zoneW": 30, "zoneH": 35, "zoneX": 0, "zoneY": 0}

PRESETS = {
    "soft": {"smooth": 70, "blur": 65, "blurMix": 80, "vivid": 55, "sat": 135, "gamma": 115, "minLight": 5, "zoneW": 30, "zoneH": 40},
    "film": {"smooth": 55, "blur": 45, "blurMix": 70, "vivid": 45, "sat": 120, "gamma": 120, "minLight": 3, "zoneW": 25, "zoneH": 35, "autoBarsV": True, "autoBarsH": True},
    "game": {"smooth": 15, "blur": 25, "blurMix": 50, "vivid": 65, "sat": 145, "gamma": 105, "minLight": 2, "zoneW": 20, "zoneH": 30},
    "mood": {"smooth": 90, "blur": 100, "blurMix": 100, "vivid": 40, "sat": 115, "gamma": 100, "minLight": 15, "temp": 15, "zoneW": 50, "zoneH": 60},
}


def settings(cfg):
    s = dict(DEFAULTS)
    for k, v in (cfg or {}).items():
        if k in DEFAULTS and isinstance(v, (int, float, bool)):
            s[k] = v
    return s


def tau(s):
    """Mjuk rörelse -> tidskonstant i sekunder (0 -> 0, 50 -> ca 0,8 s, 100 -> ca 6 s)."""
    v = max(0.0, min(100.0, float(s.get("smooth", 60))))
    return 0.0 if v <= 0 else 0.05 * math.exp(v / 100.0 * 4.8)


def _lum(r, g, b):
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0


def bars(grid, s):
    """Svarta fält: (vänster, höger, uppe, nere) i punkter som ska bort."""
    L = R = T = B = 0
    if not grid:
        return L, R, T, B
    lum = [_lum(grid[i], grid[i + 1], grid[i + 2]) for i in range(0, GW * GH * 3, 3)]
    if max(lum) < 0.08:
        return L, R, T, B                         # hela bilden mörk: inga fält att hitta

    def dark_row(y):
        return max(lum[y * GW:(y + 1) * GW]) < 0.07

    def dark_col(x):
        return max(lum[y * GW + x] for y in range(GH)) < 0.07
    if s.get("autoBarsV"):
        while T < GH * 0.3 and dark_row(T):
            T += 1
        while B < GH * 0.3 and dark_row(GH - 1 - B):
            B += 1
    if s.get("autoBarsH"):
        while L < GW * 0.3 and dark_col(L):
            L += 1
        while R < GW * 0.3 and dark_col(GW - 1 - R):
            R += 1
    return L, R, T, B


def area(s, bar):
    """Den del av bilden som används: (x0, y0, x1, y1) i punkter (flyttal)."""
    ch = max(0.0, min(40.0, float(s.get("cropH", 0)))) / 100 * GW
    cv = max(0.0, min(40.0, float(s.get("cropV", 0)))) / 100 * GH
    L, R, T, B = bar
    x0, x1 = ch + L, GW - ch - R
    y0, y1 = cv + T, GH - cv - B
    if x1 - x0 < 2:
        x0, x1 = GW / 2 - 1, GW / 2 + 1
    if y1 - y0 < 2:
        y0, y1 = GH / 2 - 1, GH / 2 + 1
    return x0, y0, x1, y1


def _zone_avg(grid, cx, cy, hw, hh, vivid, soft_edge):
    """Medelfärg inom en zon (punkter), viktad: ljusa och färgstarka punkter väger mer."""
    x0, x1 = max(0, int(math.floor(cx - hw))), min(GW - 1, int(math.ceil(cx + hw)))
    y0, y1 = max(0, int(math.floor(cy - hh))), min(GH - 1, int(math.ceil(cy + hh)))
    R = G = B = W = 0.0
    for y in range(y0, y1 + 1):
        dy = (y + 0.5 - cy) / max(0.5, hh)
        for x in range(x0, x1 + 1):
            dx = (x + 0.5 - cx) / max(0.5, hw)
            d2 = dx * dx + dy * dy
            if soft_edge:
                w = math.exp(-2.0 * d2)                       # mjuk kant (filtret)
            else:
                if abs(dx) > 1.0 or abs(dy) > 1.0:
                    continue
                w = 1.0
            i = (y * GW + x) * 3
            r, g, b = grid[i], grid[i + 1], grid[i + 2]
            if vivid > 0:
                mx, mn = max(r, g, b), min(r, g, b)
                w *= 1.0 + vivid * 6.0 * ((mx - mn) / 255.0) * (mx / 255.0) + vivid * 1.5 * (mx / 255.0)
            R += r * w
            G += g * w
            B += b * w
            W += w
    if W <= 0:
        return 0.0, 0.0, 0.0
    return R / W, G / W, B / W


def sample(grid, s, pos, ar):
    """Lampans råa färg (r, g, b 0-255) från bilden."""
    x0, y0, x1, y1 = ar
    w, h = x1 - x0, y1 - y0
    px = max(0.0, min(1.0, float(pos.get("x", 0.5)) + float(s.get("zoneX", 0)) / 100))
    py = max(0.0, min(1.0, float(pos.get("y", 0.5)) + float(s.get("zoneY", 0)) / 100))
    cx, cy = x0 + px * w, y0 + py * h
    zw = float(pos.get("w") or s.get("zoneW", 30)) / 100
    zh = float(pos.get("h") or s.get("zoneH", 35)) / 100
    hw, hh = max(0.5, zw * w / 2), max(0.5, zh * h / 2)
    vivid = max(0.0, min(1.0, float(s.get("vivid", 50)) / 100))
    sharp = _zone_avg(grid, cx, cy, hw, hh, vivid, False)
    blur = max(0.0, min(1.0, float(s.get("blur", 50)) / 100))
    mix = max(0.0, min(1.0, float(s.get("blurMix", 70)) / 100)) if blur > 0 else 0.0
    if mix <= 0:
        return sharp
    k = 1.0 + blur * 3.0                                      # filtret ser upp till fyra gånger så brett
    soft = _zone_avg(grid, cx, cy, hw * k, hh * k, vivid, True)
    return tuple(sharp[i] + (soft[i] - sharp[i]) * mix for i in range(3))


def grade(rgb, s):
    """Nyans, mättnad, gamma, färgtemperatur och minsta ljus. In och ut: r, g, b 0-1."""
    r, g, b = rgb
    t = max(-100.0, min(100.0, float(s.get("temp", 0)))) / 100
    if t:
        r, g, b = r * (1 + 0.25 * t), g * (1 + 0.04 * t), b * (1 - 0.3 * t)
    h, sat, v = colorsys.rgb_to_hsv(max(0.0, min(1.0, r)), max(0.0, min(1.0, g)), max(0.0, min(1.0, b)))
    h = (h + float(s.get("hue", 0)) / 360.0) % 1.0
    sat = max(0.0, min(1.0, sat * max(0.0, float(s.get("sat", 130))) / 100))
    gm = max(0.3, min(3.0, float(s.get("gamma", 110)) / 100))
    v = v ** gm
    mn = max(0.0, min(0.6, float(s.get("minLight", 4)) / 100))
    v = mn + (1 - mn) * v
    v *= max(0.05, min(1.0, float(s.get("bright", 100)) / 100))
    return h, sat, v


def dither(v, s, phase):
    d = max(0.0, min(1.0, float(s.get("dither", 0)) / 100))
    if not d:
        return v
    n = 0.5 * math.sin(phase) + 0.35 * math.sin(phase * 2.3 + 1.7) + 0.15 * (random.random() - 0.5)
    return max(0.0, min(1.0, v * (1 + 0.18 * d * n)))
