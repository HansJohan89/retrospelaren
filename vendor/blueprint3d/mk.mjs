import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import fs from 'fs';
globalThis.FileReader = class { readAsArrayBuffer(b){ b.arrayBuffer().then(r => { this.result = r; this.onload && this.onload({ target: this }); this.onloadend && this.onloadend({ target: this }); }); } readAsDataURL(b){ b.arrayBuffer().then(r => { this.result = 'data:application/octet-stream;base64,' + Buffer.from(r).toString('base64'); this.onloadend && this.onloadend({ target: this }); }); } };
const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: .7, metalness: 0 }, o || {}));
const box = (g, w, h, d, x, y, z, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
async function save(name, g){ const ex = new GLTFExporter(); const r = await ex.parseAsync(g, { binary: true }); fs.writeFileSync(name, Buffer.from(r)); console.log(name, fs.statSync(name).size); }
// Blaupunkt Valencia: teakskåp på koniska ben, jalusi framför skärmen till vänster, högtalartyg till höger (meter)
{
  const g = new THREE.Group(), teak = M(0x8a5530), dark = M(0x5a3518), leg = M(0x3b2414), cloth = M(0xcdb68c, { roughness: 1 }), brass = M(0xc9a65a, { metalness: .6, roughness: .35 });
  const W = 1.25, D = .45, H = .58, L = .28;
  for (const [x, z] of [[-W/2 + .1, -D/2 + .08], [W/2 - .1, -D/2 + .08], [-W/2 + .1, D/2 - .08], [W/2 - .1, D/2 - .08]]){
    const l = new THREE.Mesh(new THREE.CylinderGeometry(.018, .01, L, 10), leg); l.position.set(x, L/2, z); l.rotation.z = x < 0 ? .08 : -.08; g.add(l); }
  box(g, W, H, D, 0, L + H/2, 0, teak);
  box(g, W + .02, .025, D + .02, 0, L + H + .0125, 0, dark);
  // jalusin (stängd): lameller
  const jw = W * .58, jx = -W/2 + .05 + jw/2;
  for (let i = 0; i < 26; i++) box(g, jw / 26 * .82, H * .78, .012, jx - jw/2 + jw/26 * (i + .5), L + H/2, D/2 + .004, dark);
  // högtalartyg och ram
  box(g, W * .3, H * .78, .01, W/2 - .05 - W * .15, L + H/2, D/2 + .003, cloth);
  box(g, .1, .012, .012, W/2 - .05 - W * .15, L + H * .12, D/2 + .012, brass);
  g.name = "blaupunkt"; await save('blaupunkt.glb', g);
}
// ljuslist: smal list
{ const g = new THREE.Group(); box(g, 1.5, .012, .02, 0, .006, 0, M(0xf2f2f2, { emissive: 0x000000 })); await save('ljuslist.glb', g); }
// Nest Hub: ljus fot, skärm lutad bakåt
{ const g = new THREE.Group(), w = M(0xe8e4dc, { roughness: .95 }), s = M(0x101216, { roughness: .3 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(.045, .05, .07, 24), w); base.scale.set(1.6, 1, 1); base.position.set(0, .035, 0); g.add(base);
  const p = box(g, .178, .118, .012, 0, .1, -.01, w); p.rotation.x = -.25; const sc = box(g, .16, .1, .002, 0, .1, -.003, s); sc.rotation.x = -.25;
  await save('nesthub.glb', g); }
// Sonos Arc: lång rundad soundbar
{ const g = new THREE.Group(), m = M(0x1c1d20, { roughness: .6 });
  const c = new THREE.Mesh(new THREE.CapsuleGeometry(.04, 1.06, 6, 16), m); c.rotation.z = Math.PI / 2; c.scale.set(1, 1, 1.4); c.position.y = .045; g.add(c);
  await save('soundbar.glb', g); }
// Symfonisk-högtalare (bokhylla): låda med tyg
{ const g = new THREE.Group(); box(g, .31, .15, .1, 0, .075, 0, M(0x26272b)); box(g, .29, .13, .005, 0, .075, .051, M(0x3a3b40, { roughness: 1 })); await save('symfonisk.glb', g); }
