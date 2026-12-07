/* Hemmet: planritningen snett uppifrån, med lamporna, högtalarna och Blaupunkt där de står.
   Används av /hem (datorn, där den också ritas upp) och av appen på Nest Hub (nestapp.html).

   Planen (GET /api/home -> home) är i meter, x åt höger och y nedåt (mot tittaren):
     rooms: [{id, name, x, y, w, h, floor}]
     items: [{id, type, x, y, w, d, h?, z?, rot (0/90/180/270), color?, name?, ref?, shape?}]
     bg:    {on, x, y, w, op}  bakgrundsbild att rita av (bara i redigeraren)
   Lampor (type lamp/strip) har ref = lampans id, högtalare (speaker) ref = Sonos-rummet.

   new HomePlan(el, {big, send(cmd), data() -> {st, rooms, vals}}) ; .setHome(h) ; .update() */
(function(){
"use strict";
const WALL_H = 0.55, WALL_T = 0.12;      // väggarna ritas låga (som en uppskuren modell)
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const r1 = v => Math.round(v * 10) / 10;

const FLOORS = {
  tra: ["Trägolv", "#8f6036"], ljust: ["Ljust trä", "#c39d72"], ek: ["Ek, mörk", "#6b4426"], klinker: ["Klinker (rutor)", "#d8d4cb"],
  kakel: ["Kakel", "#c9d3d8"], matta: ["Heltäckning", "#6c675f"], betong: ["Betong", "#8a8c90"], ute: ["Ute / altan", "#7d6a52"], gras: ["Gräs", "#56763f"]
};

function shade(hex, f){
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return hex;
  const n = parseInt(m[1], 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  if (f < 0){ r *= 1 + f; g *= 1 + f; b *= 1 + f; } else { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  return "#" + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}
// vitt ljus: 0 = varmt, 100 = kallt
function whiteCol(t){ t = (t == null ? 40 : t) / 100; const a = [255, 190, 110], b = [225, 236, 255];
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join(""); }

// ---- möbler och enheter: delar i lampans/möbelns eget läge (u längs bredden, v från baksidan) ----
const B = (u, v, w, d, z, h, c, x) => Object.assign({ u, v, w, d, z, h, c }, x || {});
const TYPES = {
  sofa:     { label: "Soffa", cat: "mobel", w: 2.2, d: .9, color: "#4b5a78", parts: (W, D, c) => [B(0, 0, W, .22, 0, .82, c), B(0, .22, .2, D - .22, 0, .6, c), B(W - .2, .22, .2, D - .22, 0, .6, c), B(.2, .22, W - .4, D - .22, 0, .44, shade(c, .12))] },
  hornsoffa:{ label: "Hörnsoffa", cat: "mobel", w: 2.8, d: 1.8, color: "#4b5a78", parts: (W, D, c) => [B(0, 0, W, .22, 0, .82, c), B(0, .22, .22, D - .22, 0, .82, c), B(W - .2, .22, .2, .7, 0, .6, c), B(.22, .22, W - .42, .7, 0, .44, shade(c, .12)), B(.22, .92, .7, D - .92, 0, .44, shade(c, .12))] },
  fatolj:   { label: "Fåtölj", cat: "mobel", w: .85, d: .85, color: "#7a5236", parts: (W, D, c) => [B(0, 0, W, .2, 0, .85, c), B(0, .2, .16, D - .2, 0, .6, c), B(W - .16, .2, .16, D - .2, 0, .6, c), B(.16, .2, W - .32, D - .2, 0, .44, shade(c, .12))] },
  sang:     { label: "Säng", cat: "mobel", w: 1.6, d: 2.05, color: "#6f8fa8", parts: (W, D, c) => {
    const p = [B(0, 0, W, D, 0, .3, "#7a5a3c"), B(0, 0, W, .08, 0, .95, "#6a4a30"), B(.05, .08, W - .1, D - .13, .3, .18, "#ece8df")];
    if (W >= 1.2){ p.push(B(.12, .16, W / 2 - .2, .38, .48, .1, "#ffffff"), B(W / 2 + .08, .16, W / 2 - .2, .38, .48, .1, "#ffffff")); }
    else p.push(B(.12, .16, W - .24, .38, .48, .1, "#ffffff"));
    p.push(B(.03, .62, W - .06, D - .66, .3, .25, c)); return p; } },
  matbord:  { label: "Matbord", cat: "mobel", w: 1.8, d: .9, color: "#9b7149", parts: (W, D, c) => [...legs(W, D, .72, shade(c, -.2)), B(0, 0, W, D, .72, .05, c)] },
  soffbord: { label: "Soffbord", cat: "mobel", w: 1.2, d: .6, color: "#9b7149", parts: (W, D, c) => [...legs(W, D, .38, shade(c, -.2)), B(0, 0, W, D, .38, .05, c)] },
  stol:     { label: "Stol", cat: "mobel", w: .45, d: .5, color: "#5b4532", parts: (W, D, c) => [B(.04, D - .08, .05, .05, 0, .44, shade(c, -.2)), B(W - .09, D - .08, .05, .05, 0, .44, shade(c, -.2)), B(.02, .06, W - .04, D - .06, .44, .04, c), B(.02, 0, W - .04, .06, .44, .46, c)] },
  skrivbord:{ label: "Skrivbord", cat: "mobel", w: 1.4, d: .7, color: "#d8d2c6", parts: (W, D, c) => [...legs(W, D, .72, "#555"), B(0, 0, W, D, .72, .04, c)] },
  tvbank:   { label: "TV-bänk", cat: "mobel", w: 1.8, d: .42, color: "#3a3330", parts: (W, D, c) => [B(0, 0, W, D, .06, .4, c)] },
  bokhylla: { label: "Bokhylla", cat: "mobel", w: .8, d: .3, color: "#e9e4da", parts: (W, D, c) => [B(0, 0, W, D, 0, 1.35, c)] },
  garderob:  { label: "Garderob", cat: "mobel", w: 1.0, d: .6, color: "#ebe7df", parts: (W, D, c) => [B(0, 0, W, D, 0, 1.45, c)] },
  byra:     { label: "Byrå", cat: "mobel", w: .8, d: .45, color: "#a77b52", parts: (W, D, c) => [B(0, 0, W, D, .05, .75, c)] },
  matta:    { label: "Matta", cat: "mobel", w: 2.0, d: 1.4, color: "#8a5040", flat: true, parts: (W, D, c) => [B(0, 0, W, D, 0, .012, c), B(.12, .12, W - .24, D - .24, .012, .002, shade(c, .18))] },
  kok:      { label: "Köksbänk", cat: "mobel", w: 2.4, d: .62, color: "#3d3f44", parts: (W, D, c) => [B(0, 0, W, D, 0, .86, "#ebe8e1"), B(0, 0, W, D, .86, .04, c)] },
  spis:     { label: "Spis", cat: "mobel", w: .6, d: .62, color: "#ececec", parts: (W, D, c) => [B(0, 0, W, D, 0, .86, c), B(0, 0, W, D, .86, .04, "#1f2023"),
    ...[[.25, .3], [.75, .3], [.25, .72], [.75, .72]].map(([a, b]) => B(W * a - .08, D * b - .08, .16, .16, .9, .005, "#55575c", { ell: 1 }))] },
  kyl:      { label: "Kyl/frys", cat: "mobel", w: .6, d: .65, color: "#e3e6e9", parts: (W, D, c) => [B(0, 0, W, D, 0, 1.45, c)] },
  diskho:   { label: "Diskho", cat: "mobel", w: .8, d: .62, color: "#3d3f44", parts: (W, D, c) => [B(0, 0, W, D, 0, .86, "#ebe8e1"), B(0, 0, W, D, .86, .04, c), B(.12, .12, W - .24, D - .24, .9, .003, "#b9c2c8")] },
  handfat:  { label: "Handfat", cat: "mobel", w: .6, d: .45, color: "#f4f4f2", parts: (W, D, c) => [B(0, 0, W, D, 0, .8, c), B(.08, .08, W - .16, D - .14, .8, .003, "#c3d0d6", { ell: 1 })] },
  toalett:  { label: "Toalett", cat: "mobel", w: .4, d: .65, color: "#f7f7f5", parts: (W, D, c) => [B(.04, 0, W - .08, .18, 0, .78, c), B(.02, .14, W - .04, D - .14, 0, .42, c, { ell: 1 })] },
  badkar:   { label: "Badkar", cat: "mobel", w: 1.7, d: .75, color: "#f4f4f2", parts: (W, D, c) => [B(0, 0, W, D, 0, .55, c), B(.09, .09, W - .18, D - .18, .55, .003, "#93c3dc")] },
  dusch:    { label: "Dusch", cat: "mobel", w: .9, d: .9, color: "#b8c7cf", parts: (W, D, c) => [B(0, 0, W, D, 0, .025, c), B(0, D - .03, W, .03, .025, 1.0, "rgba(170,215,245,.35)", { glass: 1 }), B(W - .03, 0, .03, D, .025, 1.0, "rgba(170,215,245,.35)", { glass: 1 })] },
  tvatt:    { label: "Tvättmaskin", cat: "mobel", w: .6, d: .6, color: "#f1f1ef", parts: (W, D, c) => [B(0, 0, W, D, 0, .85, c)] },
  vaxt:     { label: "Växt", cat: "mobel", w: .5, d: .5, color: "#3f7d3a", parts: (W, D, c) => [B(W * .22, D * .22, W * .56, D * .56, 0, .32, "#8a5a3a", { ell: 1 }), B(0, 0, W, D, .32, .5, c, { ell: 1 })] },
  duk:      { label: "Projektorduk", cat: "mobel", w: 2.3, d: .06, color: "#f2f2ee", parts: (W, D, c) => [B(0, 0, W, D, .25, .95, c)] },
  projektor:{ label: "Projektor", cat: "mobel", w: .35, d: .3, color: "#2b2d31", parts: (W, D, c, it) => [B(0, 0, W, D, +it.z || 0, .13, c)] },
  lada:     { label: "Låda / annat", cat: "mobel", w: .6, d: .6, color: "#8d8a84", parts: (W, D, c, it) => [B(0, 0, W, D, +it.z || 0, it.h || .6, c)] },
  text:     { label: "Text", cat: "bygg", w: 1.0, d: .3, parts: () => [] },
  dorr:     { label: "Dörr", cat: "bygg", w: .9, d: .2, cut: 1, flat: true, parts: (W, D) => [B(0, D * .3, W, D * .4, 0, .006, "#b9a37f")] },
  oppning:  { label: "Öppning", cat: "bygg", w: 1.2, d: .2, cut: 1, flat: true, parts: () => [] },
  fonster:  { label: "Fönster", cat: "bygg", w: 1.2, d: .2, cut: 2, parts: () => [] },
  // enheter
  lamp:     { label: "Lampa", cat: "enhet", w: .4, d: .4, parts: (W, D, c, it, st) => {
    const lit = st && st.on, sc = lit ? st.col : "#d9d6cf", sh = it.shape || "tak";
    if (sh === "golv") return [B(W / 2 - .025, D / 2 - .025, .05, .05, 0, 1.2, "#4a4c50"), B(0, 0, W, D, 1.2, .26, sc, { ell: 1, lamp: 1 })];
    if (sh === "bord") return [B(W / 2 - .025, D / 2 - .025, .05, .05, .55, .2, "#4a4c50"), B(W * .1, D * .1, W * .8, D * .8, .75, .2, sc, { ell: 1, lamp: 1 })];
    if (sh === "vagg") return [B(0, 0, W, D * .5, .95, .14, sc, { lamp: 1 })];
    return [B(W * .15, D * .15, W * .7, D * .7, 0, .01, lit ? sc : "#3a3c41", { ell: 1, lamp: 1 })]; } },
  strip:    { label: "Ljuslist", cat: "enhet", w: 1.5, d: .05, parts: (W, D, c, it, st) => [B(0, 0, W, D, +it.z || .02, .02, st && st.on ? st.col : "#4a4c50", { lamp: 1 })] },
  speaker:  { label: "Högtalare", cat: "enhet", w: .2, d: .2, color: "#24262a", parts: (W, D, c, it) => [B(0, 0, W, D, +it.z || 0, it.shape === "soundbar" ? .09 : it.shape === "sub" ? .38 : .34, c)] },
  blaupunkt:{ label: "Blaupunkt-skåpet", cat: "enhet", w: 1.25, d: .45, color: "#7a4a26", parts: (W, D, c) => [...legs(W, D, .26, "#3a2414", .035), B(0, 0, W, D, .26, .56, c, { front: "bp" })] },
  nesthub:  { label: "Nest Hub", cat: "enhet", w: .18, d: .1, color: "#e7e4dd", parts: (W, D, c, it) => [B(0, 0, W, D, +it.z || .45, .13, c, { front: "nest" })] }
};
function legs(W, D, h, c, t){ t = t || .05; return [B(.04, .04, t, t, 0, h, c), B(W - .04 - t, .04, t, t, 0, h, c), B(.04, D - .04 - t, t, t, 0, h, c), B(W - .04 - t, D - .04 - t, t, t, 0, h, c)]; }
const SHAPES = { lamp: [["tak", "Taklampa"], ["golv", "Golvlampa"], ["bord", "Bordslampa"], ["vagg", "Vägglampa"]], speaker: [["hogtalare", "Högtalare"], ["soundbar", "Soundbar"], ["sub", "Subwoofer"]] };

function foot(it){ const r = ((+it.rot || 0) % 360 + 360) % 360, sw = r === 90 || r === 270;
  return { x: +it.x || 0, y: +it.y || 0, w: sw ? +it.d : +it.w, d: sw ? +it.w : +it.d, r }; }
// en del i möbelns eget läge -> rektangel i rummet
function place(it, p){
  const f = foot(it), W = +it.w, D = +it.d;
  let x, y, w, d;
  if (f.r === 0){ x = p.u; y = p.v; w = p.w; d = p.d; }
  else if (f.r === 180){ x = W - p.u - p.w; y = D - p.v - p.d; w = p.w; d = p.d; }
  else if (f.r === 90){ x = D - p.v - p.d; y = p.u; w = p.d; d = p.w; }
  else { x = p.v; y = W - p.u - p.w; w = p.d; d = p.w; }
  return Object.assign({}, p, { x: f.x + x, y: f.y + y, w, d });
}
function roomAt(home, x, y){
  let best = null;
  for (const r of home.rooms || []) if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h && (!best || r.w * r.h < best.w * best.h)) best = r;
  return best;
}

// väggar längs rummens kanter, med hål för dörrar och öppningar (fönster: låg vägg + glas)
function walls(home){
  const cuts = (home.items || []).filter(t => TYPES[t.type] && TYPES[t.type].cut).map(t => Object.assign(foot(t), { win: TYPES[t.type].cut === 2 }));
  const out = [], seen = new Set();
  for (const r of home.rooms || []){
    const E = [["h", r.x, r.x + r.w, r.y], ["h", r.x, r.x + r.w, r.y + r.h], ["v", r.y, r.y + r.h, r.x], ["v", r.y, r.y + r.h, r.x + r.w]];
    for (const [o, a, b, line] of E){
      const key = [o, r1(a), r1(b), r1(line)].join();
      if (seen.has(key)) continue; seen.add(key);
      let segs = [[a, b, 0]];
      for (const c of cuts){
        const hor = c.w >= c.d;
        if ((o === "h") !== hor) continue;
        const mid = o === "h" ? c.y + c.d / 2 : c.x + c.w / 2, half = (o === "h" ? c.d : c.w) / 2;
        if (Math.abs(mid - line) > half + .06) continue;
        const c0 = o === "h" ? c.x : c.y, c1 = c0 + (o === "h" ? c.w : c.d), nx = [];
        for (const [s0, s1, w] of segs){
          if (w || c1 <= s0 || c0 >= s1){ nx.push([s0, s1, w]); continue; }
          if (c0 > s0) nx.push([s0, c0, 0]);
          if (c.win) nx.push([Math.max(s0, c0), Math.min(s1, c1), 1]);
          if (c1 < s1) nx.push([c1, s1, 0]);
        }
        segs = nx;
      }
      for (const [s0, s1, w] of segs){
        if (s1 - s0 < .02) continue;
        const e0 = Math.abs(s0 - a) < .001 ? WALL_T / 2 : 0, e1 = Math.abs(s1 - b) < .001 ? WALL_T / 2 : 0;
        const box = o === "h" ? { x: s0 - e0, y: line - WALL_T / 2, w: s1 - s0 + e0 + e1, d: WALL_T } : { x: line - WALL_T / 2, y: s0 - e0, w: WALL_T, d: s1 - s0 + e0 + e1 };
        if (w){ out.push(Object.assign({}, box, { z: 0, h: .25, c: "#1d1f24", wall: 1 }), Object.assign({}, box, { z: .25, h: WALL_H - .25, c: "rgba(160,205,235,.42)", glass: 1, wall: 1 })); }
        else out.push(Object.assign({}, box, { z: 0, h: WALL_H, c: "#1d1f24", wall: 1 }));
      }
    }
  }
  return out;
}

const CSS = `
.hp-wrap{position:relative;width:100%;height:100%;overflow:hidden;touch-action:none}
.hp-wrap svg{position:absolute;inset:0;width:100%;height:100%;display:block}
.hp-wrap text{font-family:inherit;pointer-events:none}
.hp-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;color:#a3a6ad;padding:30px;line-height:1.4}
.hp-sheet{position:fixed;inset:0;z-index:70;background:rgba(0,0,0,.55);display:none;align-items:flex-end;justify-content:center}
.hp-sheet.on{display:flex}
.hp-in{width:100%;max-width:720px;max-height:90%;overflow-y:auto;background:#17181b;color:#f2efe8;border-radius:24px 24px 0 0;padding:20px 22px 24px;box-shadow:0 -10px 40px rgba(0,0,0,.4)}
.hp-big .hp-in{max-width:900px;padding:22px 26px 26px}
.hp-in h3{margin:0 0 4px;font-size:22px;display:flex;align-items:center;gap:12px}
.hp-big .hp-in h3{font-size:28px}
.hp-sub{color:#a3a6ad;font-size:14px;margin-bottom:14px}
.hp-big .hp-sub{font-size:18px}
.hp-row{display:flex;gap:10px;margin:10px 0;flex-wrap:wrap}
.hp-b{flex:1;min-width:90px;min-height:48px;border-radius:14px;border:0;background:#25272c;color:#f2efe8;font:inherit;font-size:16px;font-weight:700;cursor:pointer;padding:0 14px}
.hp-big .hp-b{min-height:70px;font-size:21px;border-radius:18px}
.hp-b.on{background:#f0a63a;color:#1a1204}
.hp-l{display:flex;align-items:center;gap:12px;min-height:52px;border-radius:14px;background:#202226;padding:0 14px;margin:8px 0;cursor:pointer}
.hp-big .hp-l{min-height:72px;font-size:21px;border-radius:18px;padding:0 18px}
.hp-l b{flex:1;font-weight:700}
.hp-dot{width:16px;height:16px;border-radius:50%;flex:none;box-shadow:0 0 0 2px rgba(255,255,255,.15)}
.hp-big .hp-dot{width:22px;height:22px}
.hp-sw{width:56px;height:32px;border-radius:16px;background:#3a3d43;position:relative;flex:none;border:0;cursor:pointer}
.hp-sw::after{content:"";position:absolute;top:4px;left:4px;width:24px;height:24px;border-radius:50%;background:#e9e9ec;transition:left .12s}
.hp-sw.on{background:#34c759}.hp-sw.on::after{left:28px}
.hp-big .hp-sw{width:92px;height:52px;border-radius:26px}.hp-big .hp-sw::after{width:42px;height:42px;top:5px;left:5px}.hp-big .hp-sw.on::after{left:45px}
.hp-rng{width:100%;margin:10px 0 4px;-webkit-appearance:none;appearance:none;height:40px;border-radius:12px;background:#25272c;outline:none}
.hp-big .hp-rng{height:64px;border-radius:18px}
.hp-rng::-webkit-slider-thumb{-webkit-appearance:none;width:30px;height:40px;border-radius:10px;background:#f0a63a;cursor:pointer}
.hp-big .hp-rng::-webkit-slider-thumb{width:46px;height:64px;border-radius:16px}
.hp-sws{display:grid;grid-template-columns:repeat(9,1fr);gap:8px;margin:10px 0}
.hp-sws button{aspect-ratio:1;border-radius:12px;border:0;cursor:pointer}
.hp-big .hp-sws{grid-template-columns:repeat(6,1fr);gap:12px}
.hp-np{display:flex;gap:14px;align-items:center;margin:6px 0 4px}
.hp-np img,.hp-np i{width:64px;height:64px;border-radius:12px;object-fit:cover;background:#25272c;flex:none}
.hp-big .hp-np img,.hp-big .hp-np i{width:96px;height:96px}
.hp-np b{display:block;font-size:17px}.hp-np span{color:#a3a6ad;font-size:14px}
.hp-big .hp-np b{font-size:23px}.hp-big .hp-np span{font-size:18px}
.hp-x{margin-left:auto;background:#25272c;border:0;color:#f2efe8;width:40px;height:40px;border-radius:12px;font-size:20px;cursor:pointer}
.hp-big .hp-x{width:56px;height:56px;font-size:26px}
`;
const SWATCH = ["#ff3b30", "#ff6a00", "#ff9500", "#ffcc00", "#a8e05f", "#34c759", "#30b0c7", "#007aff", "#5856d6", "#af52de", "#ff2d55", "#ff8fb1"];

class HomePlan {
  constructor(el, opt){
    this.el = el; this.opt = opt || {}; this.home = { rooms: [], items: [] }; this.ov = {}; this.sigv = ""; this.V = null;
    if (!document.getElementById("hp-css")){ const s = document.createElement("style"); s.id = "hp-css"; s.textContent = CSS; document.head.appendChild(s); }
    el.classList.add("hp-wrap");
    this.sheet = document.createElement("div"); this.sheet.className = "hp-sheet" + (this.opt.big ? " hp-big" : "");
    this.sheet.innerHTML = `<div class="hp-in"></div>`;
    this.ev = this.opt.big ? "pointerup" : "click";        // Nest Hub: tryck gäller direkt när fingret lyfts
    this.sheet.addEventListener(this.ev, e => { if (e.target === this.sheet && Date.now() - (this._openAt || 0) > 450) this.close(); });
    document.body.appendChild(this.sheet);
    if (!this.opt.edit) this._wire();
    if (window.ResizeObserver) new ResizeObserver(() => this.update(true)).observe(el);
  }
  setHome(h){ this.home = Object.assign({ rooms: [], items: [] }, h || {}); this.update(true); }
  data(){ const d = (this.opt.data && this.opt.data()) || {}; return { st: d.st || {}, rooms: d.rooms || {}, vals: d.vals || {} }; }
  lamp(id){ return ((this.data().st.lamps) || []).find(l => String(l.id) === String(id)); }
  // lampans läge: det användaren just tryckt på gäller några sekunder (tills hubben läst av lampan igen)
  lampState(id){
    const st = (this.data().st.states || {})[String(id)] || {}, o = this.ov[id];
    const s = Object.assign({}, st, o && Date.now() < o.until ? o.s : {});
    s.col = s.kind === "color" && s.color ? s.color : whiteCol(s.temp);
    return s;
  }
  speakerNow(ref){ return this.data().rooms[ref] || {}; }
  // ---- ritning ----
  update(force){
    const W = this.el.clientWidth, H = this.el.clientHeight;
    if (!W || !H) return;
    const d = this.data(), h = this.home;
    const sig = JSON.stringify([W, H, this.opt.flat ? 1 : 0, this.opt.edit ? JSON.stringify(h) + JSON.stringify(this.opt.view || {}) : h._rev || h,
      (h.items || []).filter(t => t.type === "lamp" || t.type === "strip").map(t => { const s = this.lampState(t.ref); return [s.on, s.col, s.dim]; }),
      (h.items || []).filter(t => t.type === "speaker" || t.type === "blaupunkt").map(t => { const n = this.speakerNow(t.ref); return [n.playing, n.title]; }),
      d.vals.screen, d.vals.jalusi]);
    if (!force && sig === this.sigv) return;
    const changed = sig !== this.sigv;
    this.sigv = sig;
    this.el.innerHTML = this.render(W, H);
    if (changed) this.refreshSheet();
  }
  bounds(){
    const h = this.home; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const add = (x, y, w, d) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + d); };
    (h.rooms || []).forEach(r => add(r.x, r.y, r.w, r.h));
    (h.items || []).forEach(t => { const f = foot(t); add(f.x, f.y, f.w, f.d); });
    if (x0 > x1) return { x0: 0, y0: 0, x1: 8, y1: 6 };
    return { x0: x0 - WALL_T, y0: y0 - WALL_T, x1: x1 + WALL_T, y1: y1 + WALL_T };
  }
  view(W, H){
    if (this.opt.edit && this.opt.view) return Object.assign({ K: 1, Hk: 0 }, this.opt.view);
    const flat = this.opt.flat, K = flat ? 1 : .66, Hk = flat ? 0 : .7, b = this.bounds(), pad = this.opt.big ? 14 : 18;
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0, up = 1.0 * Hk;
    const S = Math.min((W - 2 * pad) / bw, (H - 2 * pad) / (bh * K + up));
    return { S, K, Hk, ox: pad + (W - 2 * pad - bw * S) / 2 - b.x0 * S, oy: pad + up * S + (H - 2 * pad - S * (bh * K + up)) / 2 - b.y0 * S * K };
  }
  render(W, H){
    const h = this.home, V = this.V = this.view(W, H), { S, K, Hk, ox, oy } = V, edit = !!this.opt.edit, big = !!this.opt.big;
    if (!(h.rooms || []).length && !(h.items || []).length && !edit)
      return `<div class="hp-empty">Planritningen är tom.<br>Rita upp hemmet på datorn: öppna /hem och tryck Redigera.</div>`;
    const X = x => ox + x * S, Y = (y, z) => oy + y * S * K - (z || 0) * S * Hk;
    const out = [], defs = [], solids = [], flats = [], tops = [], labels = [];
    const n = v => Math.round(v * 10) / 10;
    // golvmönster
    const pat = (id, base, inner) => defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" ${inner}`);
    const pw = S * .9, ph = S * .18 * K;
    pat("hp-tra", "", `width="${n(pw)}" height="${n(ph * 2)}"><rect width="${n(pw)}" height="${n(ph * 2)}" fill="${FLOORS.tra[1]}"/><path d="M0 ${n(ph)}H${n(pw)}M0 ${n(ph * 2)}H${n(pw)}M${n(pw * .3)} 0V${n(ph)}M${n(pw * .8)} ${n(ph)}V${n(ph * 2)}" stroke="#6e4825" stroke-width="1" opacity=".55"/></pattern>`);
    pat("hp-ljust", "", `width="${n(pw)}" height="${n(ph * 2)}"><rect width="${n(pw)}" height="${n(ph * 2)}" fill="${FLOORS.ljust[1]}"/><path d="M0 ${n(ph)}H${n(pw)}M0 ${n(ph * 2)}H${n(pw)}M${n(pw * .3)} 0V${n(ph)}M${n(pw * .8)} ${n(ph)}V${n(ph * 2)}" stroke="#9c7650" stroke-width="1" opacity=".5"/></pattern>`);
    pat("hp-ek", "", `width="${n(pw)}" height="${n(ph * 2)}"><rect width="${n(pw)}" height="${n(ph * 2)}" fill="${FLOORS.ek[1]}"/><path d="M0 ${n(ph)}H${n(pw)}M0 ${n(ph * 2)}H${n(pw)}M${n(pw * .3)} 0V${n(ph)}M${n(pw * .8)} ${n(ph)}V${n(ph * 2)}" stroke="#4a2c15" stroke-width="1" opacity=".55"/></pattern>`);
    const tw = S * .3, th = S * .3 * K;
    pat("hp-klinker", "", `width="${n(tw * 2)}" height="${n(th * 2)}"><rect width="${n(tw * 2)}" height="${n(th * 2)}" fill="#e6e2d9"/><rect width="${n(tw)}" height="${n(th)}" fill="#2c2d31"/><rect x="${n(tw)}" y="${n(th)}" width="${n(tw)}" height="${n(th)}" fill="#2c2d31"/></pattern>`);
    const kw = S * .15, kh = S * .15 * K;
    pat("hp-kakel", "", `width="${n(kw)}" height="${n(kh)}"><rect width="${n(kw)}" height="${n(kh)}" fill="${FLOORS.kakel[1]}"/><path d="M0 0H${n(kw)}M0 0V${n(kh)}" stroke="#aab5bb" stroke-width="1"/></pattern>`);
    const floorFill = f => ["tra", "ljust", "ek", "klinker", "kakel"].includes(f) ? `url(#hp-${f})` : (FLOORS[f] || FLOORS.tra)[1];
    if (edit && h.bg && h.bg.on && h.bg.w > 0)
      out.push(`<image href="/api/home-bg?r=${esc(h.bg.rev || 0)}" x="${n(X(+h.bg.x || 0))}" y="${n(Y(+h.bg.y || 0))}" width="${n(h.bg.w * S)}" preserveAspectRatio="xMinYMin" opacity="${(+h.bg.op || 50) / 100}"/>`);
    // lampor: vilka lyser, i vilket rum
    const lit = {}, glows = [];
    for (const t of h.items || []){
      if (t.type !== "lamp" && t.type !== "strip") continue;
      const s = this.lampState(t.ref), f = foot(t), cx = f.x + f.w / 2, cy = f.y + f.d / 2, rm = roomAt(h, cx, cy);
      if (!s.on) continue;
      if (rm) lit[rm.id] = (lit[rm.id] || 0) + 1;
      const pts = t.type === "strip" ? [.15, .5, .85].map(a => f.w >= f.d ? [f.x + f.w * a, cy] : [cx, f.y + f.d * a]) : [[cx, cy]];
      const rad = (t.type === "strip" ? 1.0 : 1.4) + 2.6 * Math.max(5, s.dim || 100) / 100;
      pts.forEach(p => glows.push({ x: p[0], y: p[1], r: rad, col: s.col, a: .35 + .45 * Math.max(5, s.dim || 100) / 100, rm }));
    }
    // golv
    for (const r of h.rooms || []){
      out.push(`<rect data-k="room:${esc(r.id)}" x="${n(X(r.x))}" y="${n(Y(r.y))}" width="${n(r.w * S)}" height="${n(r.h * S * K)}" fill="${floorFill(r.floor)}"${edit && h.bg && h.bg.on ? ` opacity=".55"` : ""}/>`);
      defs.push(`<clipPath id="hp-c-${esc(r.id)}"><rect x="${n(X(r.x))}" y="${n(Y(r.y))}" width="${n(r.w * S)}" height="${n(r.h * S * K)}"/></clipPath>`);
    }
    // platta saker på golvet (mattor, trösklar)
    const parts = [];
    for (const t of h.items || []){
      const T = TYPES[t.type]; if (!T) continue;
      const st = (t.type === "lamp" || t.type === "strip") ? this.lampState(t.ref) : null;
      T.parts(+t.w, +t.d, t.color || T.color || "#888", t, st).forEach(p => parts.push(Object.assign(place(t, p), { it: t, flat: T.flat })));
    }
    parts.filter(p => p.flat).forEach(p => flats.push(p));
    flats.forEach(p => out.push(this._box(p, X, Y, S, K, Hk)));
    // mörker i släckta rum och ljuset från lamporna
    if (!edit){
      for (const r of h.rooms || []) if (!lit[r.id] && r.floor !== "ute" && r.floor !== "gras")
        out.push(`<rect x="${n(X(r.x))}" y="${n(Y(r.y))}" width="${n(r.w * S)}" height="${n(r.h * S * K)}" fill="#05060a" opacity=".42" pointer-events="none"/>`);
      glows.forEach((g, i) => {
        defs.push(`<radialGradient id="hp-g${i}"><stop offset="0" stop-color="${g.col}" stop-opacity="${g.a.toFixed(2)}"/><stop offset=".45" stop-color="${g.col}" stop-opacity="${(g.a * .45).toFixed(2)}"/><stop offset="1" stop-color="${g.col}" stop-opacity="0"/></radialGradient>`);
        out.push(`<ellipse cx="${n(X(g.x))}" cy="${n(Y(g.y))}" rx="${n(g.r * S)}" ry="${n(g.r * S * K)}" fill="url(#hp-g${i})"${g.rm ? ` clip-path="url(#hp-c-${esc(g.rm.id)})"` : ""} pointer-events="none"/>`);
      });
    }
    // allt som står: väggar, möbler, enheter, bakifrån och fram
    parts.filter(p => !p.flat).forEach(p => solids.push(p));
    walls(h).forEach(w => solids.push(w));
    solids.sort((a, b) => (a.y + a.d) - (b.y + b.d) || a.z - b.z);
    solids.forEach(p => out.push(this._box(p, X, Y, S, K, Hk)));
    // markeringar ovanpå: lampknappar, musik, text
    const d = this.data();
    for (const t of h.items || []){
      const f = foot(t), cx = f.x + f.w / 2, cy = f.y + f.d / 2;
      if (t.type === "lamp" || t.type === "strip"){
        const s = this.lampState(t.ref), L = this.lamp(t.ref), top = t.type === "strip" ? .05 : t.shape === "golv" ? 1.5 : t.shape === "bord" ? 1.0 : t.shape === "vagg" ? 1.1 : .02;
        const rr = big ? 13 : 9, px = X(cx), py = Y(cy, top);
        tops.push(`<g data-k="item:${esc(t.id)}"><circle cx="${n(px)}" cy="${n(py)}" r="${rr + (big ? 12 : 8)}" fill="transparent"/>
          <circle cx="${n(px)}" cy="${n(py)}" r="${rr}" fill="${s.on ? s.col : "#26282d"}" stroke="${s.on ? "#fff" : "#8a8d94"}" stroke-width="${big ? 2.5 : 2}"${L ? "" : ` stroke-dasharray="3 3"`}/>
          ${s.on ? "" : `<path d="M${n(px - rr * .35)} ${n(py)}h${n(rr * .7)}" stroke="#8a8d94" stroke-width="2" stroke-linecap="round"/>`}</g>`);
      } else if (t.type === "speaker" || t.type === "blaupunkt" || t.type === "nesthub"){
        const nw = t.ref ? this.speakerNow(t.ref) : {}, hgt = t.type === "blaupunkt" ? .82 : t.type === "nesthub" ? .6 : .4;
        tops.push(`<rect data-k="item:${esc(t.id)}" x="${n(X(f.x) - 6)}" y="${n(Y(f.y, hgt) - 6)}" width="${n(f.w * S + 12)}" height="${n(f.d * S * K + hgt * S * Hk + 12)}" fill="transparent"/>`);
        if (nw.playing && (t.type === "speaker" || t.type === "blaupunkt")){
          const px = X(cx), py = Y(f.y, hgt) - (big ? 16 : 12);
          tops.push(`<g pointer-events="none"><circle cx="${n(px)}" cy="${n(py)}" r="${big ? 13 : 10}" fill="#f0a63a"/><text x="${n(px)}" y="${n(py + (big ? 5 : 4))}" text-anchor="middle" font-size="${big ? 15 : 12}" font-weight="800" fill="#1a1204">♪</text></g>`);
        }
      } else if (t.type === "text"){
        labels.push(`<text x="${n(X(cx))}" y="${n(Y(cy) + 5)}" text-anchor="middle" font-size="${big ? 16 : 13}" font-weight="700" fill="#e9e6df" stroke="#0d0e10" stroke-width="3" paint-order="stroke">${esc(t.name || "Text")}</text>`);
      } else if (edit && TYPES[t.type] && TYPES[t.type].cut){
        out.push(`<rect x="${n(X(f.x))}" y="${n(Y(f.y))}" width="${n(f.w * S)}" height="${n(f.d * S)}" fill="${TYPES[t.type].cut === 2 ? "#7fc4ef" : "#e3c48f"}" opacity=".8"/>`);
      }
    }
    // rummens namn: hur många lampor som lyser och vad som spelas där
    const fs = Math.max(11, Math.min(big ? 17 : 15, S * .3)), fs2 = fs * .8;
    for (const r of h.rooms || []){
      if (r.name === "" || r.hideName) continue;
      const inR = (h.items || []).filter(t => { const f = foot(t); const rm = roomAt(h, f.x + f.w / 2, f.y + f.d / 2); return rm && rm.id === r.id; });
      const lamps = inR.filter(t => t.type === "lamp" || t.type === "strip"), on = lamps.filter(t => this.lampState(t.ref).on).length;
      const music = inR.filter(t => (t.type === "speaker" || t.type === "blaupunkt") && t.ref).map(t => this.speakerNow(t.ref)).find(x => x.playing);
      let sub = edit ? `${r1(r.w)} × ${r1(r.h)} m` : lamps.length ? (on ? `${on} av ${lamps.length} tänd${on > 1 ? "a" : ""}` : "släckt") : "";
      if (!edit && music) sub = "♪ " + (music.title || "spelar") + (sub ? " · " + sub : "");
      const name = r.name || "Rum", wch = Math.max(name.length * fs * .6, sub.length * fs2 * .55) + 22, hh = sub ? fs + fs2 + 16 : fs + 12;
      const cx = X(r.x + r.w / 2), cy = Y(r.y + r.h * .42) - hh / 2;
      if (r.w * S < 40) continue;
      labels.push(`<g pointer-events="none"><rect x="${n(cx - wch / 2)}" y="${n(cy)}" width="${n(wch)}" height="${n(hh)}" rx="${n(hh / 2.4)}" fill="#111215" opacity="${edit ? .55 : .74}"/>
        <text x="${n(cx)}" y="${n(cy + fs + 4)}" text-anchor="middle" font-size="${n(fs)}" font-weight="750" fill="#f2efe8">${esc(name)}</text>
        ${sub ? `<text x="${n(cx)}" y="${n(cy + fs + fs2 + 9)}" text-anchor="middle" font-size="${n(fs2)}" font-weight="650" fill="${on ? "#f6c46a" : "#a3a6ad"}">${esc(sub.length > 34 ? sub.slice(0, 33) + "…" : sub)}</text>` : ""}</g>`);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><defs>${defs.join("")}</defs>${out.join("")}${tops.join("")}${labels.join("")}</svg>`;
  }
  _box(p, X, Y, S, K, Hk){
    const n = v => Math.round(v * 10) / 10, z0 = p.z || 0, z1 = z0 + (p.h || 0), dk = p.it && !this.opt.edit ? ` data-k="item:${esc(p.it.id)}"` : p.it ? ` data-k="item:${esc(p.it.id)}"` : "";
    const x = X(p.x), w = p.w * S, yt = Y(p.y, z1), ht = p.d * S * K, yf = Y(p.y + p.d, z1), hf = (z1 - z0) * S * Hk;
    const top = p.glass ? p.c : p.c, front = p.glass ? p.c : (p.wall ? "#a9a397" : shade(p.c, -.3));
    const wallTop = p.wall && !p.glass ? "#16171b" : top;
    let s = "";
    if (p.ell){
      const cx = x + w / 2, rx = w / 2, ry = ht / 2;
      if (hf > .5) s += `<path d="M${n(x)} ${n(yt + ry)}V${n(yt + ry + hf)}A${n(rx)} ${n(ry)} 0 0 0 ${n(x + w)} ${n(yt + ry + hf)}V${n(yt + ry)}Z" fill="${front}"/>`;
      s += `<ellipse cx="${n(cx)}" cy="${n(yt + ry)}" rx="${n(rx)}" ry="${n(Math.max(.5, ry))}" fill="${top}" stroke="rgba(0,0,0,.25)" stroke-width=".7"/>`;
      return `<g${dk}>${s}</g>`;
    }
    if (hf > .3) s += `<rect x="${n(x)}" y="${n(yf)}" width="${n(Math.max(.6, w))}" height="${n(hf)}" fill="${front}"${p.glass ? "" : ` stroke="rgba(0,0,0,.28)" stroke-width=".6"`}/>`;
    s += `<rect x="${n(x)}" y="${n(yt)}" width="${n(Math.max(.6, w))}" height="${n(Math.max(.6, ht))}" fill="${wallTop}"${p.glass || p.wall ? "" : ` stroke="rgba(0,0,0,.25)" stroke-width=".6"`}/>`;
    if (p.front && hf > 4) s += this._front(p, x, yf, w, hf, n);
    else if (p.front === "bp" && this.opt.flat !== false && hf <= 4){
      const v = this.data().vals, on = v.screen === "on" && v.jalusi !== "closed";
      s += `<rect x="${n(x + w * .06)}" y="${n(yt + ht - 4)}" width="${n(w * .56)}" height="3" fill="${on ? "#8cc4ff" : "#3b2412"}"/>`;
    }
    return `<g${dk}>${s}</g>`;
  }
  // Blaupunkt-skåpets framsida: jalusin (stängd) eller skärmen (öppen, tänd eller släckt), och högtalartyget
  _front(p, x, y, w, h, n){
    if (p.front === "nest") return `<rect x="${n(x + w * .1)}" y="${n(y + h * .12)}" width="${n(w * .8)}" height="${n(h * .7)}" rx="1.5" fill="#15171b"/>`;
    const v = this.data().vals, closed = v.jalusi === "closed", on = v.screen === "on";
    const sx = x + w * .05, sw = w * .6, sy = y + h * .12, sh = h * .76;
    let s = "";
    if (closed){
      s += `<rect x="${n(sx)}" y="${n(sy)}" width="${n(sw)}" height="${n(sh)}" rx="2" fill="#5e3818"/>`;
      for (let i = 1; i < 18; i++) s += `<path d="M${n(sx + sw * i / 18)} ${n(sy + 1)}V${n(sy + sh - 1)}" stroke="#3e230d" stroke-width=".8"/>`;
    } else {
      s += `<rect x="${n(sx)}" y="${n(sy)}" width="${n(sw)}" height="${n(sh)}" rx="2" fill="#0d0f13" stroke="#2a1708" stroke-width="1.2"/>`;
      if (on) s += `<rect x="${n(sx + 2)}" y="${n(sy + 2)}" width="${n(sw - 4)}" height="${n(sh - 4)}" rx="2" fill="#6fa8f0" opacity=".85"/><rect x="${n(sx + sw * .15)}" y="${n(sy + sh * .55)}" width="${n(sw * .7)}" height="${n(sh * .25)}" fill="#f0a63a" opacity=".6"/>`;
    }
    const gx = x + w * .7, gw = w * .25;
    s += `<rect x="${n(gx)}" y="${n(sy)}" width="${n(gw)}" height="${n(sh)}" rx="2" fill="#cdb98f"/>`;
    for (let i = 1; i < 7; i++) s += `<path d="M${n(gx + 1)} ${n(sy + sh * i / 7)}H${n(gx + gw - 1)}" stroke="#a8946a" stroke-width=".7"/>`;
    return s;
  }
  // ---- tryck ----
  _wire(){
    const el = this.el; let down = null;
    el.addEventListener("pointerdown", e => {
      const k = e.target.closest && e.target.closest("[data-k]");
      down = { k: k ? k.dataset.k : "", x: e.clientX, y: e.clientY, t: Date.now() };
      clearTimeout(this._lt);
      if (down.k) this._lt = setTimeout(() => { if (down){ const k2 = down.k; down = null; this.tap(k2, true); } }, 550);
    });
    el.addEventListener("pointermove", e => { if (down && (Math.abs(e.clientX - down.x) > 14 || Math.abs(e.clientY - down.y) > 14)){ down = null; clearTimeout(this._lt); } });
    el.addEventListener("pointerup", () => { clearTimeout(this._lt); if (down && down.k) this.tap(down.k, false); down = null; });
    el.addEventListener("pointercancel", () => { clearTimeout(this._lt); down = null; });
  }
  tap(k, long){
    const [kind, id] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)], h = this.home;
    if (kind === "room"){ const r = (h.rooms || []).find(x => String(x.id) === id); if (r) this.roomSheet(r); return; }
    const t = (h.items || []).find(x => String(x.id) === id); if (!t) return;
    if (t.type === "lamp" || t.type === "strip"){
      if (!t.ref || !this.lamp(t.ref)){ this.toast("Lampan är inte kopplad"); return; }
      if (long) this.lampSheet(t.ref); else this.setLamp(t.ref, { on: !this.lampState(t.ref).on });
      return;
    }
    if (t.type === "speaker" && t.ref) return this.musicSheet(t.ref, t);
    if (t.type === "blaupunkt") return this.bpSheet(t);
    const f = foot(t), rm = roomAt(h, f.x + f.w / 2, f.y + f.d / 2);
    if (rm) this.roomSheet(rm);
  }
  toast(t){ if (this.opt.toast) this.opt.toast(t); }
  send(c){ if (this.opt.send) this.opt.send(c); }
  setLamps(map){
    for (const [id, s] of Object.entries(map)){ const o = this.ov[id]; this.ov[id] = { s: Object.assign({}, o && Date.now() < o.until ? o.s : {}, s), until: Date.now() + 9000 }; }
    this.send("lamps-set:" + JSON.stringify(map));
    this.update(true);
  }
  setLamp(id, s){ this.setLamps({ [id]: s }); }
  close(){ this.sheet.classList.remove("on"); this.cur = null; }
  _open(html, cur){ if (!this.sheet.classList.contains("on")) this._openAt = Date.now(); this.cur = cur; this.sheet.firstChild.innerHTML = html; this.sheet.classList.add("on"); this._bind(); }
  refreshSheet(){ if (this.cur && this.sheet.classList.contains("on") && !this._sliding) this.cur(); }
  _bind(){
    const box = this.sheet.firstChild;
    box.querySelectorAll("[data-a]").forEach(b => b.addEventListener(this.ev, e => { e.stopPropagation(); e.preventDefault();
      if (Date.now() - (this._openAt || 0) < 450) return;          // fingret som just öppnade bladet ska inte trycka på något i det
      this._act(b.dataset.a, b); }));
    box.querySelectorAll("input[data-r]").forEach(r => {
      r.oninput = () => { this._sliding = true; clearTimeout(r._t); r._t = setTimeout(() => this._range(r.dataset.r, +r.value), 140); };
      r.onchange = () => { this._range(r.dataset.r, +r.value); setTimeout(() => { this._sliding = false; }, 600); };
    });
  }
  _act(a, b){
    const [op, ...rest] = a.split("|"), arg = rest.join("|");
    if (op === "x") return this.close();
    if (op === "lt"){ this.setLamp(arg, { on: !this.lampState(arg).on }); this.refreshSheet(); return; }
    if (op === "lo"){ return this.lampSheet(arg); }
    if (op === "all"){ const [on, ...ids] = arg.split(","); const m = {}; ids.forEach(i => m[i] = { on: on === "1" }); this.setLamps(m); this.refreshSheet(); return; }
    if (op === "lc"){ const [id, c] = arg.split(","); this.setLamp(id, c[0] === "#" ? { on: true, kind: "color", color: c } : { on: true, kind: "white", temp: +c }); this.refreshSheet(); return; }
    if (op === "so"){ const [room, act] = arg.split(","); this.send("sonos:" + JSON.stringify({ room, action: act, value: null })); return; }
    if (op === "scr"){ this.send("screen-toggle"); this.toast("Blaupunkt-skärmen"); return; }
    if (op === "mu"){ const t = (this.home.items || []).find(x => String(x.id) === arg); if (t) this.musicSheet(t.ref, t); }
  }
  _range(key, v){
    const [op, id] = key.split("|");
    if (op === "dim") this.setLamp(id, { on: true, dim: v });
    if (op === "tmp") this.setLamp(id, { on: true, kind: "white", temp: v });
    if (op === "vol") this.send("sonos:" + JSON.stringify({ room: id, action: "vol", value: v }));
  }
  _hdr(title, sub){ return `<h3>${esc(title)}<button class="hp-x" data-a="x">✕</button></h3>${sub ? `<div class="hp-sub">${esc(sub)}</div>` : ""}`; }
  _lampRow(id){
    const L = this.lamp(id) || { name: "Lampa" }, s = this.lampState(id);
    return `<div class="hp-l" data-a="lo|${esc(id)}"><span class="hp-dot" style="background:${s.on ? s.col : "#33363c"}"></span><b>${esc(L.name)}</b><span style="color:#a3a6ad">${s.on ? (s.dim ? s.dim + " %" : "tänd") : "släckt"}</span><button class="hp-sw${s.on ? " on" : ""}" data-a="lt|${esc(id)}"></button></div>`;
  }
  roomSheet(r){
    const h = this.home, inR = (h.items || []).filter(t => { const f = foot(t); const rm = roomAt(h, f.x + f.w / 2, f.y + f.d / 2); return rm && rm.id === r.id; });
    const ids = [...new Set(inR.filter(t => (t.type === "lamp" || t.type === "strip") && t.ref && this.lamp(t.ref)).map(t => String(t.ref)))];
    const spk = inR.filter(t => (t.type === "speaker" || t.type === "blaupunkt") && t.ref);
    const refs = [...new Set(spk.map(t => t.ref))];
    const on = ids.filter(i => this.lampState(i).on).length;
    let html = this._hdr(r.name || "Rum", ids.length ? `${on} av ${ids.length} lampor tända` : "Inga lampor utplacerade här");
    if (ids.length) html += `<div class="hp-row"><button class="hp-b" data-a="all|1,${ids.join(",")}">Tänd allt</button><button class="hp-b" data-a="all|0,${ids.join(",")}">Släck allt</button></div>` + ids.map(i => this._lampRow(i)).join("");
    refs.forEach(ref => { const nw = this.speakerNow(ref), t = spk.find(x => x.ref === ref);
      html += `<div class="hp-l" data-a="mu|${esc(t.id)}"><span class="hp-dot" style="background:${nw.playing ? "#f0a63a" : "#33363c"}"></span><b>${esc(ref)}</b><span style="color:#a3a6ad">${esc(nw.playing ? (nw.title || "spelar") : "tyst")}</span></div>`; });
    if (inR.some(t => t.type === "blaupunkt")) html += `<div class="hp-row"><button class="hp-b" data-a="scr">Blaupunkt-skärmen på/av</button></div>`;
    this._open(html, () => this.roomSheet(r));
  }
  lampSheet(id){
    const L = this.lamp(id) || { name: "Lampa" }, s = this.lampState(id);
    let html = this._hdr(L.name, L.room || "");
    html += `<div class="hp-row"><button class="hp-b${s.on ? " on" : ""}" data-a="lt|${esc(id)}">${s.on ? "Tänd · tryck för att släcka" : "Släckt · tryck för att tända"}</button></div>`;
    if (!L.outlet){
      html += `<div class="hp-sub" style="margin:12px 0 0">Ljusstyrka</div><input class="hp-rng" type="range" min="1" max="100" value="${s.dim || 60}" data-r="dim|${esc(id)}">`;
      if (L.color || L.tapo) html += `<div class="hp-sws">${[["15", whiteCol(15)], ["45", whiteCol(45)], ["80", whiteCol(80)]].map(([t, c]) => `<button style="background:${c}" data-a="lc|${esc(id)},${t}"></button>`).join("")}${SWATCH.map(c => `<button style="background:${c}" data-a="lc|${esc(id)},${c}"></button>`).join("")}</div>`;
      else if (L.temp) html += `<div class="hp-sub" style="margin:12px 0 0">Varmt – kallt</div><input class="hp-rng" type="range" min="0" max="100" value="${s.temp ?? 40}" data-r="tmp|${esc(id)}">`;
    }
    this._open(html, () => this.lampSheet(id));
  }
  musicSheet(ref, t){
    const nw = this.speakerNow(ref), r = JSON.stringify(ref).slice(1, -1);
    let html = this._hdr(ref, t && t.name ? t.name : "Sonos");
    html += `<div class="hp-np">${nw.art ? `<img src="${esc(nw.art)}" alt="">` : "<i></i>"}<div><b>${esc(nw.title || (nw.playing ? "Spelar" : "Inget spelas"))}</b><span>${esc(nw.artist || "")}</span></div></div>
      <div class="hp-row"><button class="hp-b" data-a="so|${esc(r)},prev">⏮</button><button class="hp-b on" data-a="so|${esc(r)},toggle">${nw.playing ? "Pausa" : "Spela"}</button><button class="hp-b" data-a="so|${esc(r)},next">⏭</button></div>
      <div class="hp-sub" style="margin:12px 0 0">Volym</div><input class="hp-rng" type="range" min="0" max="100" value="${nw.vol ?? 20}" data-r="vol|${esc(ref)}">`;
    this._open(html, () => this.musicSheet(ref, t));
  }
  bpSheet(t){
    const v = this.data().vals, nw = t.ref ? this.speakerNow(t.ref) : {};
    let html = this._hdr("Blaupunkt", `Skärmen ${v.screen === "on" ? "på" : v.screen === "off" ? "av" : "–"} · jalusin ${v.jalusi === "open" ? "öppen" : v.jalusi === "closed" ? "stängd" : "okänd"}`);
    html += `<div class="hp-row"><button class="hp-b${v.screen === "on" ? " on" : ""}" data-a="scr">Skärmen ${v.screen === "on" ? "på · tryck för att släcka" : "av · tryck för att tända"}</button></div>`;
    if (t.ref){ const r = JSON.stringify(t.ref).slice(1, -1);
      html += `<div class="hp-np">${nw.art ? `<img src="${esc(nw.art)}" alt="">` : "<i></i>"}<div><b>${esc(nw.title || (nw.playing ? "Spelar" : "Inget spelas"))}</b><span>${esc([nw.artist, t.ref].filter(Boolean).join(" · "))}</span></div></div>
        <div class="hp-row"><button class="hp-b" data-a="so|${esc(r)},prev">⏮</button><button class="hp-b on" data-a="so|${esc(r)},toggle">${nw.playing ? "Pausa" : "Spela"}</button><button class="hp-b" data-a="so|${esc(r)},next">⏭</button></div>
        <input class="hp-rng" type="range" min="0" max="100" value="${nw.vol ?? 20}" data-r="vol|${esc(t.ref)}">`; }
    this._open(html, () => this.bpSheet(t));
  }
}
HomePlan.TYPES = TYPES; HomePlan.FLOORS = FLOORS; HomePlan.SHAPES = SHAPES; HomePlan.foot = foot; HomePlan.roomAt = roomAt; HomePlan.WALL_T = WALL_T;
window.HomePlan = HomePlan;
})();
