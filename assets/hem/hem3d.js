/* Hemmet i 3D: huset (ritat i redigeraren på /hem, byggd på blueprint3d, MIT) med lamporna,
   Sonos och Blaupunkt där de står. Lamporna lyser i 3D i sin riktiga färg och ljusstyrka.
   Visas på /hem (datorn) och på Nest Hub (nestapp.html).

   home (GET /api/home): {v: 2, bp: "<blueprint3d-planen>", rooms: {rummets id: {name}}, cam: {pos, target}}
   Enheterna är möbler med metadata.extra = {dev: "lamp"|"speaker"|"blaupunkt"|"nesthub", ref, sort}.

   new Hem3D(el, {big, send(cmd), data() -> {st, rooms, vals}, toast}) ; .setHome(h) ; .update() */
(function(){
"use strict";
const B = window.BP3D, THREE = B && B.THREE, A = "/assets/hem/";
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));

// ---- möbler (Kenney Furniture Kit, CC0) och egna modeller. [namn, fil, typ, skala efter "h"öjd/"w"idd i cm, modellens mått i m]
// typ: 1 golv, 2 vägg, 3 i väggen (fönster), 7 i väggen från golvet (dörr), 8 platt på golvet (matta), 9 mot väggen
const CATALOG = [
  ["Vardagsrum", [
    ["Soffa", "k-loungeSofa", 1, "h", 82, .46], ["Lång soffa", "k-loungeSofaLong", 1, "h", 82, .46], ["Hörnsoffa", "k-loungeSofaCorner", 1, "h", 82, .46],
    ["Designsoffa", "k-loungeDesignSofa", 1, "h", 75, .4], ["Hörnsoffa, design", "k-loungeDesignSofaCorner", 1, "h", 75, .4], ["Fåtölj", "k-loungeChair", 1, "h", 82, .46],
    ["Vilfåtölj", "k-loungeChairRelax", 1, "h", 100, .63], ["Designfåtölj", "k-loungeDesignChair", 1, "h", 75, .4], ["Fotpall", "k-loungeSofaOttoman", 1, "h", 42, .23],
    ["Soffbord", "k-tableCoffee", 1, "h", 42, .23], ["Soffbord, glas", "k-tableCoffeeGlass", 1, "h", 42, .23], ["Litet soffbord", "k-tableCoffeeSquare", 1, "h", 42, .23],
    ["Sidobord", "k-sideTable", 9, "h", 55, .384], ["TV-bänk", "k-cabinetTelevision", 9, "h", 50, .31], ["TV-bänk med luckor", "k-cabinetTelevisionDoors", 9, "h", 50, .31],
    ["Bokhylla", "k-bookcaseOpen", 9, "h", 190, .88], ["Låg bokhylla", "k-bookcaseOpenLow", 9, "h", 85, .4], ["Bred bokhylla", "k-bookcaseClosedWide", 9, "h", 180, .79],
    ["Krukväxt", "k-pottedPlant", 1, "h", 110, .654], ["Matta", "k-rugRectangle", 8, "w", 200, 1.57], ["Rundad matta", "k-rugRounded", 8, "w", 200, 1.57],
    ["Rund matta", "k-rugRound", 8, "w", 160, .92], ["Kvadratisk matta", "k-rugSquare", 8, "w", 160, .904], ["Dörrmatta", "k-rugDoormat", 8, "w", 80, .429],
    ["Bänk", "k-benchCushion", 1, "h", 48, .46], ["Takfläkt", "k-ceilingFan", 2, "h", 25, .134]
  ]],
  ["Kök", [
    ["Köksskåp", "k-kitchenCabinet", 9, "h", 90, .45], ["Lådskåp", "k-kitchenCabinetDrawer", 9, "h", 90, .45], ["Hörnskåp", "k-kitchenCabinetCornerInner", 9, "h", 90, .45],
    ["Diskbänk", "k-kitchenSink", 9, "h", 90, .49], ["Spis", "k-kitchenStove", 9, "h", 90, .45], ["Spis, glaskeramik", "k-kitchenStoveElectric", 9, "h", 90, .45],
    ["Kyl/frys", "k-kitchenFridgeLarge", 9, "h", 200, .92], ["Kylskåp", "k-kitchenFridge", 9, "h", 185, .92], ["Inbyggd kyl", "k-kitchenFridgeBuiltIn", 9, "h", 200, .869],
    ["Överskåp", "k-kitchenCabinetUpper", 2, "h", 70, .39], ["Dubbelt överskåp", "k-kitchenCabinetUpperDouble", 2, "h", 70, .39], ["Köksfläkt", "k-hoodModern", 2, "h", 60, .4],
    ["Köksbar", "k-kitchenBar", 1, "h", 95, .42], ["Barstol", "k-stoolBar", 1, "h", 75, .435], ["Matbord", "k-table", 1, "h", 75, .327], ["Matbord med duk", "k-tableCloth", 1, "h", 75, .327],
    ["Runt matbord", "k-tableRound", 1, "h", 75, .367], ["Glasbord", "k-tableGlass", 1, "h", 75, .327], ["Stol", "k-chair", 1, "h", 88, .47], ["Stol med dyna", "k-chairCushion", 1, "h", 88, .46],
    ["Modern stol", "k-chairModernCushion", 1, "h", 88, .46], ["Rundad stol", "k-chairRounded", 1, "h", 88, .455], ["Mikrovågsugn", "k-kitchenMicrowave", 1, "h", 30, .18],
    ["Kaffebryggare", "k-kitchenCoffeeMachine", 1, "h", 35, .177]
  ]],
  ["Sovrum och arbetsrum", [
    ["Dubbelsäng", "k-bedDouble", 1, "w", 160, .956], ["Enkelsäng", "k-bedSingle", 1, "w", 90, .571], ["Våningssäng", "k-bedBunk", 1, "w", 90, .571],
    ["Nattduksbord", "k-cabinetBedDrawerTable", 9, "h", 55, .263], ["Garderob", "k-bookcaseClosedDoors", 9, "h", 200, .85], ["Skåp", "k-bookcaseClosed", 9, "h", 190, .85],
    ["Skrivbord", "k-desk", 9, "h", 74, .384], ["Hörnskrivbord", "k-deskCorner", 9, "h", 74, .384], ["Kontorsstol", "k-chairDesk", 1, "h", 100, .608],
    ["Datorskärm", "k-computerScreen", 1, "h", 45, .294], ["Hatthylla", "k-coatRackStanding", 1, "h", 175, .77], ["Klädhängare på väggen", "k-coatRack", 2, "h", 30, .28]
  ]],
  ["Badrum och tvätt", [
    ["Toalett", "k-toilet", 9, "h", 80, .451], ["Toalett, kantig", "k-toiletSquare", 9, "h", 80, .451], ["Handfat", "k-bathroomSink", 9, "h", 90, .56],
    ["Handfat, kantigt", "k-bathroomSinkSquare", 9, "h", 90, .58], ["Badkar", "k-bathtub", 9, "w", 170, 1.19], ["Dusch", "k-shower", 9, "h", 205, 1.094],
    ["Rund dusch", "k-showerRound", 9, "h", 205, 1.094], ["Spegel", "k-bathroomMirror", 2, "h", 70, .435], ["Badrumsskåp", "k-bathroomCabinet", 2, "h", 60, .39],
    ["Kommod", "k-bathroomCabinetDrawer", 9, "h", 85, .472], ["Tvättmaskin", "k-washer", 9, "h", 85, .47], ["Torktumlare", "k-dryer", 9, "h", 85, .47],
    ["Tvätt och tork", "k-washerDryerStacked", 9, "h", 170, .94], ["Papperskorg", "k-trashcan", 1, "h", 45, .428]
  ]],
  ["Dörrar och fönster", [
    ["Dörr", "k-doorway", 7, "h", 205, 1.01], ["Dörr, öppen", "k-doorwayOpen", 7, "h", 205, 1.01], ["Ytterdörr", "k-doorwayFront", 7, "h", 205, 1.01],
    ["Fönster", "fonster", 3, "s", 1], ["Brett fönster", "fonster-brett", 3, "s", 1]
  ]]
];
// enheterna: lampsorter, högtalare, Blaupunkt och Nest Hub. ly = var ljuset sitter (cm över golvet)
const LAMPS = {
  tak:   ["Taklampa", "taklampa", 1, "s", 1, 195], kupa: ["Taklampa, kupa", "taklampa-kupa", 1, "s", 1, 185], spot: ["Spotlist i taket", "spotlist", 1, "s", 1, 225],
  golv:  ["Golvlampa", "k-lampRoundFloor", 1, "h", 160, .86, 150], golv2: ["Golvlampa, kantig", "k-lampSquareFloor", 1, "h", 160, .86, 150],
  bord:  ["Bordslampa", "k-lampRoundTable", 1, "h", 45, .314, 40], bord2: ["Bordslampa, kantig", "k-lampSquareTable", 1, "h", 45, .29, 40],
  vagg:  ["Vägglampa", "k-lampWall", 2, "h", 22, .093, 0], list: ["Ljuslist", "ljuslist", 1, "s", 1, 5]
};
const SPEAKERS = {
  symfonisk: ["Symfonisk (bokhylla)", "symfonisk", 1, "s", 1], soundbar: ["Soundbar (Arc)", "soundbar", 9, "s", 1],
  golv: ["Golvhögtalare", "k-speaker", 1, "h", 100, .636], liten: ["Liten högtalare", "k-speakerSmall", 1, "h", 40, .298]
};
const SPECIAL = { blaupunkt: ["Blaupunkt-skåpet", "blaupunkt", 9, "s", 1], nesthub: ["Nest Hub", "nesthub", 1, "s", 1] };
const FLOORS = [["golv-ek", "Ek"], ["golv-ljus", "Ljust trä"], ["golv-mork", "Mörkt trä"], ["golv-schack", "Schackrutigt"], ["golv-kakel", "Kakel"], ["golv-klinker", "Klinker"], ["golv-betong", "Betong"], ["golv-matta", "Heltäckning"]];
const WALLS = [["vagg-vit", "Vit"], ["vagg-beige", "Beige"], ["vagg-gra", "Grå"], ["vagg-gron", "Grön"], ["vagg-bla", "Blå"], ["vagg-mork", "Mörk"]];
function scaleOf(e){ return e[3] === "s" ? e[4] : e[4] / (e[5] * 100); }

function whiteCol(t){ t = (t == null ? 40 : t) / 100; const a = [255, 186, 104], b = [222, 234, 255];
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join(""); }
function pip(x, y, pts){ let inside = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++){ const a = pts[i], b = pts[j];
  if (((a.y > y) !== (b.y > y)) && (x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x)) inside = !inside; } return inside; }
function webgl2(){ try { return !!document.createElement("canvas").getContext("webgl2"); } catch(e){ return false; } }

const CSS = `
.h3{position:relative;width:100%;height:100%;overflow:hidden}
.h3-gl{position:absolute;inset:0}
.h3-gl canvas{display:block}
.h3-lab{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.h3-l{position:absolute;transform:translate(-50%,-50%);background:rgba(17,18,21,.78);color:#f2efe8;border-radius:14px;padding:5px 12px;text-align:center;white-space:nowrap;font-weight:750;font-size:14px;line-height:1.2;box-shadow:0 2px 10px rgba(0,0,0,.3)}
.h3-l small{display:block;font-size:11.5px;font-weight:650;color:#a3a6ad}
.h3-l small.on{color:#f6c46a}
.h3-big .h3-l{font-size:17px;padding:6px 14px}.h3-big .h3-l small{font-size:13.5px}
.h3-n{position:absolute;transform:translate(-50%,-100%);width:24px;height:24px;border-radius:50%;background:#f0a63a;color:#1a1204;font-weight:900;font-size:14px;display:flex;align-items:center;justify-content:center}
.h3-msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;color:#a3a6ad;padding:30px;line-height:1.45;font-size:16px}
.h3-big .h3-msg{font-size:20px}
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
function css(){ if (!document.getElementById("h3-css")){ const s = document.createElement("style"); s.id = "h3-css"; s.textContent = CSS; document.head.appendChild(s); } }

// gemensam inställning för både visningen och redigeraren
function setupConfig(){
  B.Configuration.setValue(B.configDimUnit, B.dimMeter);
  B.Configuration.setValue(B.configWallThickness, 12);
  B.Configuration.setValue(B.configWallHeight, 250);
}
const EMPTY = { floorplan: { corners: {}, walls: [], wallTextures: [], floorTextures: {}, newFloorTextures: {} }, items: [] };

class Hem3D {
  constructor(el, opt){
    css();
    this.el = el; this.opt = opt || {}; this.ov = {}; this.home = null; this.lights = new Map(); this.sigv = "";
    el.classList.add("h3"); if (this.opt.big) el.classList.add("h3-big");
    this.sheet = document.createElement("div"); this.sheet.className = "hp-sheet" + (this.opt.big ? " hp-big" : "");
    this.sheet.innerHTML = `<div class="hp-in"></div>`;
    this.ev = this.opt.big ? "pointerup" : "click";
    this.sheet.addEventListener(this.ev, e => { if (e.target === this.sheet && Date.now() - (this._openAt || 0) > 450) this.close(); });
    document.body.appendChild(this.sheet);
    if (!B || !webgl2()){ this.ok = false; el.innerHTML = `<div class="h3-msg">Den här skärmen klarar inte 3D-grafiken (WebGL 2).</div>`; return; }
    this.ok = true;
    el.innerHTML = `<div class="h3-gl"></div><div class="h3-lab"></div><div class="h3-msg" style="display:none"></div>`;
    this.gl = el.querySelector(".h3-gl"); this.lab = el.querySelector(".h3-lab"); this.msg = el.querySelector(".h3-msg");
    setupConfig();
    this.bp = new B.Blueprint3d({ threeElement: this.gl, widget: true, enableWheelZoom: !this.opt.big, main: { resize: false, spin: false } });
    const sc = this.bp.model.scene.getScene();
    sc.traverse(o => { if (o.isHemisphereLight) this.hemi = o; if (o.isDirectionalLight) this.sun = o; });
    if (this.opt.big) this.bp.three.controls.enabled = false;           // Nest Hub: fast vinkel, bara tryck
    this.bp.model.scene.itemLoadedCallbacks.add(() => { clearTimeout(this._lt); this._lt = setTimeout(() => this.refresh(true), 120); });
    this._wire();
    if (window.ResizeObserver) new ResizeObserver(() => { this.bp.three.updateWindowSize(); this._labels(true); }).observe(el);
    const tick = () => { this._labels(); this._raf = requestAnimationFrame(tick); };
    tick();
  }
  data(){ const d = (this.opt.data && this.opt.data()) || {}; return { st: d.st || {}, rooms: d.rooms || {}, vals: d.vals || {} }; }
  lamp(id){ return (this.data().st.lamps || []).find(l => String(l.id) === String(id)); }
  lampState(id){
    const st = (this.data().st.states || {})[String(id)] || {}, o = this.ov[id];
    const s = Object.assign({}, st, o && Date.now() < o.until ? o.s : {});
    s.col = s.kind === "color" && s.color ? s.color : whiteCol(s.temp);
    return s;
  }
  speakerNow(ref){ return this.data().rooms[ref] || {}; }
  items(){ return this.ok ? this.bp.model.scene.getItems() : []; }
  rooms(){ return this.ok ? this.bp.model.floorplan.getRooms() : []; }
  roomName(r){ const n = ((this.home && this.home.rooms) || {})[r.getUuid()]; return n && n.name ? n.name : ""; }
  roomOfPoint(x, z){ return this.rooms().find(r => pip(x, z, r.corners.map(c => ({ x: c.x, y: c.y })))); }
  itemsIn(r){ return this.items().filter(it => r && pip(it.position.x, it.position.z, r.corners.map(c => ({ x: c.x, y: c.y })))); }
  setHome(h){
    if (!this.ok) return;
    this.home = h || {};
    const sig = JSON.stringify([h && h.bp, h && h._rev]);
    if (sig === this._homeSig){ this.refresh(true); return; }
    this._homeSig = sig;
    for (const L of this.lights.values()) L.light.parent && L.light.parent.remove(L.light);
    this.lights.clear();
    if (!h || h.v !== 2 || !h.bp){ this.bp.model.loadSerialized(JSON.stringify(EMPTY)); this.msg.style.display = ""; this.msg.innerHTML = "Huset är inte ritat ännu.<br>Rita upp det på datorn: öppna /hem och tryck Redigera."; return; }
    this.msg.style.display = "none";
    try { this.bp.model.loadSerialized(h.bp); } catch(e){ this.msg.style.display = ""; this.msg.textContent = "Kunde inte läsa planen."; return; }
    setTimeout(() => this.applyCam(), 80);
  }
  applyCam(){
    const c = this.home && this.home.cam, t = this.bp.three;
    if (c && c.pos && c.target){ t.camera.position.set(c.pos[0], c.pos[1], c.pos[2]); t.controls.target.set(c.target[0], c.target[1], c.target[2]); t.controls.update(); }
    else {
      // ingen sparad vinkel: snett ovanifrån, hela huset syns
      const ctr = this.bp.model.floorplan.getCenter(), size = this.bp.model.floorplan.getSize(), d = Math.max(size.x, size.z, 300);
      t.controls.target.set(ctr.x, 0, ctr.z); t.camera.position.set(ctr.x, d * 1.05, ctr.z + d * .62); t.controls.update();
    }
    t.needsUpdate(); this._labels(true);
  }
  // ---- ljuset ----
  update(){ this.refresh(false); }
  refresh(force){
    if (!this.ok) return;
    const its = this.items(), d = this.data();
    const sig = JSON.stringify([its.length, its.filter(i => i.metadata.extra && i.metadata.extra.dev === "lamp").map(i => { const s = this.lampState(i.metadata.extra.ref); return [s.on, s.col, s.dim]; }),
      its.filter(i => i.metadata.extra && i.metadata.extra.ref && i.metadata.extra.dev !== "lamp").map(i => { const n = this.speakerNow(i.metadata.extra.ref); return [n.playing, n.title]; }), d.vals.screen, d.vals.jalusi, (this.home || {}).rooms]);
    if (!force && sig === this.sigv) return;
    const changed = sig !== this.sigv; this.sigv = sig;
    const sc = this.bp.model.scene.getScene();
    let anyOn = false;
    for (const it of its){
      const ex = it.metadata.extra; if (!ex || ex.dev !== "lamp") continue;
      let L = this.lights.get(it);
      if (!L){
        const light = new THREE.PointLight(0xffffff, 0, 700, 1.25); sc.add(light);
        const mats = (Array.isArray(it.material) ? it.material : [it.material]).map(m => m.clone());
        it.material = Array.isArray(it.material) ? mats : mats[0];
        L = { light, mats }; this.lights.set(it, L);
      }
      const spec = LAMPS[ex.sort] || LAMPS.tak, ly = spec[2] === 2 ? it.position.y : (spec[6] != null ? spec[6] : spec[5]);
      L.light.position.set(it.position.x, ly, it.position.z);
      const s = this.lampState(ex.ref), dim = Math.max(5, s.dim || 100) / 100;
      if (s.on){ anyOn = true; L.light.color.set(s.col); L.light.intensity = (ex.sort === "list" ? .5 : 1) * dim * 3200;
        L.mats.forEach(m => { if (m.emissive){ m.emissive.set(s.col); m.emissiveIntensity = .35 + .4 * dim; } }); }
      else { L.light.intensity = 0; L.mats.forEach(m => { if (m.emissive) m.emissive.set(0x000000); }); }
    }
    // lampor som tagits bort
    for (const [it, L] of this.lights) if (!its.includes(it)){ sc.remove(L.light); this.lights.delete(it); }
    // dagsljuset dämpas så att lamporna syns
    if (this.hemi) this.hemi.intensity = anyOn ? 1.0 : 1.6;
    if (this.sun) this.sun.intensity = .45;
    this.bp.three.needsUpdate();
    this._labels(true);
    if (changed) this.refreshSheet();
  }
  // ---- namnen på rummen och noter över högtalare som spelar ----
  _labels(force){
    if (!this.ok) return;
    const cam = this.bp.three.camera, key = cam.matrixWorld.elements.map(v => v.toFixed(2)).join() + this.gl.clientWidth + "x" + this.gl.clientHeight;
    if (!force && key === this._lk) return; this._lk = key;
    const t = this.bp.three, out = [];
    for (const r of this.rooms()){
      const name = this.roomName(r); if (!name) continue;
      const pts = r.corners; let x = 0, z = 0; pts.forEach(c => { x += c.x; z += c.y; }); x /= pts.length; z /= pts.length;
      const p = t.projectVector(new THREE.Vector3(x, 10, z), true);
      if (p.x < -50 || p.y < -50 || p.x > this.gl.clientWidth + 50 || p.y > this.gl.clientHeight + 50) continue;
      const inR = this.itemsIn(r), lamps = inR.filter(i => i.metadata.extra && i.metadata.extra.dev === "lamp" && i.metadata.extra.ref);
      const on = lamps.filter(i => this.lampState(i.metadata.extra.ref).on).length;
      const music = inR.filter(i => i.metadata.extra && i.metadata.extra.ref && (i.metadata.extra.dev === "speaker" || i.metadata.extra.dev === "blaupunkt")).map(i => this.speakerNow(i.metadata.extra.ref)).find(n => n.playing);
      let sub = lamps.length ? (on ? on + " av " + lamps.length + " tänd" + (on > 1 ? "a" : "") : "släckt") : "";
      if (music) sub = "♪ " + (music.title || "spelar") + (sub ? " · " + sub : "");
      out.push(`<div class="h3-l" style="left:${p.x.toFixed(0)}px;top:${p.y.toFixed(0)}px">${esc(name)}${sub ? `<small class="${on || music ? "on" : ""}">${esc(sub.length > 36 ? sub.slice(0, 35) + "…" : sub)}</small>` : ""}</div>`);
    }
    for (const it of this.items()){
      const ex = it.metadata.extra; if (!ex || !ex.ref || (ex.dev !== "speaker" && ex.dev !== "blaupunkt")) continue;
      if (!this.speakerNow(ex.ref).playing) continue;
      const p = t.projectVector(new THREE.Vector3(it.position.x, it.position.y + it.getHeight() / 2 + 15, it.position.z), true);
      out.push(`<div class="h3-n" style="left:${p.x.toFixed(0)}px;top:${p.y.toFixed(0)}px">♪</div>`);
    }
    const html = out.join(""); if (html !== this._lh){ this._lh = html; this.lab.innerHTML = html; }
  }
  // var enheten "syns": lampskärmen/ljuset för lampor, mitten av modellen för övriga
  devPos(i){
    const ex = i.metadata.extra || {};
    if (ex.dev === "lamp"){ const L = this.lights.get(i); if (L) return L.light.position.clone(); }
    return i.position.clone();
  }
  // ---- tryck ----
  _wire(){
    const el = this.gl; let down = null;
    // lyssnar i "capture"-läget: 3D-vyns egna kontroller fångar annars upp släppet
    el.addEventListener("pointerdown", e => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; clearTimeout(this._lpt);
      this._lpt = setTimeout(() => { if (down){ const d0 = down; down = null; this._tap(d0.x, d0.y, true); } }, 550); }, true);
    window.addEventListener("pointermove", e => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10){ down = null; clearTimeout(this._lpt); } }, true);
    window.addEventListener("pointerup", e => { clearTimeout(this._lpt); if (down) this._tap(e.clientX, e.clientY, false); down = null; }, true);
    window.addEventListener("pointercancel", () => { clearTimeout(this._lpt); down = null; }, true);
  }
  _tap(cx, cy, long){
    const rc = this.gl.getBoundingClientRect(), t = this.bp.three;
    const ndc = new THREE.Vector2((cx - rc.left) / rc.width * 2 - 1, -(cy - rc.top) / rc.height * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, t.camera);
    // enheterna först (med lite marginal: små lampor ska gå att träffa)
    const its = this.items();
    let it = null, bd = 1e9;
    for (const i of its){ const ex = i.metadata.extra; if (!ex || !ex.dev) continue;
      const p = t.projectVector(this.devPos(i), true), dd = Math.hypot(p.x - (cx - rc.left), p.y - (cy - rc.top));
      if (dd < (this.opt.big ? 40 : 26) && dd < bd){ bd = dd; it = i; } }
    if (!it){ const hit = ray.intersectObjects(its, false)[0]; it = hit && hit.object; }
    const ex = it && it.metadata.extra;
    if (ex && ex.dev === "lamp"){
      if (!ex.ref || !this.lamp(ex.ref)){ this.toast("Lampan är inte kopplad"); return; }
      if (long) this.lampSheet(ex.ref); else this.setLamp(ex.ref, { on: !this.lampState(ex.ref).on });
      return;
    }
    if (ex && ex.dev === "speaker" && ex.ref) return this.musicSheet(ex.ref, it);
    if (ex && ex.dev === "blaupunkt") return this.bpSheet(it);
    // golvet: vilket rum
    const pt = new THREE.Vector3();
    let x, z;
    if (it){ x = it.position.x; z = it.position.z; }
    else if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt)){ x = pt.x; z = pt.z; }
    const r = x != null && this.roomOfPoint(x, z);
    if (r) this.roomSheet(r);
  }
  toast(t){ if (this.opt.toast) this.opt.toast(t); }
  send(c){ if (this.opt.send) this.opt.send(c); }
  setLamps(map){
    for (const [id, s] of Object.entries(map)){ const o = this.ov[id]; this.ov[id] = { s: Object.assign({}, o && Date.now() < o.until ? o.s : {}, s), until: Date.now() + 9000 }; }
    this.send("lamps-set:" + JSON.stringify(map));
    this.refresh(true);
  }
  setLamp(id, s){ this.setLamps({ [id]: s }); }
  // ---- bladen ----
  close(){ this.sheet.classList.remove("on"); this.cur = null; }
  _open(html, cur){ if (!this.sheet.classList.contains("on")) this._openAt = Date.now(); this.cur = cur; this.sheet.firstChild.innerHTML = html; this.sheet.classList.add("on"); this._bind(); }
  refreshSheet(){ if (this.cur && this.sheet.classList.contains("on") && !this._sliding) this.cur(); }
  _bind(){
    const box = this.sheet.firstChild;
    box.querySelectorAll("[data-a]").forEach(b => b.addEventListener(this.ev, e => { e.stopPropagation(); e.preventDefault();
      if (Date.now() - (this._openAt || 0) < 450) return; this._act(b.dataset.a); }));
    box.querySelectorAll("input[data-r]").forEach(r => {
      r.oninput = () => { this._sliding = true; clearTimeout(r._t); r._t = setTimeout(() => this._range(r.dataset.r, +r.value), 140); };
      r.onchange = () => { this._range(r.dataset.r, +r.value); setTimeout(() => { this._sliding = false; }, 600); };
    });
  }
  _act(a){
    const i = a.indexOf("|"), op = i < 0 ? a : a.slice(0, i), arg = i < 0 ? "" : a.slice(i + 1);
    if (op === "x") return this.close();
    if (op === "lt"){ this.setLamp(arg, { on: !this.lampState(arg).on }); this.refreshSheet(); return; }
    if (op === "lo") return this.lampSheet(arg);
    if (op === "all"){ const [on, ...ids] = arg.split(","); const m = {}; ids.forEach(x => m[x] = { on: on === "1" }); this.setLamps(m); this.refreshSheet(); return; }
    if (op === "lc"){ const [id, c] = arg.split(","); this.setLamp(id, c[0] === "#" ? { on: true, kind: "color", color: c } : { on: true, kind: "white", temp: +c }); this.refreshSheet(); return; }
    if (op === "so"){ const k = arg.lastIndexOf(","), room = arg.slice(0, k), act = arg.slice(k + 1); this.send("sonos:" + JSON.stringify({ room, action: act, value: null })); return; }
    if (op === "scr"){ this.send("screen-toggle"); this.toast("Blaupunkt-skärmen"); return; }
    if (op === "mu"){ this.musicSheet(arg); }
  }
  _range(key, v){
    const i = key.indexOf("|"), op = key.slice(0, i), id = key.slice(i + 1);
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
    const inR = this.itemsIn(r), ids = [...new Set(inR.filter(i => i.metadata.extra && i.metadata.extra.dev === "lamp" && i.metadata.extra.ref && this.lamp(i.metadata.extra.ref)).map(i => String(i.metadata.extra.ref)))];
    const refs = [...new Set(inR.filter(i => i.metadata.extra && i.metadata.extra.ref && (i.metadata.extra.dev === "speaker" || i.metadata.extra.dev === "blaupunkt")).map(i => i.metadata.extra.ref))];
    const on = ids.filter(i => this.lampState(i).on).length;
    let html = this._hdr(this.roomName(r) || "Rum", ids.length ? `${on} av ${ids.length} lampor tända` : "Inga lampor utplacerade här");
    if (ids.length) html += `<div class="hp-row"><button class="hp-b" data-a="all|1,${ids.join(",")}">Tänd allt</button><button class="hp-b" data-a="all|0,${ids.join(",")}">Släck allt</button></div>` + ids.map(i => this._lampRow(i)).join("");
    refs.forEach(ref => { const nw = this.speakerNow(ref);
      html += `<div class="hp-l" data-a="mu|${esc(ref)}"><span class="hp-dot" style="background:${nw.playing ? "#f0a63a" : "#33363c"}"></span><b>${esc(ref)}</b><span style="color:#a3a6ad">${esc(nw.playing ? (nw.title || "spelar") : "tyst")}</span></div>`; });
    if (inR.some(i => i.metadata.extra && i.metadata.extra.dev === "blaupunkt")) html += `<div class="hp-row"><button class="hp-b" data-a="scr">Blaupunkt-skärmen på/av</button></div>`;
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
  musicSheet(ref){
    const nw = this.speakerNow(ref);
    let html = this._hdr(ref, "Sonos");
    html += `<div class="hp-np">${nw.art ? `<img src="${esc(nw.art)}" alt="">` : "<i></i>"}<div><b>${esc(nw.title || (nw.playing ? "Spelar" : "Inget spelas"))}</b><span>${esc(nw.artist || "")}</span></div></div>
      <div class="hp-row"><button class="hp-b" data-a="so|${esc(ref)},prev">⏮</button><button class="hp-b on" data-a="so|${esc(ref)},toggle">${nw.playing ? "Pausa" : "Spela"}</button><button class="hp-b" data-a="so|${esc(ref)},next">⏭</button></div>
      <div class="hp-sub" style="margin:12px 0 0">Volym</div><input class="hp-rng" type="range" min="0" max="100" value="${nw.vol ?? 20}" data-r="vol|${esc(ref)}">`;
    this._open(html, () => this.musicSheet(ref));
  }
  bpSheet(it){
    const v = this.data().vals, ref = it.metadata.extra.ref, nw = ref ? this.speakerNow(ref) : {};
    let html = this._hdr("Blaupunkt", `Skärmen ${v.screen === "on" ? "på" : v.screen === "off" ? "av" : "–"} · jalusin ${v.jalusi === "open" ? "öppen" : v.jalusi === "closed" ? "stängd" : "okänd"}`);
    html += `<div class="hp-row"><button class="hp-b${v.screen === "on" ? " on" : ""}" data-a="scr">Skärmen ${v.screen === "on" ? "på · tryck för att släcka" : "av · tryck för att tända"}</button></div>`;
    if (ref) html += `<div class="hp-np">${nw.art ? `<img src="${esc(nw.art)}" alt="">` : "<i></i>"}<div><b>${esc(nw.title || (nw.playing ? "Spelar" : "Inget spelas"))}</b><span>${esc([nw.artist, ref].filter(Boolean).join(" · "))}</span></div></div>
        <div class="hp-row"><button class="hp-b" data-a="so|${esc(ref)},prev">⏮</button><button class="hp-b on" data-a="so|${esc(ref)},toggle">${nw.playing ? "Pausa" : "Spela"}</button><button class="hp-b" data-a="so|${esc(ref)},next">⏭</button></div>
        <input class="hp-rng" type="range" min="0" max="100" value="${nw.vol ?? 20}" data-r="vol|${esc(ref)}">`;
    this._open(html, () => this.bpSheet(it));
  }
}
Hem3D.CATALOG = CATALOG; Hem3D.LAMPS = LAMPS; Hem3D.SPEAKERS = SPEAKERS; Hem3D.SPECIAL = SPECIAL; Hem3D.FLOORS = FLOORS; Hem3D.WALLS = WALLS;
Hem3D.scaleOf = scaleOf; Hem3D.setupConfig = setupConfig; Hem3D.EMPTY = EMPTY; Hem3D.webgl2 = webgl2; Hem3D.pip = pip; Hem3D.A = A;
window.Hem3D = Hem3D;
})();
