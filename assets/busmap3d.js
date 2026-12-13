/* Bussen kommer – 3D-kartan (Nest Hub och Blaupunkt-skärmen).
   Kartdata: OpenFreeMap (vektorkarta från OpenStreetMap, gratis och utan nyckel), ritad med MapLibre GL i egen stil:
   inga vägnamn, hus i 3D, sedd snett från vänstra hörnet. Bussens position kommer från /api/buslive (Dalatrafiks GPS).
   Linje 11 ritas streckad genom hela kartan; när bussen syns blir vägen bakom den heldragen och lyser.
   Saknas WebGL används den platta kartan (BusMap i buslive.js). */
(function(){
  const LIB = "/assets/maplibre-gl-4.7.1.js";
  const STYLE_URL = "https://tiles.openfreemap.org/planet";
  const css = `
.bm3{position:relative;overflow:hidden;background:#0d1019}
.bm3 .maplibregl-map{position:absolute;inset:0;overflow:hidden}
.bm3 .maplibregl-canvas{position:absolute;left:0;top:0}
.bm3 .maplibregl-marker{position:absolute;left:0;top:0;will-change:transform}
.bm3 .maplibregl-ctrl-attrib,.bm3 .maplibregl-ctrl-logo{display:none}
.bm3 .b3sky{position:absolute;left:0;right:0;top:0;height:34%;pointer-events:none}
.bm3 .b3vig{position:absolute;inset:0;pointer-events:none}
.bm3 .b3att{position:absolute;right:7px;bottom:4px;font:10px/1 Arial,sans-serif;color:rgba(255,255,255,.35);z-index:3;pointer-events:none}
.bm3 .b3nb{position:absolute;left:0;right:0;bottom:12%;text-align:center;font:600 17px/1.3 system-ui,sans-serif;color:rgba(255,255,255,.75);z-index:3;pointer-events:none;text-shadow:0 2px 6px #000}
.bm3 .pin{display:flex;flex-direction:column;align-items:center;width:70px;transition:opacity .8s}
.bm3 .pin .h{border-radius:50%;display:grid;place-items:center;font:900 22px/1 Arial,sans-serif;box-shadow:0 4px 10px rgba(0,0,0,.6)}
.bm3 .pin .s{width:2.5px;height:22px;border-radius:2px}
.bm3 .pin .g{position:absolute;bottom:-9px;width:70px;height:22px;border-radius:50%}
.bm3 .bus .h{width:50px;height:50px;border:3px solid}
.bm3 .bus .s{height:26px}
.bm3 .bus .ring{position:absolute;bottom:-9px;width:40px;height:13px;border-radius:50%;border:2px solid;animation:b3rg 1.8s ease-out infinite}
@keyframes b3rg{from{transform:scale(.5);opacity:.8}to{transform:scale(3);opacity:0}}
.bm3 .stop .h{width:36px;height:36px;border:3.5px solid;font-size:20px}
.bm3 .stop .lb{position:absolute;left:50%;top:-40px;transform:translateX(-50%);white-space:nowrap;padding:5px 13px;border-radius:14px;font:600 14px/1.2 system-ui,Arial,sans-serif;box-shadow:0 3px 8px rgba(0,0,0,.5)}
.bm3 .home .h{width:32px;height:32px;border:2.5px solid}
.bm3 .home .s{height:16px}
.bm3 .home .g{width:22px;height:8px;bottom:-4px;background:rgba(0,0,0,.6)}
/* Nest: appens färger */
.bm3.nest .bus .h{background:linear-gradient(#ffc368,#e8902a);color:#1b1206;border-color:#1b1206}
.bm3.nest .bus .s{background:#f0a63a}.bm3.nest .bus .ring{border-color:#f0a63a}
.bm3.nest .bus .g{background:radial-gradient(closest-side,rgba(240,166,58,.6),rgba(240,166,58,0))}
.bm3.nest .stop .h{background:linear-gradient(#4c8ef5,#2260c4);color:#fff;border-color:#fff}
.bm3.nest .stop .s{background:#fff}
.bm3.nest .stop .g{background:radial-gradient(closest-side,rgba(79,143,240,.55),rgba(79,143,240,0))}
.bm3.nest .stop .lb{background:rgba(21,26,38,.92);border:1px solid rgba(255,255,255,.12);color:#e8ecf4}
.bm3.nest .home .h{background:#151a26;border-color:#f0a63a;color:#f0a63a}.bm3.nest .home .s{background:#f0a63a}
.bm3.nest .b3sky{background:linear-gradient(#080b13 0%,#0c1019 25%,rgba(30,38,58,.55) 55%,rgba(13,16,25,0) 100%)}
.bm3.nest .b3vig{background:radial-gradient(120% 95% at 50% 62%,rgba(0,0,0,0) 55%,rgba(5,7,12,.7) 100%)}
/* Blaupunkt: svartvitt */
.bm3.bp{background:#0b0c0b}
.bm3.bp .bus .h{background:#f1f3f1;color:#0b0c0b;border-color:#0b0c0b}
.bm3.bp .bus .s{background:#f1f3f1}.bm3.bp .bus .ring{border-color:#f1f3f1}
.bm3.bp .bus .g{background:radial-gradient(closest-side,rgba(241,243,241,.45),rgba(241,243,241,0))}
.bm3.bp .stop .h{border-radius:6px;background:#f1f3f1;color:#0b0c0b;border-color:#0b0c0b}
.bm3.bp .stop .s{background:#f1f3f1}
.bm3.bp .stop .g{background:radial-gradient(closest-side,rgba(241,243,241,.35),rgba(241,243,241,0))}
.bm3.bp .stop .lb{background:#0b0c0b;border:1px solid rgba(241,243,241,.35);color:#f1f3f1;font-family:"Courier New",monospace;letter-spacing:.08em;text-transform:uppercase}
.bm3.bp .home .h{background:#0b0c0b;border-color:#f1f3f1;color:#f1f3f1}.bm3.bp .home .s{background:#f1f3f1}
.bm3.bp .b3sky{background:linear-gradient(#070807 0%,#0b0c0b 25%,rgba(40,42,40,.45) 55%,rgba(11,12,11,0) 100%)}
.bm3.bp .b3vig{background:radial-gradient(120% 95% at 50% 62%,rgba(0,0,0,0) 55%,rgba(0,0,0,.7) 100%)}
.bm3.bp .b3nb{font-family:"Courier New",monospace;letter-spacing:.15em;text-transform:uppercase}`;
  const PAL = {
    nest: { bg: "#0e121c", land: "#111620", park: "#121b1b", wood: "#111a19", water: "#0c1d2e", waterL: "#15304a", path: "#1a2030", rail: "#2a3142",
            minor: "#283044", major: "#3a4560", hw: "#44506e", b0: "#171c29", b1: "#232a3d", light: "#c9d6ff",
            ink: "#ffbe5c", net: "#ffb54a", glow: "#f0a63a", casing: "#0b0e16" },
    bp:   { bg: "#0d0e0d", land: "#101110", park: "#121312", wood: "#111211", water: "#1a1c1b", waterL: "#2b2e2c", path: "#1b1c1b", rail: "#2e302e",
            minor: "#2a2c2a", major: "#3c3f3c", hw: "#4a4d4a", b0: "#1a1b1a", b1: "#2b2d2b", light: "#ffffff",
            ink: "#f1f3f1", net: "#f1f3f1", glow: "#f1f3f1", casing: "#000000" }
  };
  let styled = false, libP = null;
  const webgl = () => { try { const c = document.createElement("canvas"); return !!(window.WebGLRenderingContext && (c.getContext("webgl") || c.getContext("experimental-webgl"))); } catch(e){ return false; } };
  const loadLib = () => libP || (libP = new Promise((ok, no) => {
    if (window.maplibregl) return ok();
    const s = document.createElement("script"); s.src = LIB; s.onload = () => ok(); s.onerror = no; document.head.append(s);
  }));
  const L = arr => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: (arr || []).map(p => [p[1], p[0]]) } });
  const FC = list => ({ type: "FeatureCollection", features: list.filter(a => a && a.length > 1).map(L) });
  const EMPTY = { type: "FeatureCollection", features: [] };
  const dm = (p, q) => Math.hypot((p[0] - q[0]) * 110540, (p[1] - q[1]) * 111320 * Math.cos(p[0] * Math.PI / 180));
  // närmaste punkt på linjen (index för segmentets början) – bara fram till hi, så att slingor efter hållplatsen inte lurar
  function onLine(R, p, hi){
    let bi = 0, bd = 1e18; const n = Math.min(R.length - 1, hi == null ? R.length - 1 : hi);
    const k = Math.cos(p[0] * Math.PI / 180);
    for (let i = 0; i < n; i++){
      const ax = R[i][1] * k, ay = R[i][0], bx = R[i + 1][1] * k, by = R[i + 1][0], px = p[1] * k, py = p[0];
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
      const e = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2;
      if (e < bd){ bd = e; bi = i; }
    }
    return bi;
  }

  class BusMap3D {
    constructor(host, opt){
      this.host = host; this.opt = Object.assign({ theme: "nest", pitch: 66, bearing: 40, boost: 0.55 }, opt || {});
      if (!styled){ const s = document.createElement("style"); s.textContent = css; document.head.append(s); styled = true; }
      this.th = this.opt.theme === "bp" ? "bp" : "nest"; this.P = PAL[this.th];
      host.classList.add("bm3", this.th);
      host.innerHTML = `<div class="b3m" style="position:absolute;inset:0"></div><div class="b3att">© OpenStreetMap · OpenFreeMap</div><div class="b3nb" style="display:none"></div>`;
      this.el = host.querySelector(".b3m"); this.nb = host.querySelector(".b3nb");
      this.d = null; this.view = null; this.pos = null; this.from = null; this.to = null; this.t0 = 0; this.dur = 1;
      this.trip = null; this.mk = {}; this.raf = 0; this.loop = this.loop.bind(this); this.showing = false;
      this.ready = loadLib().then(() => this.init()).catch(e => { this.failed = true; if (this.opt.onFail) this.opt.onFail(e); });
    }
    init(){
      const P = this.P;
      const style = { version: 8,
        sources: { o: { type: "vector", url: STYLE_URL }, net: { type: "geojson", data: EMPTY }, done: { type: "geojson", data: EMPTY }, left: { type: "geojson", data: EMPTY } },
        layers: [
          { id: "bg", type: "background", paint: { "background-color": P.bg } },
          { id: "park", type: "fill", source: "o", "source-layer": "park", paint: { "fill-color": P.park } },
          { id: "lc", type: "fill", source: "o", "source-layer": "landcover", paint: { "fill-color": ["match", ["get", "class"], "wood", P.wood, "grass", P.park, P.land], "fill-opacity": .9 } },
          { id: "water", type: "fill", source: "o", "source-layer": "water", paint: { "fill-color": P.water } },
          { id: "wline", type: "line", source: "o", "source-layer": "water", paint: { "line-color": P.waterL, "line-width": 1.2, "line-opacity": .7 } },
          { id: "path", type: "line", source: "o", "source-layer": "transportation", filter: ["in", ["get", "class"], ["literal", ["path", "track"]]], paint: { "line-color": P.path, "line-width": 1, "line-opacity": .6 } },
          { id: "rail", type: "line", source: "o", "source-layer": "transportation", filter: ["==", ["get", "class"], "rail"], paint: { "line-color": P.rail, "line-width": 1.5, "line-dasharray": [3, 3] } },
          { id: "minor", type: "line", source: "o", "source-layer": "transportation", filter: ["in", ["get", "class"], ["literal", ["minor", "service", "tertiary"]]], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": P.minor, "line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.2, 16, 5] } },
          { id: "major", type: "line", source: "o", "source-layer": "transportation", filter: ["in", ["get", "class"], ["literal", ["secondary", "primary", "trunk"]]], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": P.major, "line-width": ["interpolate", ["linear"], ["zoom"], 13, 2.5, 16, 9] } },
          { id: "hw", type: "line", source: "o", "source-layer": "transportation", filter: ["==", ["get", "class"], "motorway"], layout: { "line-cap": "round" }, paint: { "line-color": P.hw, "line-width": ["interpolate", ["linear"], ["zoom"], 13, 3, 16, 11] } },
          { id: "bld", type: "fill-extrusion", source: "o", "source-layer": "building", paint: {
              "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 6], 0, P.b0, 30, P.b1],
              "fill-extrusion-height": ["*", 1.7, ["coalesce", ["get", "render_height"], 6]],
              "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0], "fill-extrusion-vertical-gradient": true } },
          // linjen: streckad överallt (linjens alla vägar i kartan), heldragen och lysande bakom bussen
          { id: "netc", type: "line", source: "net", layout: { "line-join": "round" }, paint: { "line-color": P.casing, "line-width": ["interpolate", ["linear"], ["zoom"], 14, 10, 16, 14], "line-opacity": .5 } },
          { id: "net", type: "line", source: "net", layout: { "line-join": "round" }, paint: { "line-color": P.net, "line-width": ["interpolate", ["linear"], ["zoom"], 14, 5, 16, 8], "line-opacity": .55, "line-dasharray": [1.5, 1] } },
          { id: "left", type: "line", source: "left", layout: { "line-join": "round" }, paint: { "line-color": P.ink, "line-width": ["interpolate", ["linear"], ["zoom"], 14, 6, 16, 9], "line-dasharray": [1.5, 1],
              "line-opacity": 0, "line-opacity-transition": { duration: 800, delay: 0 } } },
          { id: "glow", type: "line", source: "done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": P.glow, "line-width": 24, "line-blur": 16,
              "line-opacity": 0, "line-opacity-transition": { duration: 800, delay: 0 } } },
          { id: "done", type: "line", source: "done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": P.ink, "line-width": ["interpolate", ["linear"], ["zoom"], 14, 6.5, 16, 10],
              "line-opacity": 0, "line-opacity-transition": { duration: 800, delay: 0 } } }
        ],
        light: { anchor: "map", position: [1.4, 230, 35], color: P.light, intensity: .32 } };
      const m = this.map = new maplibregl.Map({ container: this.el, style, center: [15.6, 60.62], zoom: 14, pitch: this.opt.pitch, bearing: this.opt.bearing,
        interactive: false, attributionControl: false, fadeDuration: 0, maxPitch: 75, pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
        antialias: false, trackResize: false });
      // himmel och mörka hörn: under markörerna men över kartan
      const cv = m.getCanvas();
      const sky = document.createElement("div"); sky.className = "b3sky"; const vig = document.createElement("div"); vig.className = "b3vig";
      cv.after(vig); cv.after(sky);
      // markörens eget element styr MapLibre (läge, synlighet); tonas gör det inre
      const pin = (cls, inner) => { const o = document.createElement("div"), e = document.createElement("div"); e.className = "pin " + cls; e.innerHTML = inner; e.style.opacity = 0; o.append(e);
        return { e, m: new maplibregl.Marker({ element: o, anchor: "bottom", pitchAlignment: "viewport", rotationAlignment: "viewport" }) }; };
      this.mk.home = pin("home", `<div class="h"><svg width="18" height="18" viewBox="-9 -9 18 18"><path d="M-8 7V-1L0 -8L8 -1V7H3V2H-3V7Z" fill="currentColor"/></svg></div><div class="s"></div><div class="g"></div>`);
      this.mk.stop = pin("stop", `<div class="h">H</div><div class="s"></div><div class="g"></div><div class="lb"></div>`);
      this.mk.bus = pin("bus", `<div class="h"></div><div class="s"></div><div class="g"></div><div class="ring"></div>`);
      this.loaded = new Promise(ok => m.once("load", ok));
      this.W = 0; this.H = 0;
      this.loaded.then(() => { if (this.d) this.update(this.d, true); });
      if (window.ResizeObserver) new ResizeObserver(() => this.resized()).observe(this.host);
      else setInterval(() => { if (this.host.isConnected) this.resized(); }, 1000);
    }
    resized(){
      if (!this.map) return;
      const W = this.host.clientWidth, H = this.host.clientHeight;
      if (!W || !H || (W === this.W && H === this.H)) return;
      this.W = W; this.H = H; this.map.resize(); this.view = null; this.fit(false);
    }
    place(k, ll){ const x = this.mk[k]; if (!ll){ x.e.style.opacity = 0; return; } x.m.setLngLat([ll[1], ll[0]]); if (!x.on){ x.m.addTo(this.map); x.on = true; } x.e.style.opacity = 1; }
    update(d, force){
      if (!this.map || this.failed){ this.d = d; return; }
      if (!d || (!d.active && !d.stop)){ this.d = null; this.setBus(null); return; }
      const prevTrip = this.trip; this.trip = d.active ? d.line + "|" + d.sched : null;
      const netKey = JSON.stringify([d.stop && d.stop.lat, (d.net || []).length, (d.route || d.area || []).length, this.trip]);
      this.d = d;
      if (!this.map.loaded() && !force){ return; }
      if (netKey !== this.netKey){
        this.netKey = netKey;
        const nets = d.net && d.net.length ? d.net : [d.route || d.area || []];
        this.map.getSource("net").setData(FC(nets));
      }
      if (d.stop){ this.place("stop", [d.stop.lat, d.stop.lon]); const lb = this.mk.stop.e.querySelector(".lb"); if (lb.textContent !== d.stop.name) lb.textContent = d.stop.name || ""; }
      this.place("home", d.home ? [d.home.lat, d.home.lon] : null);
      const b = d.active && d.bus ? [d.bus.lat, d.bus.lon] : null;
      if (b){
        const h = this.mk.bus.e.querySelector(".h"), lab = String(d.line || "").slice(0, 3);
        if (h.textContent !== lab){ h.textContent = lab; h.style.fontSize = lab.length > 2 ? "17px" : ""; }
        if (!this.pos || prevTrip !== this.trip){ this.pos = b; this.from = b; this.to = b; this.dur = 1; }
        else { this.from = this.pos.slice(); this.to = b; this.t0 = performance.now(); this.dur = 1200; }   // flyttas till senaste riktiga positionen, ingen gissning framåt
      }
      this.setBus(b);
      this.nb.style.display = d.active && !b ? "" : "none";
      this.nb.textContent = d.active && !b ? "Bussen syns inte på kartan än" : "";
      this.resized(); this.fit(true);
      this.draw();
      if (b && !this.raf) this.raf = requestAnimationFrame(this.loop);
    }
    setBus(b){
      if (!this.map) return;
      const on = !!b;
      if (!on){ this.pos = this.from = this.to = null; }
      if (on === this.showing) return;
      this.showing = on;
      ["left", "glow", "done"].forEach(id => this.map.setPaintProperty(id, "line-opacity", on ? (id === "glow" ? .5 : 1) : 0));
      this.map.setPaintProperty("net", "line-opacity", on ? .4 : .55);
      if (on){ this.mk.bus.e.style.opacity = 1; if (!this.mk.bus.on){ this.mk.bus.m.setLngLat([b[1], b[0]]).addTo(this.map); this.mk.bus.on = true; } }
      else {
        this.mk.bus.e.style.opacity = 0;
        clearTimeout(this.clr); this.clr = setTimeout(() => { if (!this.showing){ this.map.getSource("done").setData(EMPTY); this.map.getSource("left").setData(EMPTY); } }, 900);
      }
    }
    // vägen bakom bussen (heldragen) och framför (streckad)
    draw(){
      const d = this.d; if (!d || !this.pos || !this.map) return;
      const R = d.route && d.route.length > 1 ? d.route : d.area || [];
      if (R.length < 2) return;
      const p = this.pos;
      const si = d.stop ? onLine(R, [d.stop.lat, d.stop.lon]) : R.length - 1;
      const bi = onLine(R, p, si + 2);
      let back = R.slice(0, bi + 1).concat([p]);
      // turen börjar i kartan (t.ex. Slätta centrum): vägen dit hör också till det bussen redan kört
      const inb = (d.net || []).find(s => dm(s[s.length - 1], R[0]) < 120 && dm(s[0], R[0]) > 300);
      if (inb) back = inb.concat(back);
      this.map.getSource("done").setData(L(back));
      this.map.getSource("left").setData(L([p].concat(R.slice(bi + 1))));
      this.mk.bus.m.setLngLat([p[1], p[0]]);
    }
    loop(now){
      this.raf = 0;
      if (!this.d || !this.to || !this.host.isConnected) return;
      const f = Math.min(1, (now - this.t0) / this.dur);
      this.pos = [this.from[0] + (this.to[0] - this.from[0]) * f, this.from[1] + (this.to[1] - this.from[1]) * f];
      if (!this.last || now - this.last > 60 || f >= 1){ this.last = now; this.draw(); }
      if (f < 1) this.raf = requestAnimationFrame(this.loop);
    }
    // vyn: hållplatsen, huset, bussen och området ska synas; byts bara när något är nära kanten eller det går att zooma in mer
    fit(maybe){
      const d = this.d, m = this.map; if (!d || !d.stop || !m || (maybe && m.isEasing())) return;
      const W = this.host.clientWidth, H = this.host.clientHeight; if (!W || !H) return;
      const a = d.area || [];
      const key = [[d.stop.lat, d.stop.lon]]; if (d.home) key.push([d.home.lat, d.home.lon]); if (this.to) key.push(this.to);
      const pts = key.slice();
      a.forEach(p => pts.push(p));
      // hela området (vägen de sista ~3,5 km fram till hållplatsen) ska också få plats, lite friare mot kanterna
      const step = Math.max(1, Math.floor(a.length / 24)), ar = a.filter((_, i) => i % step === 0);
      const inb = (p, x0, x1, y0, y1) => { const q = m.project([p[1], p[0]]); return q.x > W * x0 && q.x < W * x1 && q.y > H * y0 && q.y < H * y1; };
      const ok = () => key.every(p => inb(p, .08, .92, .3, .9)) && ar.every(p => inb(p, .03, .97, .24, .96));
      if (maybe && this.view && this.view.W === W && this.view.H === H && ok()) return;
      let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
      pts.forEach(p => { la0 = Math.min(la0, p[0]); la1 = Math.max(la1, p[0]); lo0 = Math.min(lo0, p[1]); lo1 = Math.max(lo1, p[1]); });
      const cam = m.cameraForBounds([[lo0, la0], [lo1, la1]], { padding: 10, bearing: this.opt.bearing }) || { zoom: 14, center: [(lo0 + lo1) / 2, (la0 + la1) / 2] };
      const c = cam.center.lng != null ? [cam.center.lng, cam.center.lat] : cam.center;
      const prev = this.view && this.view.W === W && this.view.H === H ? { center: m.getCenter(), zoom: m.getZoom() } : null;
      let z = Math.min(16.5, cam.zoom + this.opt.boost), cc = c;
      const all = key.concat(ar);
      for (let round = 0; round < 3; round++){
        for (let k = 0; k < 40; k++, z -= 0.1){
          m.jumpTo({ center: cc, zoom: z, pitch: this.opt.pitch, bearing: this.opt.bearing });
          if (z <= 12 || ok()) break;
        }
        // centrera det som ska synas i rutan (vinkeln trycker ihop det som är långt bort), och försök sedan zooma in igen
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
        all.forEach(p => { const q = m.project([p[1], p[0]]); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); });
        const dx = (x0 + x1) / 2 - W / 2, dy = (y0 + y1) / 2 - H * .6;
        if (Math.abs(dx) < W * .02 && Math.abs(dy) < H * .02) break;
        const n = m.unproject([W / 2 + dx, H / 2 + dy]); cc = [n.lng, n.lat];
        if (round < 2) z += 0.4;
      }
      m.jumpTo({ center: cc, zoom: z, pitch: this.opt.pitch, bearing: this.opt.bearing });
      if (!ok()) for (let k = 0; k < 40 && z > 12; k++){ z -= 0.1; m.jumpTo({ center: cc, zoom: z }); if (ok()) break; }
      this.view = { W, H, z };
      // glid till den nya vyn i stället för att hoppa
      if (prev && (Math.abs(prev.zoom - z) > .02 || prev.center.distanceTo(m.getCenter()) > 5)){
        const to = { center: m.getCenter(), zoom: z };
        m.jumpTo(prev); m.easeTo(Object.assign(to, { duration: 1500 }));
      }
    }
    ll(x, y){ if (!this.map) return null; const p = this.map.unproject([x, y]); return [p.lat, p.lng]; }
  }
  window.BusMap3D = BusMap3D;
  // 3D om skärmen klarar WebGL, annars den platta kartan
  if (window.BusMap) window.BusMap.make = (host, opt) => {
    if (opt && opt.flat || !webgl()) return new window.BusMap(host, opt);
    const m = new BusMap3D(host, Object.assign({}, opt, { onFail(){ host.className = ""; const f = new window.BusMap(host, opt); m.fallback = f; if (m.d) f.update(m.d); } }));
    const up = m.update.bind(m), ll = m.ll.bind(m);
    m.update = d => m.fallback ? m.fallback.update(d) : up(d);
    m.ll = (x, y) => m.fallback ? m.fallback.ll(x, y) : ll(x, y);
    return m;
  };
})();
