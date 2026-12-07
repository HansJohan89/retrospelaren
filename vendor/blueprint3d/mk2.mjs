import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import fs from 'fs';
globalThis.FileReader = class { readAsArrayBuffer(b){ b.arrayBuffer().then(r => { this.result = r; this.onload && this.onload({ target: this }); this.onloadend && this.onloadend({ target: this }); }); } };
const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: .7, metalness: 0 }, o || {}));
const box = (g, w, h, d, x, y, z, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
async function save(name, g){ const r = await new GLTFExporter().parseAsync(g, { binary: true }); fs.writeFileSync(name, Buffer.from(r)); console.log(name, fs.statSync(name).size); }
function win(W, H){ const g = new THREE.Group(), f = M(0xf4f4f2), gl = M(0x9fc6de, { transparent: true, opacity: .45, roughness: .1 }), T = .06, D = .14;
  box(g, W, T, D, 0, H/2 - T/2, 0, f); box(g, W, T, D, 0, -H/2 + T/2, 0, f); box(g, T, H, D, -W/2 + T/2, 0, 0, f); box(g, T, H, D, W/2 - T/2, 0, 0, f);
  box(g, .04, H - 2*T, .05, 0, 0, 0, f); box(g, W - 2*T, H - 2*T, .01, 0, 0, 0, gl); box(g, W + .08, .03, D + .08, 0, -H/2 - .015, .03, f); return g; }
await save('fonster.glb', win(1.2, 1.2));
await save('fonster-brett.glb', win(2.0, 1.4));
// taklampa: sladd och skärm som hänger från taket (en osynlig punkt vid golvet håller modellen på rätt höjd)
async function pendant(name, shade){
  const g = new THREE.Group(), cord = M(0x222222), sh = M(0xf3efe6, { side: THREE.DoubleSide });
  const anchor = new THREE.Mesh(new THREE.BoxGeometry(.001, .001, .001), M(0x000000)); anchor.position.set(0, .0005, 0); g.add(anchor);
  const c = new THREE.Mesh(new THREE.CylinderGeometry(.004, .004, .5, 6), cord); c.position.y = 2.25; g.add(c);
  const s = shade === 'kupa' ? new THREE.Mesh(new THREE.SphereGeometry(.2, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), sh) : new THREE.Mesh(new THREE.ConeGeometry(.22, .22, 24, 1, true), sh);
  s.position.y = shade === 'kupa' ? 1.82 : 1.98; g.add(s);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(.05, 12, 8), M(0xfff4d6, { emissive: 0x332a10 })); bulb.position.y = 1.9; g.add(bulb);
  await save(name, g); }
await pendant('taklampa.glb', 'kon'); await pendant('taklampa-kupa.glb', 'kupa');
// spotlist i taket: tre spotar
{ const g = new THREE.Group(), m = M(0x2a2a2a), a = new THREE.Mesh(new THREE.BoxGeometry(.001, .001, .001), m); a.position.y = .0005; g.add(a);
  box(g, .9, .03, .04, 0, 2.38, 0, m); for (const x of [-.32, 0, .32]){ const s = new THREE.Mesh(new THREE.CylinderGeometry(.035, .045, .1, 12), M(0xdedede)); s.position.set(x, 2.3, 0); g.add(s); }
  await save('spotlist.glb', g); }
