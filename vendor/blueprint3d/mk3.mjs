// Hemmet: egna modeller (lampor med ljuspunkter, möbler). Meter, origo mitt på golvet.
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import fs from 'fs';
globalThis.FileReader = class { readAsArrayBuffer(b){ b.arrayBuffer().then(r => { this.result = r; this.onload && this.onload({ target: this }); this.onloadend && this.onloadend({ target: this }); }); } };
const OUT = process.argv[2] || '.';
const mat = (name, c, o) => { const m = new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: .7, metalness: 0 }, o || {})); m.name = name; return m; };
const MET = () => mat('Metall', 0x2b2c30, { metalness: .5, roughness: .4 }), BRASS = () => mat('Mässing', 0xc7a25a, { metalness: .6, roughness: .35 });
const add = (g, geo, m, x, y, z, rx, ry, rz) => { const o = new THREE.Mesh(geo, m); o.position.set(x || 0, y || 0, z || 0); if (rx) o.rotation.x = rx; if (ry) o.rotation.y = ry; if (rz) o.rotation.z = rz; g.add(o); return o; };
const box = (g, w, h, d, x, y, z, m) => add(g, new THREE.BoxGeometry(w, h, d), m, x, y, z);
const cyl = (g, r1, r2, h, x, y, z, m, seg, open) => add(g, new THREE.CylinderGeometry(r1, r2, h, seg || 24, 1, !!open), m, x, y, z);
const sph = (g, r, x, y, z, m, half) => add(g, new THREE.SphereGeometry(r, 24, 14, 0, Math.PI * 2, 0, half ? Math.PI / 2 : Math.PI), m, x, y, z);
const anchor = g => { const a = box(g, .001, .001, .001, 0, .0005, 0, mat('Metall', 0x000000)); return a; };
const manifest = {};
async function save(name, g, pts){
  g.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(g), c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3());
  manifest[name] = { size: [s.x, s.y, s.z].map(v => Math.round(v * 100)), pts: (pts || []).map(p => [(p[0] - c.x) * 100, (p[1] - c.y) * 100, (p[2] - c.z) * 100].map(v => Math.round(v))) };
  const r = await new GLTFExporter().parseAsync(g, { binary: true }); fs.writeFileSync(OUT + '/' + name + '.glb', Buffer.from(r));
}
const opal = (n) => mat(n || 'Ljus', 0xf6f3ea, { roughness: .3 });
const fabric = (n, c) => mat(n || 'Ljus', c || 0xefe6d2, { roughness: .95, side: THREE.DoubleSide });
// ---------------- taklampor (hänger från taket, 250 cm) ----------------
async function pendant(name, build, y){ const g = new THREE.Group(); anchor(g); cyl(g, .05, .05, .02, 0, 2.49, 0, MET()); const sh = build(g); const top = sh; cyl(g, .004, .004, 2.48 - top, 0, (2.48 + top) / 2, 0, mat('Sladd', 0x1a1a1a), 6); await save(name, g, [[0, y, 0]]); }
await pendant('p-kon', g => { add(g, new THREE.ConeGeometry(.22, .22, 28, 1, true), fabric('Ljus', 0xf3efe6), 0, 1.98, 0); return 2.09; }, 1.92);
await pendant('p-glob', g => { sph(g, .18, 0, 1.95, 0, opal()); return 2.13; }, 1.95);
await pendant('p-trumma', g => { cyl(g, .26, .26, .24, 0, 1.98, 0, fabric('Ljus', 0xe9dfc8), 32, true); return 2.1; }, 1.95);
await pendant('p-industri', g => { sph(g, .22, 0, 1.92, 0, mat('Skärm', 0x23262b, { metalness: .4, roughness: .45, side: THREE.DoubleSide }), true); sph(g, .05, 0, 1.9, 0, opal()); return 2.14; }, 1.88);
await pendant('p-glodlampa', g => { sph(g, .06, 0, 2.0, 0, mat('Ljus', 0xfff1c9, { roughness: .2 })); cyl(g, .025, .025, .05, 0, 2.07, 0, BRASS()); return 2.1; }, 2.0);
await pendant('p-kupa', g => { sph(g, .2, 0, 1.82, 0, fabric('Ljus', 0xf3efe6), true); return 2.02; }, 1.8);
{ // kluster: tre glober
  const g = new THREE.Group(); anchor(g); cyl(g, .12, .12, .02, 0, 2.49, 0, MET());
  for (const [x, y, z] of [[-.12, 1.85, 0], [.1, 2.0, .06], [0, 1.72, -.1]]){ sph(g, .1, x, y, z, opal()); cyl(g, .003, .003, 2.48 - y - .1, x, (2.48 + y + .1) / 2, z, mat('Sladd', 0x1a1a1a), 6); }
  await save('p-kluster', g, [[0, 1.86, 0]]); }
{ // plafond i taket
  const g = new THREE.Group(); anchor(g); cyl(g, .2, .2, .07, 0, 2.46, 0, opal(), 32); await save('p-plafond', g, [[0, 2.4, 0]]); }
{ // inbyggd takspot
  const g = new THREE.Group(); anchor(g); cyl(g, .055, .055, .02, 0, 2.49, 0, mat('Metall', 0xe5e5e5)); cyl(g, .035, .035, .005, 0, 2.478, 0, opal()); await save('p-takspot', g, [[0, 2.42, 0]]); }
{ // kristallkrona
  const g = new THREE.Group(); anchor(g); const b = BRASS(); cyl(g, .004, .004, .5, 0, 2.24, 0, b, 6); cyl(g, .05, .03, .12, 0, 1.94, 0, b);
  add(g, new THREE.TorusGeometry(.3, .012, 8, 40), b, 0, 1.9, 0, Math.PI / 2);
  for (let i = 0; i < 6; i++){ const a = i / 6 * Math.PI * 2, x = Math.cos(a) * .3, z = Math.sin(a) * .3; cyl(g, .012, .012, .08, x, 1.95, z, mat('Glas', 0xffffff, { roughness: .2 })); sph(g, .028, x, 2.01, z, opal()); }
  await save('p-krona', g, [[0, 1.98, 0]]); }
// spotlistor med 1–4 spottar: varje spot har eget material (Ljus1, Ljus2 ...) och egen ljuspunkt
async function spots(name, n, len){
  const g = new THREE.Group(); anchor(g); box(g, len, .03, .04, 0, 2.47, 0, MET()); const pts = [];
  // bara skenan: spottarna ritas i webbläsaren så att var och en kan riktas (hem3d.js, extra.aim); ljuspunkten = fästet
  for (let i = 0; i < n; i++){ const x = n === 1 ? 0 : -len / 2 + .1 + i * (len - .2) / (n - 1);
    cyl(g, .014, .014, .03, x, 2.44, 0, MET()); pts.push([x, 2.425, 0]); }
  await save(name, g, pts); }
await spots('spotskena-1', 1, .2); await spots('spotskena-2', 2, .6); await spots('spotskena-3', 3, .9); await spots('spotskena-4', 4, 1.3);
// ---------------- golvlampor ----------------
{ const g = new THREE.Group(), m = MET(); cyl(g, .16, .16, .03, 0, .015, 0, mat('Fot', 0xdcdcdc, { roughness: .3 })); // båglampa
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, .03, 0), new THREE.Vector3(0, 2.3, 0), new THREE.Vector3(.95, 1.9, 0));
  add(g, new THREE.TubeGeometry(curve, 32, .012, 8), m); sph(g, .17, .95, 1.72, 0, mat('Ljus', 0xd9d9d9, { metalness: .5, roughness: .3, side: THREE.DoubleSide }), true);
  await save('g-bage', g, [[.95, 1.65, 0]]); }
{ const g = new THREE.Group(), w = mat('Trä', 0x9b6f45); for (let i = 0; i < 3; i++){ const a = i / 3 * Math.PI * 2; const l = cyl(g, .012, .015, 1.45, Math.cos(a) * .17, .7, Math.sin(a) * .17, w, 8); l.rotation.z = Math.cos(a) * .22; l.rotation.x = -Math.sin(a) * .22; }
  cyl(g, .24, .24, .3, 0, 1.52, 0, fabric('Ljus', 0xefe6d2), 32, true); await save('g-tripod', g, [[0, 1.5, 0]]); }
{ const g = new THREE.Group(); cyl(g, .13, .13, .03, 0, .015, 0, MET()); cyl(g, .01, .01, 1.35, 0, .69, 0, MET(), 8); sph(g, .17, 0, 1.52, 0, opal()); await save('g-glob', g, [[0, 1.52, 0]]); }
{ const g = new THREE.Group(); cyl(g, .14, .14, .03, 0, .015, 0, MET()); cyl(g, .013, .013, 1.65, 0, .84, 0, MET(), 8); sph(g, .2, 0, 1.92, 0, mat('Ljus', 0xe6e6e6, { side: THREE.DoubleSide }), true).rotation.x = Math.PI; await save('g-uplight', g, [[0, 1.85, 0]]); }
{ const g = new THREE.Group(); cyl(g, .12, .12, .03, 0, .015, 0, BRASS()); cyl(g, .01, .01, 1.2, 0, .62, 0, BRASS(), 8); cyl(g, .2, .26, .3, 0, 1.3, 0, fabric('Ljus', 0xefe6d2), 32, true); await save('g-klassisk', g, [[0, 1.28, 0]]); }
// ---------------- bordslampor (kan lyftas upp på en möbel) ----------------
{ const g = new THREE.Group(), w = opal(); cyl(g, .06, .08, .25, 0, .125, 0, w); sph(g, .17, 0, .25, 0, w, true); await save('b-svamp', g, [[0, .3, 0]]); }
{ const g = new THREE.Group(); cyl(g, .07, .07, .04, 0, .02, 0, BRASS()); sph(g, .12, 0, .16, 0, opal()); await save('b-glob', g, [[0, .16, 0]]); }
{ const g = new THREE.Group(); cyl(g, .07, .09, .28, 0, .14, 0, mat('Fot', 0x6f8f8a, { roughness: .4 })); cyl(g, .13, .17, .2, 0, .38, 0, fabric('Ljus', 0xefe6d2), 32, true); await save('b-klassisk', g, [[0, .36, 0]]); }
{ const g = new THREE.Group(), m = MET(); cyl(g, .07, .07, .02, 0, .01, 0, m); const a = cyl(g, .008, .008, .35, .05, .18, 0, m, 6); a.rotation.z = -.3; const b2 = cyl(g, .008, .008, .3, .17, .4, 0, m, 6); b2.rotation.z = 1.1;
  const h = add(g, new THREE.ConeGeometry(.07, .12, 20, 1, true), mat('Ljus', 0x2b2c30, { side: THREE.DoubleSide }), .3, .42, 0); h.rotation.z = 2.4; await save('b-arbetslampa', g, [[.3, .38, 0]]); }
// ---------------- vägglampor (hängs på väggen, ljuset framför) ----------------
{ const g = new THREE.Group(); box(g, .1, .1, .02, 0, 0, -.06, MET()); cyl(g, .01, .01, .08, 0, 0, -.02, MET(), 6).rotation.x = Math.PI / 2; sph(g, .09, 0, 0, .05, opal()); await save('v-glob', g, [[0, 0, .08]]); }
{ const g = new THREE.Group(); box(g, .08, .2, .02, 0, 0, -.05, MET()); cyl(g, .045, .045, .22, 0, 0, .01, mat('Ljus', 0x2b2c30, { metalness: .4 })); await save('v-upner', g, [[0, 0, .1]]); }
{ const g = new THREE.Group(), m = BRASS(); box(g, .06, .12, .02, 0, 0, -.25, m); cyl(g, .008, .008, .4, 0, .05, -.05, m, 6).rotation.x = Math.PI / 2 - .2; add(g, new THREE.ConeGeometry(.09, .14, 20, 1, true), mat('Ljus', 0x1f4e45, { side: THREE.DoubleSide }), 0, .06, .17); await save('v-arm', g, [[0, 0, .2]]); }
{ const g = new THREE.Group(), m = BRASS(); box(g, .05, .05, .02, 0, 0, -.06, m); cyl(g, .006, .006, .1, 0, .03, -.02, m, 6).rotation.x = Math.PI / 2 - .5; cyl(g, .02, .02, .4, 0, .06, .03, mat('Ljus', 0xc7a25a, { metalness: .6 })).rotation.z = Math.PI / 2; await save('v-tavla', g, [[0, -.1, .1]]); }
// ---------------- möbler (tyget/träet kan färgas om i redigeraren) ----------------
const TYG = c => mat('Tyg', c || 0x6d7480, { roughness: .95 }), TRA = c => mat('Trä', c || 0xb98a5e), VIT = () => mat('Lack', 0xf1efea, { roughness: .45 });
{ const g = new THREE.Group(), t = TYG(), w = TRA(0x3a2a1e); // modern 3-sits soffa
  box(g, 2.2, .2, .9, 0, .2, 0, t); box(g, 2.2, .45, .2, 0, .5, -.35, t); box(g, .18, .32, .9, -1.01, .42, 0, t); box(g, .18, .32, .9, 1.01, .42, 0, t);
  for (const x of [-.6, 0, .6]) box(g, .6, .12, .62, x, .36, .1, mat('Tyg', 0x7a8290, { roughness: .95 }));
  for (const [x, z] of [[-1, -.35], [1, -.35], [-1, .35], [1, .35]]) cyl(g, .02, .015, .1, x, .05, z, w, 8); await save('m-soffa3', g); }
{ const g = new THREE.Group(), t = TYG(); box(g, 2.6, .2, .9, 0, .2, 0, t); box(g, 2.6, .45, .2, 0, .5, -.35, t); box(g, .85, .2, .75, .875, .2, .82, t); box(g, .18, .32, .9, -1.21, .42, 0, t);
  box(g, 2.4, .12, .62, -.1, .36, .1, mat('Tyg', 0x7a8290, { roughness: .95 })); box(g, .8, .12, .8, .875, .36, .78, mat('Tyg', 0x7a8290, { roughness: .95 })); await save('m-divansoffa', g); }
{ const g = new THREE.Group(), t = TYG(0x8a5a3c), w = TRA(0x3a2a1e); box(g, .8, .14, .8, 0, .32, 0, t); box(g, .8, .55, .14, 0, .62, -.33, t); box(g, .12, .3, .8, -.34, .5, 0, t); box(g, .12, .3, .8, .34, .5, 0, t);
  for (const [x, z] of [[-.34, -.34], [.34, -.34], [-.34, .34], [.34, .34]]) cyl(g, .02, .015, .25, x, .125, z, w, 8); await save('m-fatolj', g); }
{ const g = new THREE.Group(); cyl(g, .3, .3, .42, 0, .21, 0, TYG(0xa8885c), 28); await save('m-puff', g); }
{ const g = new THREE.Group(), w = TRA(0x6b4a2e); box(g, 1.8, .7, .45, 0, .45, 0, w); box(g, 1.82, .03, .47, 0, .815, 0, TRA(0x5a3d25)); for (const x of [-.85, .85]) for (const z of [-.18, .18]) cyl(g, .02, .015, .1, x, .05, z, w, 8);
  for (const x of [-.45, .45]) box(g, .86, .6, .01, x, .45, .226, mat('Trä', 0x7a5636)); await save('m-skank', g); }
{ const g = new THREE.Group(), w = TRA(0x6b4a2e), gl = mat('Glas', 0xcfe3ea, { transparent: true, opacity: .35, roughness: .1 }); // vitrinskåp
  box(g, .9, .1, .42, 0, .05, 0, w); box(g, .9, .04, .42, 0, 1.78, 0, w); box(g, .04, 1.7, .42, -.43, .9, 0, w); box(g, .04, 1.7, .42, .43, .9, 0, w); box(g, .9, 1.7, .02, 0, .9, -.2, w);
  for (const y of [.55, 1.0, 1.4]) box(g, .82, .02, .38, 0, y, 0, gl); box(g, .82, 1.66, .01, 0, .9, .205, gl); await save('m-vitrin', g); }
{ const g = new THREE.Group(), w = VIT(); box(g, .8, .8, .45, 0, .45, 0, w); for (const y of [.25, .5, .75]) box(g, .74, .2, .01, 0, y, .226, mat('Lack', 0xe8e5de)); for (const x of [-.36, .36]) for (const z of [-.18, .18]) cyl(g, .015, .015, .05, x, .025, z, TRA(), 8); await save('m-byra', g); }
{ const g = new THREE.Group(), w = VIT(); box(g, 1.8, .9, .9, 0, .45, 0, w); box(g, 1.85, .04, .95, 0, .92, 0, mat('Bänkskiva', 0x3a3b3f, { roughness: .4 })); await save('m-kokso', g); }
{ const g = new THREE.Group(); box(g, 1.2, .7, .5, 0, .6, 0, mat('Kakel', 0xf3f1ec, { roughness: .3 })); box(g, 1.24, .1, .54, 0, .2, 0, mat('Kakel', 0xf3f1ec)); // öppen spis
  box(g, .6, .45, .3, 0, .48, .11, mat('Eld', 0x1b1b1d)); box(g, 1.3, .05, .58, 0, .97, 0, mat('Sten', 0xbfbab0)); await save('m-oppenspis', g); }
{ const g = new THREE.Group(), k = mat('Kakel', 0xf1ede2, { roughness: .35 }), b = BRASS(); // kakelugn
  box(g, .7, .25, .7, 0, .125, 0, k); cyl(g, .32, .32, 1.6, 0, 1.05, 0, k, 32); box(g, .7, .12, .7, 0, 1.91, 0, k); box(g, .22, .26, .02, 0, .7, .32, b); await save('m-kakelugn', g); }
{ const g = new THREE.Group(), m = mat('Lack', 0x141414, { roughness: .2 }); box(g, 1.5, 1.0, .6, 0, .5, 0, m); box(g, 1.5, .12, .2, 0, .78, .38, m); box(g, 1.3, .03, .14, 0, .74, .36, mat('Tangenter', 0xf6f6f6)); await save('m-piano', g); }
{ const g = new THREE.Group(), w = mat('Lack', 0xf3f3f3); box(g, .9, .55, .1, 0, .3, 0, w); for (let i = -4; i <= 4; i++) box(g, .06, .5, .12, i * .1, .3, 0, w); await save('m-element', g); }
{ const g = new THREE.Group(); cyl(g, .16, .13, .35, 0, .175, 0, mat('Kruka', 0x8f5a3c)); const lv = mat('Blad', 0x3f6f3a, { roughness: .8 }); // stor växt
  for (let i = 0; i < 9; i++){ const a = i * 2.4, r = .12 + (i % 3) * .08, y = .7 + (i % 4) * .25; sph(g, .17 - (i % 3) * .02, Math.cos(a) * r, y, Math.sin(a) * r, lv); } cyl(g, .015, .015, .9, 0, .75, 0, mat('Stam', 0x6b4a2e), 6); await save('m-fikus', g); }
{ const g = new THREE.Group(); cyl(g, .14, .12, .28, 0, .14, 0, mat('Kruka', 0xe9e5dc)); const lv = mat('Blad', 0x2f6b3a, { roughness: .8, side: THREE.DoubleSide });
  for (let i = 0; i < 8; i++){ const a = i / 8 * Math.PI * 2; const l = add(g, new THREE.CircleGeometry(.16, 14), lv, Math.cos(a) * .22, .55 + (i % 3) * .1, Math.sin(a) * .22); l.rotation.x = -1.1; l.rotation.z = a; } await save('m-monstera', g); }
// väggsaker (typ 2)
{ const g = new THREE.Group(); box(g, 1.45, .84, .04, 0, 0, 0, mat('Ram', 0x111111, { roughness: .3 })); box(g, 1.4, .79, .005, 0, 0, .021, mat('Skärm', 0x0d0f12, { roughness: .15 })); await save('m-tv-vagg', g); }
{ const g = new THREE.Group(); box(g, 1.45, .84, .04, 0, .62, 0, mat('Ram', 0x111111, { roughness: .3 })); box(g, 1.4, .79, .005, 0, .62, .021, mat('Skärm', 0x0d0f12, { roughness: .15 })); box(g, .4, .02, .25, 0, .01, 0, MET()); box(g, .06, .2, .04, 0, .11, -.01, MET()); await save('m-tv-fot', g); }
{ const g = new THREE.Group(); box(g, 2.3, .06, .08, 0, .66, 0, mat('Kassett', 0x1d1d1f)); box(g, 2.22, 1.3, .005, 0, 0, 0, mat('Duk', 0xf7f7f5, { roughness: 1 })); box(g, 2.22, .04, .006, 0, .66, .001, mat('Kant', 0x111111)); await save('m-duk', g); }
{ const g = new THREE.Group(); box(g, .33, .12, .27, 0, .06, 0, mat('Lack', 0xf0f0ee, { roughness: .4 })); cyl(g, .035, .035, .02, .08, .06, .14, mat('Lins', 0x111111)).rotation.x = Math.PI / 2; await save('m-projektor', g); }
async function tavla(name, cols){ const g = new THREE.Group(); box(g, .7, .9, .03, 0, 0, 0, mat('Ram', 0x1b1b1b)); const n = cols.length; cols.forEach((c, i) => box(g, .6, .8 / n, .005, 0, .4 - (i + .5) * .8 / n, .016, mat('Motiv' + (i + 1), c, { roughness: .9 }))); await save(name, g); }
await tavla('m-tavla1', [0xe0a458, 0xc8553d, 0x2d3047]); await tavla('m-tavla2', [0x9fb8ad, 0xced0ce, 0x475841]);
{ const g = new THREE.Group(); box(g, .6, 1.7, .03, 0, 0, 0, mat('Ram', 0x1b1b1b)); box(g, .55, 1.65, .005, 0, 0, .016, mat('Spegel', 0xcfdde3, { metalness: .9, roughness: .05 })); await save('m-spegel', g); }
{ const g = new THREE.Group(), t = mat('Tyg', 0xd8cdb8, { roughness: 1, side: THREE.DoubleSide }); box(g, 1.6, .03, .05, 0, 1.2, 0, MET()); for (let i = 0; i < 10; i++) cyl(g, .045, .045, 2.35, -.75 + i * .166, 0, .04, t, 10, true); await save('m-gardin', g); }
{ const g = new THREE.Group(), w = TRA(0x7a5636); box(g, .9, .025, .22, 0, 0, 0, w); for (let i = 0; i < 9; i++) box(g, .03 + (i % 3) * .005, .2 + (i % 4) * .03, .16, -.38 + i * .07, .11 + (i % 4) * .015, 0, mat('Bok' + (i % 3 + 1), [0x8b2e2e, 0x2e4a6b, 0xc9a65a][i % 3])); await save('m-vagghylla', g); }
// mattor med mönster (färgerna går att byta)
{ const g = new THREE.Group(); box(g, 2.0, .01, 1.4, 0, .005, 0, mat('Tyg', 0x8b3a3a, { roughness: 1 })); box(g, 1.8, .002, 1.2, 0, .011, 0, mat('Mönster', 0xd8c49a, { roughness: 1 })); box(g, 1.5, .002, .9, 0, .012, 0, mat('Tyg', 0x8b3a3a, { roughness: 1 })); await save('m-matta-orient', g); }
{ const g = new THREE.Group(); for (let i = 0; i < 8; i++) box(g, .25, .01, 1.6, -.875 + i * .25, .005, 0, mat(i % 2 ? 'Rand' : 'Tyg', i % 2 ? 0x2f3e4e : 0xe6dfd2, { roughness: 1 })); await save('m-matta-rand', g); }
{ const g = new THREE.Group(); cyl(g, 1.0, 1.0, .015, 0, .0075, 0, mat('Tyg', 0xc9b99a, { roughness: 1 }), 48); await save('m-matta-rund', g); }
// kubhyllor (Kallax-mått: fack 33,5 cm, ytterskivor 3,9 cm, djup 39 cm). Med spottar: en spot i taket på varje fack
async function kallax(name, cols, rows, spots){
  const g = new THREE.Group(), w = mat('Trä', 0xf1f0ec, { roughness: .55 }), C = .335, T = .015, F = .039, D = .39;
  const W = cols * C + (cols - 1) * T + 2 * F, H = rows * C + (rows - 1) * T + 2 * F;
  box(g, W, F, D, 0, F / 2, 0, w); box(g, W, F, D, 0, H - F / 2, 0, w); box(g, F, H, D, -W / 2 + F / 2, H / 2, 0, w); box(g, F, H, D, W / 2 - F / 2, H / 2, 0, w);
  for (let c = 1; c < cols; c++) box(g, T, H - 2 * F, D, -W / 2 + F + c * C + (c - .5) * T, H / 2, 0, w);
  for (let r = 1; r < rows; r++) box(g, W - 2 * F, T, D, 0, F + r * C + (r - .5) * T, 0, w);
  box(g, W - .01, H - .01, .004, 0, H / 2, -D / 2 + .002, mat('Baksida', 0xe9e7e2));
  const pts = [];
  if (spots) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++){
    const x = -W / 2 + F + c * (C + T) + C / 2, top = H - F - r * (C + T);
    cyl(g, .025, .025, .008, x, top - .004, .06, mat('Ljus' + (pts.length + 1), 0xdedede, { metalness: .3 }), 16); pts.push([x, top - .03, .06]);
  }
  await save(name, g, pts);
  manifest[name].grid = [cols, rows];
}
for (const [c, r] of [[1, 1], [2, 2], [1, 4], [4, 1], [2, 4], [4, 2], [2, 5], [5, 2], [4, 4], [5, 5]]){ await kallax(`kallax-${c}x${r}`, c, r, false); await kallax(`kallax-${c}x${r}-spot`, c, r, true); }
// 70-talets jordglobslampa: glob med mässingsmeridian på fot (globens yta ritas i webbläsaren, material "Jordglob")
{ const g = new THREE.Group(), b = BRASS(); cyl(g, .1, .12, .03, 0, .015, 0, b); cyl(g, .012, .012, .12, 0, .09, 0, b, 8);
  sph(g, .17, 0, .33, 0, mat('Jordglob', 0xe8c27a, { roughness: .4 }));
  const ring = add(g, new THREE.TorusGeometry(.19, .006, 6, 40, Math.PI * 1.2), b, 0, .33, 0); ring.rotation.z = -Math.PI * .1;
  await save('b-jordglob', g, [[0, .33, 0]]); }
// högtalarlampa (Symfonisk-typ): tygklädd högtalarfot med glaskupa ovanpå
{ const g = new THREE.Group(), t = mat('Tyg', 0x3b3c3f, { roughness: .95 }); cyl(g, .085, .085, .22, 0, .11, 0, t, 40); cyl(g, .086, .086, .012, 0, .006, 0, mat('Fot', 0x1c1c1e)); cyl(g, .07, .07, .01, 0, .225, 0, mat('Fot', 0x1c1c1e), 32);
  const k = sph(g, .15, 0, .23, 0, mat('Ljus', 0xf4f1ea, { roughness: .25, side: THREE.DoubleSide }), true); k.scale.y = .85;
  await save('b-symfonisk', g, [[0, .3, 0]]); }
// ljusskyltar: framsidan (material "Skylt") får text och lyser i vald färg
{ const g = new THREE.Group(), k = mat('Kant', 0x1d1e21); const c = new THREE.Mesh(new THREE.CylinderGeometry(.22, .22, .06, 48), [k, mat('Skylt', 0x2a2b2f), k]); c.rotation.x = Math.PI / 2; g.add(c); await save('skylt-rund', g, [[0, 0, .1]]); }
{ const g = new THREE.Group(), k = mat('Kant', 0x1d1e21); g.add(new THREE.Mesh(new THREE.BoxGeometry(.6, .3, .06), [k, k, k, k, mat('Skylt', 0x2a2b2f), k])); await save('skylt-rekt', g, [[0, 0, .1]]); }
{ const g = new THREE.Group(), k = mat('Kant', 0x1d1e21); box(g, .16, .03, .1, 0, .015, 0, k); const c = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, .05, 48), [k, mat('Skylt', 0x2a2b2f), k]); c.rotation.x = Math.PI / 2; c.position.y = .2; g.add(c); await save('skylt-fot', g, [[0, .2, .1]]); }
{ const g = new THREE.Group(), k = mat('Kant', 0x1d1e21); box(g, .4, .03, .12, 0, .015, 0, k); const c = new THREE.Mesh(new THREE.BoxGeometry(.4, .22, .05), [k, k, k, k, mat('Skylt', 0x2a2b2f), k]); c.position.y = .14; g.add(c); await save('skylt-fot-rekt', g, [[0, .14, .1]]); }
fs.writeFileSync(OUT + '/models.json', JSON.stringify(manifest));
console.log(Object.keys(manifest).length, 'modeller');
