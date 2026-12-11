/* Bussen kommer – kartan (Blaupunkt-skärmen och Nest Hub).
   Data från /api/buslive (servern läser Dalatrafiks GPS-positioner, se buslive.py).
   Kartbilderna är OpenStreetMaps vanliga karta, omfärgad av servern till appens stil (nest) eller svartvit (bp). */
(function(){
  const TILE = "/api/tile/{t}/{z}/{x}/{y}.png";   // OpenStreetMap via servern (ingen nyckel), färgad där
  const px = (lat, lon, z) => { const n = 256 * Math.pow(2, z), s = Math.sin(lat * Math.PI / 180);
    return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
  const css = `
.blm{position:relative;overflow:hidden;background:#0b0c0b}
.blm .tl{position:absolute;inset:0}
.blm .tl img{position:absolute;user-select:none;pointer-events:none}
.blm.nest{background:#11151f}
.blm svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.blm .att{position:absolute;right:6px;bottom:4px;font:10px/1 Arial,sans-serif;color:rgba(255,255,255,.45)}
.blm .nobus{position:absolute;left:0;right:0;bottom:14%;text-align:center;font:600 18px/1.3 system-ui,sans-serif;color:rgba(255,255,255,.7)}
.blm.bp .nobus{font-family:"Courier New",monospace;letter-spacing:.15em;text-transform:uppercase}`;
  let styled = false;

  class BusMap {
    constructor(host, opt){
      this.host = host; this.opt = Object.assign({ theme: "nest", fps: 30 }, opt || {});
      if (!styled){ const s = document.createElement("style"); s.textContent = css; document.head.append(s); styled = true; }
      host.classList.add("blm", this.opt.theme);
      host.innerHTML = `<div class="tl"></div><svg></svg><div class="att">© OpenStreetMap</div><div class="nobus" style="display:none"></div>`;
      this.tl = host.querySelector(".tl"); this.svg = host.querySelector("svg"); this.nb = host.querySelector(".nobus");
      this.view = null; this.d = null; this.pos = null; this.from = null; this.to = null; this.t0 = 0; this.dur = 1;
      this.raf = 0; this.loop = this.loop.bind(this);
    }
    update(d){
      // area-läge (Nest Hubs bussida): kartan över området visas alltid, bussen bara när den syns
      if (!d || (!d.active && !(this.opt.area && d.stop))){ this.d = null; return; }
      const prevTrip = this.d && (this.d.line + this.d.sched);
      this.d = d;
      const b = d.bus ? [d.bus.lat, d.bus.lon] : null;
      if (b){
        if (!this.pos || prevTrip !== d.line + d.sched){ this.pos = b; this.from = b; this.to = b; }
        else { this.from = this.pos.slice(); this.to = b; this.t0 = performance.now(); this.dur = 1200; }   // flyttas till den senaste riktiga positionen (ingen gissning framåt)
      } else { this.pos = null; }
      this.nb.style.display = b || !d.active ? "none" : "";
      this.nb.textContent = b || !d.active ? "" : "Bussen syns inte på kartan än";
      this.fit(true);
      if (!this.raf) this.raf = requestAnimationFrame(this.loop);
    }
    // vyn: hållplatsen och bussen med marginal; byts bara när bussen är nära kanten eller det går att zooma in
    fit(maybe){
      const d = this.d; if (!d || !d.stop) return;
      const W = this.host.clientWidth || 600, H = this.host.clientHeight || 400;
      const pts = [[d.stop.lat, d.stop.lon]]; if (this.to && d.bus) pts.push(this.to);
      if (this.opt.area && d.area && d.area.length){ const a = d.area; [a[0], a[a.length >> 1], a[a.length - 1]].forEach(p => pts.push(p)); }
      else if (!this.to && d.path && d.path.length) pts.push(d.path[0]);
      if (this.opt.area && d.home) pts.push([d.home.lat, d.home.lon]);
      // zoomnivå (med decimaler) så att allt fyller ~88 % (området) eller ~62 % (bara buss och hållplats)
      const fr = this.opt.area ? (this.opt.fill || 0.88) : 0.62, P0 = pts.map(p => px(p[0], p[1], 0));
      const w0 = Math.max(...P0.map(p => p[0])) - Math.min(...P0.map(p => p[0])) || 1e-9, h0 = Math.max(...P0.map(p => p[1])) - Math.min(...P0.map(p => p[1])) || 1e-9;
      const [pt, pr, pb, pl0] = this.opt.pad || [0, 0, 0, 0], Wa = W - pl0 - pr, Ha = H - pt - pb;   // plats som rutor ligger över
      let z = Math.max(12, Math.min(17.5, Math.log2(Math.min(Wa * fr / w0, Ha * fr / h0))));
      const [sx, sy] = this.opt.shift || [0, 0];       // flytta vyn (andel av bredd/höjd), t.ex. snett ned åt vänster
      // hållplatsen, huset och bussen ska alltid synas: zooma ut lite i taget tills de får plats
      const key = [[d.stop.lat, d.stop.lon]]; if (d.home) key.push([d.home.lat, d.home.lon]); if (this.to && d.bus) key.push(this.to);
      let P, cx, cy;
      for (let k = 0; k < 40; k++, z -= 0.1){
        P = pts.map(p => px(p[0], p[1], z));
        cx = (Math.max(...P.map(p => p[0])) + Math.min(...P.map(p => p[0]))) / 2 - (pl0 + Wa / 2 - W / 2) + sx * W;
        cy = (Math.max(...P.map(p => p[1])) + Math.min(...P.map(p => p[1]))) / 2 - (pt + Ha / 2 - H / 2) + sy * H;
        if (z <= 12 || key.every(p => { const q = px(p[0], p[1], z), x = q[0] - cx + W / 2, y = q[1] - cy + H / 2; return x > W * .08 && x < W * .92 && y > H * .1 && y < H * .9; })) break;
      }
      const v = this.view;
      if (maybe && v && v.W === W && v.H === H){
        const inside = key.every(p => { const q = px(p[0], p[1], v.z); const x = q[0] - v.cx + W / 2, y = q[1] - v.cy + H / 2; return x > pl0 + Wa * .1 && x < pl0 + Wa * .9 && y > pt + Ha * .1 && y < pt + Ha * .9; });
        if (inside && Math.abs(z - v.z) < 0.3) return;
      }
      this.view = { z, cx, cy, W, H };
      this.tiles();
    }
    tiles(){
      const { z, cx, cy, W, H } = this.view, zt = Math.min(18, Math.ceil(z - 0.05)), n = Math.pow(2, zt), k = Math.pow(2, z - zt), T = 256 * k;
      const tx = cx / k, ty = cy / k;     // mitten i bildrutornas egen zoomnivå
      const x0 = Math.floor((tx - W / 2 / k) / 256), x1 = Math.floor((tx + W / 2 / k) / 256), y0 = Math.floor((ty - H / 2 / k) / 256), y1 = Math.floor((ty + H / 2 / k) / 256);
      const frag = document.createDocumentFragment();
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++){
        if (y < 0 || y >= n) continue;
        const im = new Image(); im.decoding = "async"; im.alt = ""; im.onerror = () => { im.style.visibility = "hidden"; };
        im.src = TILE.replace("{t}", this.opt.theme === "bp" ? "bp" : "nest").replace("{z}", zt).replace("{x}", ((x % n) + n) % n).replace("{y}", y);
        im.style.left = (x * T - cx + W / 2) + "px"; im.style.top = (y * T - cy + H / 2) + "px"; im.style.width = im.style.height = (T + 0.5) + "px";
        frag.append(im);
      }
      this.tl.replaceChildren(frag);
    }
    xy(p){ const v = this.view, q = px(p[0], p[1], v.z); return [q[0] - v.cx + v.W / 2, q[1] - v.cy + v.H / 2]; }
    // skärmpunkt (i kartan) -> [lat, lon]
    ll(x, y){ const v = this.view; if (!v) return null; const n = 256 * Math.pow(2, v.z), X = x + v.cx - v.W / 2, Y = y + v.cy - v.H / 2;
      const lon = X / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * Y / n))) * 180 / Math.PI; return [lat, lon]; }
    loop(now){
      this.raf = 0;
      if (!this.d || !this.host.isConnected) return;
      // dold karta ritas inte; synlig ritas med högst ~30 bilder/s (räcker för en buss)
      if (!this.host.offsetParent || now - (this.last || 0) < 1000 / this.opt.fps - 2){ this.raf = requestAnimationFrame(this.loop); return; }
      this.last = now;
      if (!this.view || this.view.W !== this.host.clientWidth || this.view.H !== this.host.clientHeight) this.fit(false);
      if (this.to && this.from){
        const f = Math.min(1, (now - this.t0) / this.dur), e = f < 1 ? f : 1;
        this.pos = [this.from[0] + (this.to[0] - this.from[0]) * e, this.from[1] + (this.to[1] - this.from[1]) * e];
      }
      this.draw();
      this.raf = requestAnimationFrame(this.loop);
    }
    draw(){
      const d = this.d, bp = this.opt.theme === "bp", v = this.view; if (!v) return;
      const ink = bp ? "#f1f3f1" : "#f0a63a", bg = bp ? "#0b0c0b" : "#1b1206";
      const pl = a => (a || []).map(p => this.xy(p).map(n => n.toFixed(1)).join(",")).join(" ");
      let path = d.active || d.bus ? pl(d.path) : "", area = this.opt.area ? pl(d.area) : "", done = "";
      if (this.opt.area && d.area && d.area.length && this.pos){
        // bussen i området: vägen den har kört är heldragen och svag, vägen kvar till hållplatsen heldragen och stark
        let bi = 0, bd = 1e18;
        d.area.forEach((p, i) => { const q = (p[0] - this.pos[0]) ** 2 + ((p[1] - this.pos[1]) * 0.49) ** 2; if (q < bd){ bd = q; bi = i; } });
        let si = d.area.length - 1, sd2 = 1e18;
        d.area.forEach((p, i) => { const q = (p[0] - d.stop.lat) ** 2 + ((p[1] - d.stop.lon) * 0.49) ** 2; if (q < sd2){ sd2 = q; si = i; } });
        done = pl(d.area.slice(0, bi + 1).concat([this.pos]));
        path = pl([this.pos].concat(d.area.slice(bi + 1, Math.max(bi + 1, si) + 1)));
        area = pl(d.area.slice(si));
      }
      const s = d.stop ? this.xy([d.stop.lat, d.stop.lon]) : null;
      const b = this.pos ? this.xy(this.pos) : null;
      const sc = Math.max(.7, Math.min(1.4, Math.min(v.W, v.H) / 520));
      const label = String(d.line || "").slice(0, 4);
      let h = "";
      if (area) h += `<polyline points="${area}" fill="none" stroke="${ink}" stroke-opacity=".38" stroke-width="${5 * sc}" stroke-dasharray="${2 * sc} ${10 * sc}" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (done) h += `<polyline points="${done}" fill="none" stroke="${ink}" stroke-opacity=".45" stroke-width="${5 * sc}" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (path) h += `<polyline points="${path}" fill="none" stroke="${bp ? "#000" : "#000"}" stroke-opacity=".55" stroke-width="${11 * sc}" stroke-linejoin="round" stroke-linecap="round"/><polyline points="${path}" fill="none" stroke="${ink}" stroke-width="${6 * sc}" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (d.home){
        const hp = this.xy([d.home.lat, d.home.lon]), r = 15 * sc, hx = hp[0], hy = hp[1];
        h += `<circle cx="${hx}" cy="${hy}" r="${r + 4 * sc}" fill="${bp ? "#0b0c0b" : "#11151f"}" stroke="${bp ? "#f1f3f1" : "#f0a63a"}" stroke-width="${2.5 * sc}"/>` +
             `<path d="M${hx - 8 * sc} ${hy + 7 * sc}V${hy - 1 * sc}L${hx} ${hy - 8 * sc}L${hx + 8 * sc} ${hy - 1 * sc}V${hy + 7 * sc}Z" fill="${bp ? "#f1f3f1" : "#f0a63a"}"/>` +
             `<text x="${hx}" y="${hy + r + 20 * sc}" text-anchor="middle" font-family="${bp ? "Courier New,monospace" : "system-ui,sans-serif"}" font-weight="800" font-size="${14 * sc}" fill="${bp ? "#f1f3f1" : "#f0a63a"}" stroke="${bp ? "#0b0c0b" : "#11151f"}" stroke-width="${4 * sc}" paint-order="stroke">HEMMA</text>`;
      }
      if (s){
        const r = 17 * sc;
        h += bp ? `<rect x="${s[0] - r}" y="${s[1] - r}" width="${2 * r}" height="${2 * r}" rx="${4 * sc}" fill="#f1f3f1" stroke="#000" stroke-width="${3 * sc}"/><text x="${s[0]}" y="${s[1] + 8 * sc}" text-anchor="middle" font-family="Arial,sans-serif" font-weight="900" font-size="${23 * sc}" fill="#0b0c0b">H</text>`
                : `<circle cx="${s[0]}" cy="${s[1]}" r="${r + 4 * sc}" fill="#fff"/><circle cx="${s[0]}" cy="${s[1]}" r="${r}" fill="#2b6fd6"/><text x="${s[0]}" y="${s[1] + 8 * sc}" text-anchor="middle" font-family="Arial,sans-serif" font-weight="900" font-size="${22 * sc}" fill="#fff">H</text>`;
      }
      if (b){
        const r = 27 * sc, pulse = 1 + 0.18 * Math.sin(performance.now() / 380);
        h += `<circle cx="${b[0]}" cy="${b[1]}" r="${r * 1.55 * pulse}" fill="${ink}" opacity=".22"/><circle cx="${b[0]}" cy="${b[1]}" r="${r}" fill="${ink}" stroke="${bg}" stroke-width="${3 * sc}"/>` +
             `<text x="${b[0]}" y="${b[1] + (label.length > 3 ? 7 : 8) * sc}" text-anchor="middle" font-family="Arial,sans-serif" font-weight="900" font-size="${(label.length > 3 ? 17 : 21) * sc}" fill="${bg}">${label}</text>`;
      }
      this.svg.innerHTML = h;
    }
  }
  window.BusMap = BusMap;

  // Gemensam hämtning: frågar servern oftare när en buss är nära
  window.BusLive = {
    d: null, subs: [], t: 0,
    on(fn){ this.subs.push(fn); if (!this.t) this.tick(); },
    async tick(){
      let d = null;
      try { d = await (await fetch("/api/buslive", { cache: "no-store" })).json(); } catch(e){}
      if (d){ d.got = Date.now(); this.d = d; this.subs.forEach(f => { try { f(d); } catch(e){} }); }
      this.t = setTimeout(() => this.tick(), d && d.active ? Math.max(4000, Math.min(15000, (d.poll || 10) * 500)) : 20000);
    },
    // minuter kvar, räknat på klockan i webbläsaren
    left(d){ d = d || this.d; if (!d || !d.eta) return null; return Math.max(0, d.eta * 1000 - (d.now ? d.now * 1000 + (Date.now() - d.got) : Date.now())); }
  };
})();
