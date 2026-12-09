/* Hemmet – fastigheten runt lägenheten: tegelfasad med ett uppsprängt hål där lägenheten syns.
   Allt ritas med procedurella texturer (tegel, puts, takpannor, betong, trä) med normal maps,
   solljus med skuggor och miljöljus. Mått i cm, husets ram: x åt höger längs gaveln (0 = husets högra hörn),
   y upp (0 = lägenhetens golv), z ut från gaveln (0 = gavelns insida, T = utsida). */
(function(){
"use strict";
const THREE = window.BP3D && window.BP3D.THREE;
if (!THREE) return;

// ---------- slump och texturer ----------
function rng(seed){ let s = (seed | 0) % 2147483647; if (s <= 0) s += 2147483646; return () => (s = s * 16807 % 2147483647) / 2147483647; }
function cnv(w, h){ const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
function tex(c, srgb, rx, ry){ const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.repeat.set(rx || 1, ry || 1); return t; }
function normalFrom(hc, k){
  const w = hc.width, h = hc.height, src = hc.getContext("2d").getImageData(0, 0, w, h).data, out = cnv(w, h), g = out.getContext("2d"), img = g.createImageData(w, h), d = img.data;
  const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++){
    const dx = (H(x + 1, y) - H(x - 1, y)) * k, dy = (H(x, y + 1) - H(x, y - 1)) * k, l = Math.hypot(dx, dy, 1), i = (y * w + x) * 4;
    d[i] = (-dx / l * .5 + .5) * 255; d[i + 1] = (dy / l * .5 + .5) * 255; d[i + 2] = (1 / l * .5 + .5) * 255; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); return out;
}
function wrapRect(g, x, y, w, h, W){ g.fillRect(x, y, w, h); if (x + w > W) g.fillRect(x - W, y, w, h); if (x < 0) g.fillRect(x + W, y, w, h); }
function speck(g, R, x, y, w, h, n, dark, light, a){ for (let k = 0; k < n; k++){ g.fillStyle = `rgba(${R() < .5 ? dark : light},${R() * a})`; g.fillRect(x + R() * w, y + R() * h, 1 + R() * 3, 1 + R() * 2); } }

let _T = null;
function textures(){
  if (_T) return _T;
  const T = {};
  // tegel: 2048 × 1024 px = 200 × 100 cm, 14 skift, kopplag i var sjunde
  { const R = rng(11), W = 2048, Hh = 1024, c = cnv(W, Hh), hc = cnv(W, Hh), g = c.getContext("2d"), h = hc.getContext("2d");
    g.fillStyle = "#a99d8f"; g.fillRect(0, 0, W, Hh); speck(g, R, 0, 0, W, Hh, 90000, "60,55,50", "220,214,204", .35);
    h.fillStyle = "#2a2a2a"; h.fillRect(0, 0, W, Hh);
    for (let k = 0; k < 36000; k++){ const v = 20 + R() * 40 | 0; h.fillStyle = `rgb(${v},${v},${v})`; h.fillRect(R() * W, R() * Hh, 2, 2); }
    const rows = 14, rh = Hh / rows, m = 9;
    for (let r = 0; r < rows; r++){
      const header = r % 7 === 3, bw = header ? 128 : 256, off = header ? 32 : (r % 2 ? 128 : 0);
      for (let x = -off; x < W; x += bw){
        const x0 = x + m / 2, y0 = Math.round(r * rh + m / 2), w = bw - m, hh = Math.round(rh - m);
        const burnt = R() < .09, hue = 4 + R() * 13, sat = 40 + R() * 22, lig = burnt ? 17 + R() * 7 : 27 + R() * 15;
        g.fillStyle = `hsl(${hue},${sat}%,${lig}%)`; wrapRect(g, x0, y0, w, hh, W);
        // fläckar, sotiga kanter, ljusare mitt
        const gr = g.createLinearGradient(0, y0, 0, y0 + hh); gr.addColorStop(0, "rgba(255,220,190,.08)"); gr.addColorStop(.5, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(0,0,0,.18)");
        g.fillStyle = gr; wrapRect(g, x0, y0, w, hh, W);
        for (let k = 0; k < w * hh / 40; k++){ const px = x0 + R() * w, py = y0 + R() * hh; g.fillStyle = `rgba(${R() < .55 ? "25,10,6" : "255,215,185"},${R() * .2})`; wrapRect(g, px, py, 1 + R() * 4, 1 + R() * 2, W); }
        if (R() < .25){ g.fillStyle = `rgba(30,30,30,${.08 + R() * .12})`; wrapRect(g, x0 + R() * w * .5, y0, w * (.3 + R() * .5), hh, W); }
        g.strokeStyle = "rgba(0,0,0,.25)"; g.lineWidth = 2; g.strokeRect(x0 + 1, y0 + 1, w - 2, hh - 2);
        const hv = 175 + R() * 40 | 0; h.fillStyle = `rgb(${hv},${hv},${hv})`; wrapRect(h, x0 + 2, y0 + 2, w - 4, hh - 4, W);
        h.fillStyle = `rgb(${hv + 25},${hv + 25},${hv + 25})`; wrapRect(h, x0 + 6, y0 + 5, w - 12, hh - 10, W);
        for (let k = 0; k < w * hh / 90; k++){ const v = hv - 40 - R() * 60 | 0; h.fillStyle = `rgb(${v},${v},${v})`; wrapRect(h, x0 + R() * w, y0 + R() * hh, 1 + R() * 3, 1 + R() * 3, W); }
        if (R() < .12){ h.fillStyle = "rgb(90,90,90)"; wrapRect(h, x0 + R() * w, y0, 6 + R() * 18, 4 + R() * 8, W); }   // kantstött
      }
    }
    // smuts och kalkutfällningar i stor skala, rinnränder
    for (let k = 0; k < 26; k++){ const x = R() * W, y = R() * Hh, r = 80 + R() * 260, gr = g.createRadialGradient(x, y, 0, x, y, r), dark = R() < .65;
      gr.addColorStop(0, dark ? `rgba(20,14,10,${.06 + R() * .1})` : `rgba(235,225,210,${.04 + R() * .07})`); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); }
    for (let k = 0; k < 18; k++){ const x = R() * W, w = 3 + R() * 10, gr = g.createLinearGradient(0, 0, 0, Hh); gr.addColorStop(0, `rgba(30,25,20,${.05 + R() * .08})`); gr.addColorStop(1, "rgba(30,25,20,0)"); g.fillStyle = gr; g.fillRect(x, 0, w, Hh * (.3 + R() * .7)); }
    const hb = cnv(W, Hh), bg = hb.getContext("2d"); bg.filter = "blur(1.5px)"; bg.drawImage(hc, 0, 0);
    T.brick = tex(c, true, .005, .01); T.brickN = tex(normalFrom(hb, 5), false, .005, .01);
  }
  // en enskild sten (för lösa stenar och brottkanter)
  { const R = rng(5), c = cnv(128, 64), g = c.getContext("2d"); g.fillStyle = "#8a4030"; g.fillRect(0, 0, 128, 64); speck(g, R, 0, 0, 128, 64, 900, "30,12,8", "255,210,180", .25);
    g.fillStyle = "rgba(190,180,168,.55)"; for (let k = 0; k < 14; k++) g.fillRect(R() * 128, R() < .5 ? 0 : 58, 6 + R() * 20, 6);
    T.one = tex(c, true); }
  // puts (insida) och brutet murbruk
  { const R = rng(21), c = cnv(512, 512), hc = cnv(512, 512), g = c.getContext("2d"), h = hc.getContext("2d");
    g.fillStyle = "#efebe4"; g.fillRect(0, 0, 512, 512); speck(g, R, 0, 0, 512, 512, 14000, "0,0,0", "255,255,255", .05);
    h.fillStyle = "#808080"; h.fillRect(0, 0, 512, 512); for (let k = 0; k < 9000; k++){ const v = 100 + R() * 70 | 0; h.fillStyle = `rgb(${v},${v},${v})`; h.beginPath(); h.arc(R() * 512, R() * 512, 1 + R() * 3, 0, 7); h.fill(); }
    const hb = cnv(512, 512), bg = hb.getContext("2d"); bg.filter = "blur(2px)"; bg.drawImage(hc, 0, 0);
    T.plaster = tex(c, true, .006, .006); T.plasterN = tex(normalFrom(hb, 2.5), false, .006, .006); }
  { const R = rng(31), c = cnv(512, 512), hc = cnv(512, 512), g = c.getContext("2d"), h = hc.getContext("2d");
    g.fillStyle = "#9d9a94"; g.fillRect(0, 0, 512, 512); speck(g, R, 0, 0, 512, 512, 30000, "40,38,36", "230,226,220", .3);
    for (let k = 0; k < 220; k++){ g.fillStyle = `rgba(${R() < .5 ? "70,66,62" : "200,196,190"},.5)`; g.beginPath(); g.arc(R() * 512, R() * 512, 1 + R() * 4, 0, 7); g.fill(); }
    h.fillStyle = "#777"; h.fillRect(0, 0, 512, 512); for (let k = 0; k < 6000; k++){ const v = 60 + R() * 120 | 0; h.fillStyle = `rgb(${v},${v},${v})`; h.fillRect(R() * 512, R() * 512, 1 + R() * 4, 1 + R() * 4); }
    T.concrete = tex(c, true, .008, .008); T.concreteN = tex(normalFrom(hc, 3), false, .008, .008); }
  // takpannor: 512 × 512 = 60 × 70 cm (två rader, fyra pannor i bredd)
  { const R = rng(41), c = cnv(512, 512), hc = cnv(512, 512), g = c.getContext("2d"), h = hc.getContext("2d");
    g.fillStyle = "#3a140c"; g.fillRect(0, 0, 512, 512); h.fillStyle = "#000"; h.fillRect(0, 0, 512, 512);
    for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++){
      const x0 = i * 128 + (r ? 64 : 0), y0 = r * 256, hue = 8 + R() * 8, l = 30 + R() * 10;
      for (let dx = 0; dx < 128; dx++){ const s = Math.sin(dx / 128 * Math.PI * 2), sh = .75 + .25 * s, hv = 120 + 100 * (.5 + .5 * s);
        g.fillStyle = `hsl(${hue},55%,${l * sh}%)`; wrapRect(g, x0 + dx, y0, 1, 248, 512);
        h.fillStyle = `rgb(${hv | 0},${hv | 0},${hv | 0})`; wrapRect(h, x0 + dx, y0, 1, 248, 512); }
      const gr = g.createLinearGradient(0, y0, 0, y0 + 250); gr.addColorStop(0, "rgba(0,0,0,.35)"); gr.addColorStop(.15, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(255,230,200,.06)");
      g.fillStyle = gr; wrapRect(g, x0, y0, 128, 250, 512); speck(g, R, x0, y0, 128, 250, 700, "20,10,5", "200,190,150", .18);
      if (R() < .4){ g.fillStyle = `rgba(80,90,50,${.15 + R() * .2})`; wrapRect(g, x0 + R() * 60, y0 + 150 + R() * 60, 30 + R() * 40, 20 + R() * 30, 512); }   // mossa
    }
    const hb = cnv(512, 512), bg = hb.getContext("2d"); bg.filter = "blur(1.5px)"; bg.drawImage(hc, 0, 0);
    T.roof = tex(c, true, 1 / 60, 1 / 70); T.roofN = tex(normalFrom(hb, 4), false, 1 / 60, 1 / 70); }
  // mörkt trä (balkongräcken), ljust trä (takstolar)
  for (const [k, base, seed] of [["wood", [28, 22, 16], 51], ["timber", [150, 112, 70], 52]]){
    const R = rng(seed), c = cnv(256, 256), g = c.getContext("2d"); g.fillStyle = `rgb(${base})`; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y++){ const v = (Math.sin(y * .35 + R() * .3) + Math.sin(y * .07)) * 6; g.fillStyle = `rgba(${v > 0 ? "255,230,200" : "0,0,0"},${Math.abs(v) / 120})`; g.fillRect(0, y, 256, 1); }
    speck(g, R, 0, 0, 256, 256, 2000, "0,0,0", "255,240,220", .12); T[k] = tex(c, true, .02, .02);
  }
  // gräs med mjuk kant
  { const R = rng(61), c = cnv(512, 512), g = c.getContext("2d"); g.fillStyle = "#2f4524"; g.fillRect(0, 0, 512, 512);
    for (let k = 0; k < 40000; k++){ const l = 18 + R() * 22; g.fillStyle = `hsla(${85 + R() * 30},${35 + R() * 25}%,${l}%,.6)`; g.fillRect(R() * 512, R() * 512, 1, 2 + R() * 4); }
    T.grass = tex(c, true, .004, .004); }
  { const c = cnv(256, 256), g = c.getContext("2d"), gr = g.createRadialGradient(128, 128, 20, 128, 128, 128); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(.6, "rgba(255,255,255,.8)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); T.fade = new THREE.CanvasTexture(c); }
  { const c = cnv(64, 64), g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,255,255,.9)"); gr.addColorStop(.4, "rgba(255,255,255,.35)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); T.dust = new THREE.CanvasTexture(c); }
  // fönster: gardin/inredning bakom glaset, tänt eller släckt
  for (const [k, lit] of [["winLit", true], ["winDark", false]]){
    const R = rng(lit ? 71 : 72), c = cnv(128, 128), g = c.getContext("2d");
    const gr = g.createLinearGradient(0, 0, 0, 128); if (lit){ gr.addColorStop(0, "#ffd9a0"); gr.addColorStop(1, "#c77a35"); } else { gr.addColorStop(0, "#2b3a4c"); gr.addColorStop(1, "#0d141d"); }
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    g.fillStyle = lit ? "rgba(120,60,20,.35)" : "rgba(255,255,255,.05)"; g.fillRect(0, 0, 22 + R() * 14, 128); g.fillRect(128 - 22 - R() * 14, 0, 40, 128);
    T[k] = new THREE.CanvasTexture(c); T[k].colorSpace = THREE.SRGBColorSpace;
  }
  // vävt tyg (normal map) och träådring (gråskala, färgas av möbelns färg)
  { const R = rng(81), c = cnv(256, 256), g = c.getContext("2d"); g.fillStyle = "#808080"; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 4) for (let x = 0; x < 256; x += 4){ const v = ((x / 4 + y / 4) % 2 ? 150 : 100) + R() * 30 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, y, 4, 4); }
    T.fabricN = tex(normalFrom(c, 2.2), false, 1, 1);
    const f = cnv(256, 256), fg = f.getContext("2d"); fg.fillStyle = "#fff"; fg.fillRect(0, 0, 256, 256); speck(fg, R, 0, 0, 256, 256, 9000, "0,0,0", "255,255,255", .08); T.fabric = tex(f, true, 1, 1); }
  { const R = rng(82), c = cnv(512, 512), g = c.getContext("2d"), hc = cnv(512, 512), h = hc.getContext("2d");
    for (let x = 0; x < 512; x++){ const w = Math.sin(x * .09 + Math.sin(x * .013) * 4) * .5 + .5, v = 170 + w * 60 + R() * 10 | 0; g.fillStyle = `rgb(${v},${v - 4},${v - 10})`; g.fillRect(x, 0, 1, 512); h.fillStyle = `rgb(${110 + w * 60 | 0},0,0)`; h.fillRect(x, 0, 1, 512); }
    for (let k = 0; k < 12; k++){ const x = R() * 512, y = R() * 512, gr = g.createRadialGradient(x, y, 2, x, y, 14 + R() * 10); gr.addColorStop(0, "rgba(60,40,20,.35)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x - 30, y - 30, 60, 60); }
    T.wood2 = tex(c, true, 1, 1); T.wood2N = tex(normalFrom(hc, 1.5), false, 1, 1); }
  return (_T = T);
}
// riktiga material på möblerna, efter materialets namn; färgen behålls
function detailMats(it){
  const T = textures(), ms = Array.isArray(it.material) ? it.material : [it.material];
  const out = ms.map(m => {
    if (!m || m.userData.hemDetail || m.emissive && /^(Ljus\d*|lamp|Jordglob|Skylt)$/.test(m.name || "")) return m;
    const n = (m.name || "").toLowerCase(), col = m.color ? m.color.clone() : new THREE.Color(0xffffff);
    let q = null;
    if (/tyg|fabric|carpet|cushion|textile|kudd|matta/.test(n)) q = new THREE.MeshStandardMaterial({ color: col, map: m.map || T.fabric, normalMap: T.fabricN, normalScale: new THREE.Vector2(.6, .6), roughness: .96, metalness: 0 });
    else if (/wood|trä|tra|ek|bok|plank|furu/.test(n)) q = new THREE.MeshStandardMaterial({ color: col, map: m.map || T.wood2, normalMap: T.wood2N, normalScale: new THREE.Vector2(.4, .4), roughness: .55, metalness: 0 });
    else if (/metal|metall|stål|steel|chrome|krom|black/.test(n)) q = new THREE.MeshStandardMaterial({ color: col, map: m.map || null, roughness: .32, metalness: .75 });
    else if (/glass|glas/.test(n)) q = new THREE.MeshPhysicalMaterial({ color: col, roughness: .04, metalness: 0, transmission: .0, transparent: true, opacity: .35, envMapIntensity: 1.4 });
    else if (/porslin|ceramic|toilet|sink|bath|white|vit/.test(n)) q = new THREE.MeshStandardMaterial({ color: col, map: m.map || null, roughness: .18, metalness: 0, envMapIntensity: 1.2 });
    if (!q) return m;
    q.name = m.name; q.userData.hemDetail = true; if (m.map && m.map.repeat){ q.map = m.map; } return q;
  });
  it.material = Array.isArray(it.material) ? out : out[0];
}

// lätta texturer för Nest Hub: små och snabba (de stora tar flera sekunder att räkna fram på en svag processor)
let _LT = null;
function liteTextures(){
  if (_LT) return _LT;
  const R = rng(11), c = cnv(256, 128), g = c.getContext("2d"); g.fillStyle = "#a99d8f"; g.fillRect(0, 0, 256, 128);
  for (let r = 0; r < 7; r++) for (let x = (r % 2 ? -32 : 0); x < 256; x += 64){ g.fillStyle = `hsl(${4 + R() * 13},${40 + R() * 22}%,${27 + R() * 15}%)`; wrapRect(g, x + 1, Math.round(r * 128 / 7) + 1, 62, Math.round(128 / 7) - 2, 256); }
  const brick = tex(c, true, .01, .02);
  const flat = {}, one = col => { if (!flat[col]){ const q = cnv(2, 2), h = q.getContext("2d"); h.fillStyle = col; h.fillRect(0, 0, 2, 2); flat[col] = tex(q, true); } return flat[col]; };
  const base = { brick, brickN: null, plasterN: null, concreteN: null, roofN: null, fabricN: null, wood2N: null };
  return (_LT = new Proxy(base, { get: (o, k) => k in o ? o[k] : (o[k] = one({ wood: "#3a2c22", timber: "#9a7048", roof: "#7a3020", concrete: "#9d9a94", winLit: "#ffcc88", winDark: "#22303f" }[k] || "#cfc9bf")) }));
}

// ---------- himmel som miljöljus ----------
function envMap(renderer){
  const s = new THREE.Scene(), geo = new THREE.SphereGeometry(100, 32, 16), col = [], p = geo.getAttribute("position");
  for (let i = 0; i < p.count; i++){ const y = p.getY(i) / 100, c = new THREE.Color();
    if (y > 0) c.setRGB(.55 + .2 * (1 - y), .62 + .15 * (1 - y), .78); else c.setRGB(.25, .21, .17);
    col.push(c.r, c.g, c.b); }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  s.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sun = new THREE.Mesh(new THREE.SphereGeometry(8, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 4.5, 3) })); sun.position.set(-50, 60, 50); s.add(sun);
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(s, .02); pm.dispose(); return rt.texture;
}

// ---------- hjälpare ----------
// trappstegad brottkant: punkter längs en linje där "ut"-värdet varierar (tegel-modul)
function stair(R, from, to, step, base, amp, q, smoothK){
  const n = Math.max(1, Math.round(Math.abs(to - from) / step)), dir = Math.sign(to - from) || 1, raw = [];
  for (let i = 0; i < n; i++) raw.push(R());
  const sm = raw.map((_, i) => { let s = 0, c = 0; for (let j = -smoothK; j <= smoothK; j++){ const v = raw[i + j]; if (v != null){ s += v; c++; } } return s / c; });
  const pts = [];
  for (let i = 0; i < n; i++){
    const a = from + dir * i * Math.abs(to - from) / n, b = from + dir * (i + 1) * Math.abs(to - from) / n;
    const v = Math.round((base(a) + (sm[i] - .5) * amp + (raw[i] - .5) * amp * .35) / q) * q;
    pts.push([a, v], [b, v]);
  }
  return pts;
}
function shapeOf(pts, holes){ const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))); (holes || []).forEach(h => s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], p[1]))))); return s; }
function basis(X, Y, Z, O){ const m = new THREE.Matrix4().makeBasis(X, Y, Z); m.setPosition(O); return m; }
function std(o){ return new THREE.MeshStandardMaterial(Object.assign({ roughness: .9, metalness: 0 }, o)); }

// ---------- husets ram från planen (samma regler som tidigare: gaveln är väggen med balkongdörren) ----------
function frame(hem){
  const fp = hem.bp.model.floorplan, corners = fp.getCorners(), walls = fp.getWalls(), rooms = hem.rooms();
  if (corners.length < 3 || !rooms.length || !hem.home || !hem.home.bp) return null;
  const pip = (x, z, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){ const a = poly[i], b = poly[j]; if ((a.y > z) !== (b.y > z) && x < (b.x - a.x) * (z - a.y) / (b.y - a.y) + a.x) c = !c; } return c; };
  const inRoom = (x, z) => rooms.find(r => pip(x, z, r.corners));
  let bp; try { bp = JSON.parse(hem.home.bp); } catch(e){ return null; }
  const onWall = d => { const res = [];
    for (const w of walls){
      const sx = w.getStartX(), sz = w.getStartY(), ex = w.getEndX(), ez = w.getEndY(), dx = ex - sx, dz = ez - sz, len = Math.hypot(dx, dz); if (len < 1) continue;
      const t = ((d.xpos - sx) * dx + (d.zpos - sz) * dz) / (len * len), dist = Math.abs((d.xpos - sx) * dz - (d.zpos - sz) * dx) / len;
      if (t < 0 || t > 1 || dist > 25) continue;
      const nx = dz / len, nz = -dx / len, mx = sx + dx * t, mz = sz + dz * t, a = inRoom(mx + nx * 30, mz + nz * 30), b = inRoom(mx - nx * 30, mz - nz * 30);
      if (!!a === !!b) continue; res.push({ room: a || b, n: a ? [-nx, -nz] : [nx, nz] });
    } return res; };
  let best = null;
  for (const d of (bp.items || []).filter(i => i.item_type === 7 && /door/i.test(i.model_url || "")))
    for (const w of onWall(d)){ const score = /vardag/i.test(hem.roomName(w.room)) ? 2 : 1; if (!best || score > best.score) best = { score, n: w.n, x: d.xpos, z: d.zpos }; }
  if (!best) return null;
  const [nx, nz] = best.n, rx = nz, rz = -nx;
  let rMin = 1e9, rMax = -1e9, nMin = 1e9, nMax = -1e9;
  corners.forEach(c => { const pr = c.x * rx + c.y * rz, pn = c.x * nx + c.y * nz; rMin = Math.min(rMin, pr); rMax = Math.max(rMax, pr); nMin = Math.min(nMin, pn); nMax = Math.max(nMax, pn); });
  rMax += 5; nMax += 5; rMin -= 5; nMin -= 5;
  const gw = [];
  for (const d of (bp.items || []).filter(i => i.item_type === 3 && /fonster/i.test(i.model_url || "")))
    if (onWall(d).some(w => Math.abs(w.n[0] - nx) < .1 && Math.abs(w.n[1] - nz) < .1)) gw.push([d.xpos * rx + d.zpos * rz - rMax, /brett/.test(d.model_url) ? 190 : 120]);
  return { nx, nz, rx, rz, rMax, nMax, ax0: rMin - rMax, az0: nMin - nMax, xd: best.x * rx + best.z * rz - rMax, gw, walls, inRoom, pip, rooms };
}

// ---------- bygget ----------
// ---------- solens läge (Falun som standard) ----------
function sunPos(date, lat, lon){
  const rad = Math.PI / 180, d = date.getTime() / 86400000 + 2440587.5 - 2451545;
  const g = (357.529 + .98560028 * d) * rad, q = 280.459 + .98564736 * d, L = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * rad, e = (23.439 - .00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24, ha = ((gmst * 15 + lon) * rad) - ra, la = lat * rad;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));   // från norr, medurs
  return { el, az };
}
// gavelns väderstreck i grader (90 = öster)
const FACING = { N: 0, NO: 45, O: 90, SO: 135, S: 180, SV: 225, V: 270, NV: 315 };

// ---------- bygget ----------
function build(hem, cfg){
  cfg = Object.assign({ floor: 3, floors: 4, H: 280, quality: 1, facing: "O", lat: 60.61, lon: 15.63 }, cfg || {});
  const F = frame(hem); if (!F) return null;
  const T = cfg.quality > 0 ? textures() : liteTextures(), R = rng(1234), sc = hem.bp.model.scene.getScene(), renderer = hem.bp.three.renderer;
  const { ax0, az0, xd } = F, H = cfg.H, fl = cfg.floor;
  const TH = 38, yCut = 264;                                // fasadens tjocklek · huset är kapat i höjd med ditt tak
  const W = Math.max(1400, (-ax0) * 1.9), L = Math.max(2000, (-az0) * 2.2), sV = -az0;
  const yg = (1 - fl) * H - 70, FL = Math.max(fl, cfg.floors), yT = (FL - fl + 1) * H, pitch = Math.tan(30 * Math.PI / 180);
  const xcB = (-W + TH) / 2, yR = yT + (W + TH) / 2 * pitch, roofAt = x => Math.min(yT + (x + W) * pitch, yT + (TH - x) * pitch);
  const g = new THREE.Group(); g.name = "hemhus";
  const local = basis(new THREE.Vector3(F.rx, 0, F.rz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(F.nx, 0, F.nz), new THREE.Vector3(F.rMax * F.rx + F.nMax * F.nx, 0, F.rMax * F.rz + F.nMax * F.nz));
  g.matrixAutoUpdate = false; g.matrix.copy(local); g.matrixWorldNeedsUpdate = true;
  const M = {
    brick: std({ map: T.brick, normalMap: T.brickN, normalScale: new THREE.Vector2(1.2, 1.2), roughness: .88 }),
    concrete: std({ map: T.concrete, normalMap: T.concreteN, roughness: .93 }),
    plaster: std({ map: T.plaster, normalMap: T.plasterN, roughness: .95 }),
    roof: std({ map: T.roof, normalMap: T.roofN, normalScale: new THREE.Vector2(1.4, 1.4), roughness: .72 }),
    timber: std({ map: T.timber, roughness: .8 }),
    wood: std({ map: T.wood, roughness: .7 }),
    frame: std({ color: 0xf2f0ea, roughness: .5 }), sill: std({ map: T.concrete, roughness: .8, color: 0xdedad2 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x9fb4c8, roughness: .03, metalness: .2, envMapIntensity: 1.5, transparent: true, opacity: .32, depthWrite: false }),
    metal: std({ color: 0x2b2f33, roughness: .45, metalness: .8 }),
  };
  let keep = false; const keepM = new Map();
  const add = (geo, mat, m4, cast = true) => { if (keep){ if (!keepM.has(mat)) keepM.set(mat, mat.clone()); mat = keepM.get(mat); } const o = new THREE.Mesh(geo, mat); o.userData.keep = keep; if (m4){ o.matrixAutoUpdate = false; o.matrix.copy(m4); } o.castShadow = cast; o.receiveShadow = true; g.add(o); return o; };
  const box = (mat, x0, x1, y0, y1, z0, z1) => { const o = add(new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)), mat); o.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); return o; };
  // hålet: trappstegad "blob" i tegelmodul (12,5 cm i sidled, 7,5 cm per skift)
  const hole = (a0, a1, y0, y1) => {
    const cx = (a0 + a1) / 2, rx = (a1 - a0) / 2, cy = (y0 + y1) / 2, ry = (y1 - y0) / 2, rows = Math.round((y1 - y0) / 7.5), right = [], left = [];
    const nR = [], nL = []; for (let i = 0; i <= rows + 2; i++){ nR.push(R()); nL.push(R()); }
    const sm = (a, i) => (a[i] + a[i + 1] + a[i + 2]) / 3;
    for (let i = 0; i < rows; i++){
      const ya = y0 + i * 7.5, yb = ya + 7.5, t = Math.abs((ya + 3.75 - cy) / ry), f = Math.pow(Math.max(0, 1 - Math.pow(t, 2.6)), 1 / 2.6);
      const xr = Math.round((cx + rx * f * (.86 + sm(nR, i) * .22)) / 12.5) * 12.5, xl = Math.round((cx - rx * f * (.86 + sm(nL, i) * .22)) / 12.5) * 12.5;
      if (xr - xl < 25) continue;
      right.push([xr, ya], [xr, yb]); left.push([xl, yb], [xl, ya]);
    }
    return right.concat(left.reverse());
  };
  const rect = ([a, b, c, d]) => [[a, c], [b, c], [b, d], [a, d]];
  const fGeo = (outline, holes) => new THREE.ExtrudeGeometry(shapeOf(outline, holes), { depth: TH, bevelEnabled: false, curveSegments: 1 });
  const xN = Math.min(ax0 - 230, xd - 520);                 // grannens balkong till vänster om din lägenhet

  // ===== hela huset står kvar; hålet sprängs in längs kamerans siktlinje (se hålet() längre ned) =====
  const edgeB = [];
  // gaveln (z = 0..TH)
  const winsG = [];
  for (let k = 1; k <= FL; k++){ const y0 = (k - fl) * H + 90, y1 = y0 + 140;
    if (k !== fl) F.gw.forEach(([x, w]) => winsG.push([x - w / 2, x + w / 2, y0, y1]));
    for (let x = ax0 - 130; x > -W + 150; x -= 300) if (Math.abs(x - xN) > 230) winsG.push([x - 60, x + 60, y0, y1]);
    if (Math.abs(k - fl) <= 1) winsG.push([xN - 50, xN + 50, (k - fl) * H + 5, (k - fl) * H + 220]); else winsG.push([xN - 60, xN + 60, y0, y1]);
    if (k === fl - 1) winsG.push([xd - 48, xd + 48, (k - fl) * H + 5, (k - fl) * H + 220]); }
  if (xcB < ax0 - 140) winsG.push([xcB - 45, xcB + 45, yT + 60, yT + 160]);
  add(fGeo([[-W, yg], [TH, yg], [TH, yT], [xcB, yR], [-W, yT]], winsG.map(rect)), M.brick);
  // långsidan (x = 0..TH), s = -z
  const winsS = [];
  for (let k = 1; k <= FL; k++){ const y0 = (k - fl) * H + 90, y1 = y0 + 140; for (let s2 = 200; s2 < L - 200; s2 += 360) winsS.push([s2 - 60, s2 + 60, y0, y1]); }
  const sideM = basis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 0));
  add(fGeo([[0, yg], [L - TH, yg], [L - TH, yT], [0, yT]], winsS.map(rect)), M.brick, sideM);
  // bortre gaveln och vänstra långsidan
  const winsB = []; for (let k = 1; k <= FL; k++){ const y0 = (k - fl) * H + 90; for (let a = 200 - TH; a < W - 200; a += 330) winsB.push([a - 60, a + 60, y0, y0 + 140]); }
  add(fGeo([[-TH, yg], [W, yg], [W, yT], [(W - TH) / 2, yR], [-TH, yT]], winsB.map(rect)), M.brick, basis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -L + TH)));
  const winsL = []; for (let k = 1; k <= FL; k++){ const y0 = (k - fl) * H + 90; for (let a = -L + 200; a < -150; a += 360) winsL.push([a - 60, a + 60, y0, y0 + 140]); }
  add(fGeo([[-L + TH, yg], [0, yg], [0, yT], [-L + TH, yT]], winsL.map(rect)), M.brick, basis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(-W + TH, 0, 0)));
  // bjälklagen (taket över dig och vindsbjälklaget) – massiva, hålet går igenom dem
  box(M.concrete, -W + TH, 0, yT - 26, yT, -L + TH, 0);
  for (let k = fl + 1; k < FL; k++) box(M.concrete, -W + TH, 0, (k - fl + 1) * H - 26, (k - fl + 1) * H, -L + TH, 0);
  // innerväggar runt din lägenhet på våningarna ovanför (så att hålets väggar ser massiva ut)
  box(M.brick, ax0 - 25, ax0, 280, yT - 26, -L + TH, 0); box(M.brick, -W + TH, 0, 280, yT - 26, az0 - 25, az0);
  // taket
  const oh = 50, ye = yT - oh * pitch, xe = -W - oh, Ls = Math.hypot(xcB - xe, yR - ye), Dl = new THREE.Vector3(xcB - xe, yR - ye, 0).normalize(), nL = new THREE.Vector3(0, 0, 1).cross(Dl);
  const xe2 = TH + oh, Dr = new THREE.Vector3(xcB - xe2, yR - ye, 0).normalize(), nR = new THREE.Vector3(0, 0, -1).cross(Dr);
  const left = [[-L - oh, 0], [TH + oh, 0], [TH + oh, Ls], [-L - oh, Ls]], right = [[-TH - oh, 0], [L + oh, 0], [L + oh, Ls], [-TH - oh, Ls]];
  for (const [shape, X, D, N, O] of [[left, new THREE.Vector3(0, 0, 1), Dl, nL, new THREE.Vector3(xe, ye, 0)], [right, new THREE.Vector3(0, 0, -1), Dr, nR, new THREE.Vector3(xe2, ye, 0)]]){
    add(new THREE.ExtrudeGeometry(shapeOf(shape), { depth: 7, bevelEnabled: false }), M.roof, basis(X, D, N, O));
    add(new THREE.ExtrudeGeometry(shapeOf(shape), { depth: 16, bevelEnabled: false }), M.timber, basis(X, D, N, O.clone().addScaledVector(N, -16)));
  }
  const ridge = add(new THREE.CylinderGeometry(10, 10, L + 2 * oh, 14, 1, false, 0, Math.PI), M.roof); ridge.rotation.set(Math.PI / 2, 0, Math.PI / 2); ridge.position.set(xcB, yR + 3, -L / 2);
  const gut = (x, z0, z1) => { const o = add(new THREE.CylinderGeometry(6, 6, z1 - z0, 12, 1, true, 0, Math.PI), M.metal); o.rotation.x = Math.PI / 2; o.position.set(x, ye - 6, (z0 + z1) / 2); };
  gut(xe + 4, -L - oh, TH + oh); gut(xe2 - 4, -L - oh, TH + oh);
  box(M.wood, xe - 2, xe + 2, ye - 22, ye, -L - oh, TH + oh); box(M.wood, xe2 - 2, xe2 + 2, ye - 22, ye, -L - oh, TH + oh);
  box(M.concrete, ax0, 0, -25, -0.6, az0, 0);               // bjälklaget under lägenheten (syns i hallen)

  // ===== fönster =====
  const winMats = [];
  const winGroup = (wins, m4) => {
    for (const [a, b, c, d] of wins){
      const gw = new THREE.Group(); gw.matrixAutoUpdate = false; gw.matrix.copy(m4);
      const zf = TH - 12, fr = 6, door = d - c > 180;
      const bx = (mat, x0, x1, y0, y1, z0, z1) => { const o = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat); o.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); o.castShadow = o.receiveShadow = true; gw.add(o); };
      bx(M.frame, a, b, c, c + fr, zf - 6, zf + 2); bx(M.frame, a, b, d - fr, d, zf - 6, zf + 2); bx(M.frame, a, a + fr, c, d, zf - 6, zf + 2); bx(M.frame, b - fr, b, c, d, zf - 6, zf + 2);
      if (!door){ bx(M.frame, (a + b) / 2 - 3, (a + b) / 2 + 3, c, d, zf - 5, zf + 1); bx(M.frame, a, b, c + (d - c) * .72, c + (d - c) * .72 + 4, zf - 5, zf + 1); }
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(b - a - 2 * fr, d - c - 2 * fr), M.glass); gl.position.set((a + b) / 2, (c + d) / 2, zf - 3); gw.add(gl);
      const im = new THREE.MeshBasicMaterial({ map: T.winDark, color: 0x8090a0 }); im.userData.p = R(); winMats.push(im);
      const ins = new THREE.Mesh(new THREE.PlaneGeometry(b - a - 2 * fr, d - c - 2 * fr), im); ins.position.set((a + b) / 2, (c + d) / 2, zf - 20); gw.add(ins);
      if (!door) bx(M.sill, a - 6, b + 6, c - 6, c, TH - 14, TH + 5);
      g.add(gw);
    }
  };
  winGroup(winsG, new THREE.Matrix4()); winGroup(winsS, sideM);
  // ===== sockel, mark, gång =====
  box(M.concrete, -W - 2, TH + 2, yg, yg + 55, TH - 2, TH + 3); box(M.concrete, TH - 2, TH + 3, yg, yg + 55, -L, TH + 2);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshStandardMaterial({ map: T.grass, roughness: 1, alphaMap: T.fade, transparent: true }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(-W / 2, yg + 2, -L / 2); ground.receiveShadow = true;
  ground.geometry.attributes.uv.array.forEach((v, i, arr) => { arr[i] = v * 9000; }); T.fade.repeat.set(1 / 9000, 1 / 9000); ground.visible = false; g.add(ground);
  { const p = add(new THREE.PlaneGeometry(W + 400, 160), M.concrete, null, false); p.rotation.x = -Math.PI / 2; p.position.set(-W / 2 + 100, yg + 3, TH + 80); p.geometry.attributes.uv.array.forEach((v, i, arr) => { arr[i] = i % 2 ? v * 160 : v * (W + 400); }); }
  // ===== balkonger: din, den under din, grannens bredvid (och under den) =====
  const balcony = (cx, y, mine) => {
    const x0 = cx - 150, x1 = cx + 150, z0 = cfg.facade === false ? -1 : TH, z1 = z0 + 145;
    box(M.concrete, x0, x1, y - 20, y, z0, z1); box(M.concrete, x0, x1, y - 23, y - 20, z1 - 4, z1);
    for (const bx of [x0 + 20, x1 - 20]) box(M.metal, bx - 2, bx + 2, y - 40, y - 20, z0, z0 + 80);
    box(M.wood, x0, x1, y + 98, y + 106, z1 - 8, z1); box(M.wood, x0, x0 + 8, y + 98, y + 106, z0, z1); box(M.wood, x1 - 8, x1, y + 98, y + 106, z0, z1);
    box(M.metal, x0, x1, y + 6, y + 10, z1 - 6, z1 - 2);
    for (let x = x0 + 8; x < x1 - 6; x += 11) box(M.wood, x, x + 6, y + 8, y + 98, z1 - 7, z1 - 3);
    for (let z = z0 + 8; z < z1 - 6; z += 11){ box(M.wood, x0 + 1, x0 + 5, y + 8, y + 98, z, z + 6); box(M.wood, x1 - 5, x1 - 1, y + 8, y + 98, z, z + 6); }
    if (mine){
      box(M.metal, cx - 20, cx + 20, y + 44, y + 48, z0 + 60, z0 + 100); box(M.metal, cx - 20, cx + 20, y + 48, y + 90, z0 + 98, z0 + 102);
      for (const [dx, dz] of [[-18, 62], [18, 62], [-18, 98], [18, 98]]) box(M.metal, cx + dx - 1.5, cx + dx + 1.5, y, y + 44, z0 + dz - 1.5, z0 + dz + 1.5);
      const pot = add(new THREE.CylinderGeometry(14, 11, 26, 20), M.concrete); pot.position.set(x1 - 30, y + 13, z0 + 30);
      const plant = add(new THREE.IcosahedronGeometry(22, 2), std({ color: 0x3f6b2e, roughness: .9, flatShading: true })); plant.position.set(x1 - 30, y + 45, z0 + 30);
    }
  };
  keep = true; balcony(xd, 0, true); keep = false;
  // stuprör mellan balkongerna, med fästen och utkastare
  { const px = (xd - 150 + xN + 150) / 2, pz = TH + 8, p = add(new THREE.CylinderGeometry(5, 5, yCut - yg - 20, 16), M.metal); p.position.set(px, (yCut + yg) / 2 + 10, pz);
    for (let y = yg + 60; y < yCut; y += 160) box(M.metal, px - 6, px + 6, y, y + 3, TH, pz + 6);
    const sh = add(new THREE.CylinderGeometry(5, 5, 30, 16), M.metal); sh.position.set(px, yg + 8, pz + 12); sh.rotation.x = Math.PI / 2.6; }
  // ventiler i sockeln
  for (let x = -W + 120; x < -40; x += 260) box(M.metal, x - 12, x + 12, yg + 18, yg + 32, TH + 2, TH + 4);
  for (let z = -120; z > -L + 80; z -= 260) box(M.metal, TH + 2, TH + 4, yg + 18, yg + 32, z - 12, z + 12);
  // buskar längs fasaden
  const leaf = [0x2f5527, 0x3b6a2c, 0x29481f, 0x4a7a33].map(c => std({ color: c, roughness: .95, flatShading: true }));
  const bush = (x, z, r) => { for (let k = 0; k < 4; k++){ const o = add(new THREE.IcosahedronGeometry(r * (.6 + R() * .5), 1), leaf[k % 4]); o.position.set(x + (R() - .5) * r, yg + r * (.5 + R() * .4), z + (R() - .5) * r); o.rotation.set(R() * 3, R() * 3, R() * 3); } };
  for (let x = -W + 200; x < -60; x += 170 + R() * 120) if (Math.abs(x - xd) > 200 && Math.abs(x - xN) > 200) bush(x, TH + 45, 34 + R() * 18);
  for (let z = -140; z > -L + 100; z -= 180 + R() * 140) bush(TH + 45, z, 30 + R() * 16);

  if (edgeB.length){ const im = new THREE.InstancedMesh(new THREE.BoxGeometry(24, 6.5, 11.5), std({ map: T.one, roughness: .85 }), edgeB.length), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    edgeB.forEach(([x, y, z, ry], i) => { q.setFromEuler(new THREE.Euler((R() - .5) * .12, ry + (R() - .5) * .2, (R() - .5) * .12)); m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(i, m4); c.setHSL(.02 + R() * .03, .5, .6 + R() * .2); im.setColorAt(i, c); });
    im.castShadow = im.receiveShadow = true; g.add(im); }
  // ===== ljus: solen efter klockan, himmel, månljus =====
  const sun = new THREE.DirectionalLight(0xffffff, 1), sunT = new THREE.Object3D(); sunT.position.set(ax0 / 2, 0, az0 / 2); g.add(sunT); sun.target = sunT; g.add(sun);
  sun.castShadow = cfg.quality > 0; const sz = cfg.quality > 0 ? 2048 : 1024; sun.shadow.mapSize.set(sz, sz);
  Object.assign(sun.shadow.camera, { left: -1400, right: 1400, top: 1400, bottom: -1400, near: 100, far: 6000 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 1.5; sun.shadow.camera.updateProjectionMatrix();
  const hemiL = new THREE.HemisphereLight(0xa9c0e0, 0x3b2f24, .5); g.add(hemiL);
  const env = cfg.quality > 0 ? envMap(renderer) : null; sc.environment = env;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // gaveln vetter åt "facing": husets +z pekar dit, +x är 90° moturs från det (åt vänster sett utifrån? nej: höger när man tittar på gaveln)
  const face = (FACING[cfg.facing] ?? +cfg.facing ?? 90) * Math.PI / 180;
  const setTime = date => {
    const p = sunPos(date || new Date(), cfg.lat, cfg.lon);
    // väderstreck → husets ram: vinkel räknat från gavelns riktning (z), medurs = mot -x (höger sett från gaveln är +x = 90° moturs från z sett ovanifrån)
    const rel = p.az - face, el = p.el;
    const dir = new THREE.Vector3(-Math.sin(rel) * Math.cos(Math.max(el, .05)), Math.sin(Math.max(el, .05)), Math.cos(rel) * Math.cos(Math.max(el, .05)));
    const deg = el * 180 / Math.PI, day = Math.max(0, Math.min(1, (deg + 4) / 14)), high = Math.max(0, Math.min(1, deg / 35));
    if (deg > -4){
      sun.position.copy(sunT.position).addScaledVector(dir, 3500);
      sun.color.setRGB(1, .62 + .33 * high, .38 + .55 * high); sun.intensity = 3.2 * day;
    } else {  // natt: svagt blått månljus från söder
      const mr = Math.PI - face; sun.position.copy(sunT.position).addScaledVector(new THREE.Vector3(-Math.sin(mr) * .6, .8, Math.cos(mr) * .6).normalize(), 3500);
      sun.color.set(0x8fa6d8); sun.intensity = .35;
    }
    hemiL.intensity = .12 + .55 * day; hemiL.color.setRGB(.45 + .2 * day, .55 + .2 * day, .78);
    sc.environmentIntensity = .12 + .6 * day; renderer.toneMappingExposure = .95 + .25 * (1 - day);
    // fönstren: fler tända när det är mörkt
    winMats.forEach(m => { const lit = m.userData.p < .12 + .5 * (1 - day); m.map = lit ? T.winLit : T.winDark; m.color.set(lit ? 0xffffff : 0x8090a0); m.needsUpdate = true; });
    return { el: deg, day };
  };
  // ===== hålet =====
  const vd = new THREE.Vector3(.62, .92, 1).normalize();                    // kamerans riktning i husets ram
  const U = { uInv: { value: local.clone().invert() }, uCam: { value: new THREE.Vector3(0, 3000, 3000) }, uC: { value: new THREE.Vector2(ax0 / 2, az0 / 2) },
    uR: { value: new THREE.Vector2(-ax0 / 2 + 60, -az0 / 2 + 60) }, uMinY: { value: 42 }, uA: { value: new THREE.Vector2(ax0, az0) } };
  const GL_FN = `
uniform mat4 uInv; uniform vec3 uCam; uniform vec2 uA; uniform vec2 uC; uniform vec2 uR; uniform float uMinY; varying vec3 vHW;
float hhh(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float hvn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hhh(i), hhh(i + vec3(1,0,0)), f.x), mix(hhh(i + vec3(0,1,0)), hhh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hhh(i + vec3(0,0,1)), hhh(i + vec3(1,0,1)), f.x), mix(hhh(i + vec3(0,1,1)), hhh(i + vec3(1,1,1)), f.x), f.y), f.z); }
bool hemHole(vec3 w){
  vec3 p0 = (uInv * vec4(w, 1.)).xyz;
  // hela tegelstenar: 25 × 7,5 cm, varannan skift förskjuten en halv sten
  float row = floor(p0.y / 7.5), off = mod(row, 2.) * 12.5;
  vec3 cell = vec3(floor((p0.x + off) / 25.), row, floor((p0.z + off) / 25.));
  vec3 p = vec3((cell.x + .5) * 25. - off, (row + .5) * 7.5, (cell.z + .5) * 25. - off);
  float jag = hhh(cell) - .5;
  // bara en tegelkant runt lägenheten finns kvar, resten är mörkt
  float o = max(max(uA.x - p.x, 0.), max(uA.y - p.z, 0.));
  if (o > 95. + (hvn(p * .02) - .5) * 70. + jag * 14.) return true;
  if (p.y < -95. + (hvn(p * .021 + 7.) - .5) * 70. + jag * 14. + o * .35) return true;
  if (p.y > 262. - (hvn(p * .017 + 3.)) * 40. + jag * 10.) return true;
  if (p.y < uMinY + hvn(p * .018) * 50. + jag * 16.) return false;
  if (p.y >= uCam.y - 1.) return false;
  // linjen från kameran genom punkten, ned till ditt golv: hamnar den i lägenheten är punkten i vägen → borta
  vec3 f = uCam + (p - uCam) * (uCam.y / (uCam.y - p.y));
  vec2 q = (f.xz - uC) / uR;
  float s = pow(abs(q.x), 4.) + pow(abs(q.y), 4.);
  return s < 1. + (hvn(p * .008) - .5) * .5 + jag * .06;
}`;
  const VS = `#include <begin_vertex>
  vec4 hw = vec4(transformed, 1.);
  #ifdef USE_INSTANCING
  hw = instanceMatrix * hw;
  #endif
  vHW = (modelMatrix * hw).xyz;`;
  const patch = (m, cap) => { m.onBeforeCompile = sh => { Object.assign(sh.uniforms, U, { uCap: { value: new THREE.Color(cap) } });
      sh.vertexShader = "varying vec3 vHW;\n" + sh.vertexShader.replace("#include <begin_vertex>", VS);
      sh.fragmentShader = GL_FN + "\nuniform vec3 uCap;\n" + sh.fragmentShader.replace("void main() {", "void main() {\n  if (hemHole(vHW)) discard;");
      if (cap != null && sh.fragmentShader.includes("#include <map_fragment>")) sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n  if (!gl_FrontFacing) diffuseColor.rgb = uCap;");
    }; m.customProgramCacheKey = () => "hemhole" + cap; m.side = THREE.DoubleSide; m.needsUpdate = true; return m; };
  const depthM = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })), distM = patch(new THREE.MeshDistanceMaterial());
  const caps = new Map([[M.brick, 0x5a2a20], [M.concrete, 0x6b6762], [M.roof, 0x3c2a20], [M.timber, 0x5c4630], [M.plaster, 0xd8d2c8]]);
  const done = new Set();
  g.traverse(o => { if (!o.isMesh || o.userData.keep || o === ground) return; o.customDepthMaterial = depthM; o.customDistanceMaterial = distM;
    const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => { if (done.has(m)) return; done.add(m); patch(m, caps.has(m) ? caps.get(m) : 0x2a2622); }); });
  // bara lägenheten (ingen fasad): behåll din balkong och ljuset
  if (cfg.facade === false){ const rm = g.children.filter(o => !o.isLight && o !== sunT && !o.userData.keep); rm.forEach(o => { g.remove(o); o.traverse(q => q.geometry && q.geometry.dispose()); }); }
  sc.add(g);
  const toW = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(local);
  const inv = local.clone().invert();
  return { g, sun, toW, ax0, az0, TH, local, setTime,
    track(cam){ const c = cam.clone().applyMatrix4(inv); if (c.distanceToSquared(U.uCam.value) < 1) return false; U.uCam.value.copy(c); return true; },
    view(dist){ const t = toW(ax0 * .46, -10, az0 * .46), dir = new THREE.Vector3(.62, .92, 1).normalize().transformDirection(local); return { target: t, pos: t.clone().addScaledVector(dir, dist), az: Math.atan2(dir.x, dir.z) }; },
    isFront(w){ const mx = (w.getStartX() + w.getEndX()) / 2, mz = (w.getStartY() + w.getEndY()) / 2, p = new THREE.Vector3(mx, 0, mz).applyMatrix4(local.clone().invert()); return Math.abs(p.z) < 25 || Math.abs(p.x) < 25; },
    dispose(){ sc.remove(g); g.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
  };
}

// golvlister längs väggarna i rummen (inte genom dörröppningar)
function baseboards(hem, old){
  const sc = hem.bp.model.scene.getScene(); if (old){ sc.remove(old); old.traverse(o => o.geometry && o.geometry.dispose()); }
  const g = new THREE.Group(), mat = std({ color: 0xf4f2ee, roughness: .55 });
  for (const w of hem.bp.model.floorplan.getWalls()){
    if (w.height < 20) continue;
    const doors = (w.items || []).filter(it => it.metadata && it.metadata.itemType === 7);
    for (const e of [w.frontEdge, w.backEdge]){ if (!e) continue;
      const a = e.interiorStart(), b = e.interiorEnd(), len = Math.hypot(b.x - a.x, b.y - a.y); if (len < 10) continue;
      const ux = (b.x - a.x) / len, uz = (b.y - a.y) / len, mx = (a.x + b.x) / 2, mz = (a.y + b.y) / 2;
      let nx = -uz, nz = ux; if (!hem.roomOfPoint(mx + nx * 15, mz + nz * 15)){ nx = -nx; nz = -nz; } if (!hem.roomOfPoint(mx + nx * 15, mz + nz * 15)) continue;   // inåt i rummet
      const cuts = doors.map(d => { const t = (d.position.x - a.x) * ux + (d.position.z - a.y) * uz, hw = (d.halfSize ? d.halfSize.x : 45) + 2; return [t - hw, t + hw]; }).sort((p, q) => p[0] - q[0]);
      let t0 = 0; const segs = [];
      for (const [c0, c1] of cuts){ if (c0 > t0) segs.push([t0, Math.min(c0, len)]); t0 = Math.max(t0, c1); } if (t0 < len) segs.push([t0, len]);
      for (const [s0, s1] of segs){ if (s1 - s0 < 4) continue;
        const o = new THREE.Mesh(new THREE.BoxGeometry(s1 - s0, 7, 1.4), mat), m = (s0 + s1) / 2;
        o.position.set(a.x + ux * m + nx * .8, 3.5, a.y + uz * m + nz * .8); o.rotation.y = -Math.atan2(uz, ux); o.castShadow = false; o.receiveShadow = true; g.add(o); }
    }
  }
  sc.add(g); return g;
}
window.HemHus = { build, textures, liteTextures, frame, sunPos, baseboards, detailMats };
})();
