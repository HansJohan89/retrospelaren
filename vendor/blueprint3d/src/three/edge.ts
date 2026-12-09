import * as THREE from 'three'
import { Utils } from '../core/utils'
import type { HalfEdge } from '../model/half_edge'
import type { Controls } from './controls'

export class Edge {
  private readonly scene: THREE.Scene
  private readonly edge: HalfEdge
  private readonly controls: Controls
  private readonly renderer: THREE.WebGLRenderer
  private readonly wall
  private readonly front: boolean
  private planes: THREE.Mesh[] = []
  private basePlanes: THREE.Mesh[] = [] // always visible
  private texture: THREE.Texture | null = null
  private currentTextureUrl: string = ''
  private readonly textureLoader = new THREE.TextureLoader()
  private readonly lightMap: THREE.Texture
  // Brightened colors for Three.js r181
  // Hemmet: färgerna kan sättas per vy via scene.userData.hemTheme (mörk stil i visningen)
  private get th(): any { return ((this.scene as any) && (this.scene as any).userData && (this.scene as any).userData.hemTheme) || {} }
  private get fillerColor(): number { return this.th.filler ?? 0xffffff }
  private get sideColor(): number { return this.th.side ?? 0xeeeeee }
  private get baseColor(): number { return this.th.base ?? 0xffffff }

  public visible = false

  // Store bound function references for proper callback removal
  private readonly boundRedraw: () => void
  private readonly boundUpdateVisibility: () => void

  constructor(scene: THREE.Scene, edge: HalfEdge, controls: Controls, renderer: THREE.WebGLRenderer) {
    this.scene = scene
    this.edge = edge
    this.controls = controls
    this.renderer = renderer
    this.wall = edge.wall
    this.front = edge.front
    // Hemmet: ingen extern bild (vit ljuskarta)
    this.lightMap = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    this.lightMap.needsUpdate = true
    this.lightMap.colorSpace = THREE.SRGBColorSpace

    // Bind functions once and store references
    this.boundRedraw = this.redraw.bind(this)
    this.boundUpdateVisibility = this.updateVisibility.bind(this)

    this.init()
  }

  public remove(): void {
    this.edge.redrawCallbacks.remove(this.boundRedraw)
    this.controls.cameraMovedCallbacks.remove(this.boundUpdateVisibility)
    this.removeFromScene()
  }

  private init(): void {
    this.edge.redrawCallbacks.add(this.boundRedraw)
    this.controls.cameraMovedCallbacks.add(this.boundUpdateVisibility)
    this.updateTexture()
    this.updatePlanes()
    this.addToScene()
  }

  private redraw(): void {
    this.removeFromScene()
    this.updateTexture()
    this.updatePlanes()
    this.addToScene()
  }

  private removeFromScene(): void {
    this.planes.forEach((plane) => {
      this.scene.remove(plane)
    })
    this.basePlanes.forEach((plane) => {
      this.scene.remove(plane)
    })
    this.planes = []
    this.basePlanes = []
  }

  private addToScene(): void {
    this.planes.forEach((plane) => {
      this.scene.add(plane)
    })
    this.basePlanes.forEach((plane) => {
      this.scene.add(plane)
    })
    this.updateVisibility()
  }

  private updateVisibility(): void {
    // finds the normal from the specified edge
    const start = this.edge.interiorStart()
    const end = this.edge.interiorEnd()
    const x = end.x - start.x
    const y = end.y - start.y
    // rotate 90 degrees CCW
    const normal = new THREE.Vector3(-y, 0, x)
    normal.normalize()

    // setup camera
    const position = this.controls.object.position.clone()
    const focus = new THREE.Vector3((start.x + end.x) / 2.0, 0, (start.y + end.y) / 2.0)
    const direction = position.sub(focus).normalize()

    // find dot
    const dot = normal.dot(direction)

    // update visible
    this.visible = dot >= 0 || !!(this.wall as any).hemKeep

    // show or hide plans
    this.planes.forEach((plane) => {
      plane.visible = this.visible
    })

    this.updateObjectVisibility()
  }

  private updateObjectVisibility(): void {
    this.wall.items.forEach((item: any) => {
      item.updateEdgeVisibility(this.visible, this.front)
    })
    this.wall.onItems.forEach((item: any) => {
      item.updateEdgeVisibility(this.visible, this.front)
    })
  }

  private updateTexture(callback?: () => void): void {
    // callback is fired when texture loads
    const cb =
      callback ||
      (() => {
        ;(this.scene as any).needsUpdate = true
      })
    const textureData = this.edge.getTexture()
    const stretch = textureData.stretch
    const url = textureData.url
    const scale = textureData.scale

    // Only reload texture if URL has changed
    if (url !== this.currentTextureUrl) {
      this.currentTextureUrl = url
      const loader = new THREE.TextureLoader()
      this.texture = loader.load(url, cb)
      this.texture.colorSpace = THREE.SRGBColorSpace
      // Apply anisotropic filtering for sharper textures at angles
      this.texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
      this.texture.minFilter = THREE.LinearMipmapLinearFilter
      this.texture.magFilter = THREE.LinearFilter
    }

    // Always update texture parameters (stretch, scale, etc.)
    if (this.texture) {
      if (!stretch) {
        const height = this.wall.height
        const width = this.edge.interiorDistance()
        this.texture.wrapT = THREE.RepeatWrapping
        this.texture.wrapS = THREE.RepeatWrapping
        this.texture.repeat.set(width / scale, height / scale)
        this.texture.needsUpdate = true
      }
    }
  }

  private updatePlanes(): void {
    // Switched to MeshLambertMaterial for proper lighting interaction
    let wallMaterial: THREE.Material
    if (this.th.pbr) {
      // Hemmet: puts med relief (normal map i cm-skala per vägg)
      let nm: THREE.Texture | null = null
      if (this.th.wallN) {
        nm = this.th.wallN.clone()
        nm!.wrapS = nm!.wrapT = THREE.RepeatWrapping
        nm!.repeat.set(this.edge.interiorDistance() / 90, this.wall.height / 90)
        nm!.needsUpdate = true
      }
      wallMaterial = new THREE.MeshStandardMaterial({ color: this.th.wall ?? 0xffffff, side: THREE.FrontSide, map: this.texture, normalMap: nm, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.93, metalness: 0, envMapIntensity: 0.5, emissive: 0x1a1917 })
    } else {
      wallMaterial = new THREE.MeshLambertMaterial({
      color: this.th.wall ?? 0xffffff,
      side: THREE.FrontSide,
      map: this.texture,
      emissive: this.th.wallEmissive ?? 0xffffff,       // Keeps walls bright
      emissiveIntensity: this.th.wallEI ?? 0.3    // While showing depth from lighting
      })
    }

    const fillerMaterial = new THREE.MeshBasicMaterial({
      color: this.fillerColor,
      side: THREE.DoubleSide,
      toneMapped: false
    })

    // exterior plane (Hemmet: tegel på husets ytterväggar)
    let extMat: THREE.Material = fillerMaterial
    const extTex = this.th.extTex
    if (extTex && (this.wall as any).hemOuter) {
      const t = extTex.clone()
      const es = this.edge.exteriorStart(), ee = this.edge.exteriorEnd()
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.repeat.set(Math.hypot(ee.x - es.x, ee.y - es.y) / 100, this.wall.height / 50)
      t.needsUpdate = true
      extMat = new THREE.MeshBasicMaterial({ map: t, color: this.th.extColor ?? 0xffffff, side: THREE.DoubleSide, toneMapped: false })
    }
    this.planes.push(
      this.makeWall(
        this.edge.exteriorStart(),
        this.edge.exteriorEnd(),
        this.edge.exteriorTransform,
        this.edge.invExteriorTransform,
        extMat
      )
    )

    // interior plane
    this.planes.push(
      this.makeWall(
        this.edge.interiorStart(),
        this.edge.interiorEnd(),
        this.edge.interiorTransform,
        this.edge.invInteriorTransform,
        wallMaterial
      )
    )

    // bottom
    // put into basePlanes since this is always visible
    this.basePlanes.push(this.buildFiller(this.edge, 0, THREE.BackSide, this.baseColor))

    // top (Hemmet: avbrutet där en dörr/ett fönster går upp genom en låg vägg, med karm i hacket)
    const ns = this.notchT()
    if (!ns.length) {
      this.planes.push(this.buildFiller(this.edge, this.wall.height, THREE.DoubleSide, this.fillerColor))
    } else {
      let t = 0
      for (const n of ns) {
        if (n.t0 > t) this.planes.push(this.buildFillerT(t, n.t0, this.wall.height, this.fillerColor))
        this.planes.push(this.buildFillerT(n.t0, n.t1, n.y, this.fillerColor))
        for (const tt of [n.t0, n.t1]) {
          const pi = this.lerp(this.edge.interiorStart(), this.edge.interiorEnd(), tt), pe = this.lerp(this.edge.exteriorStart(), this.edge.exteriorEnd(), tt)
          this.planes.push(this.th.raise ? this.buildSideFillter(pi, pe, n.y, this.sideColor, this.wall.height) : this.buildSideFillter(pi, pe, this.wall.height, this.fillerColor, n.y))
        }
        t = Math.max(t, n.t1)
      }
      if (t < 1) this.planes.push(this.buildFillerT(t, 1, this.wall.height, this.fillerColor))
    }

    // sides
    this.planes.push(
      this.buildSideFillter(
        this.edge.interiorStart(),
        this.edge.exteriorStart(),
        this.wall.height,
        this.sideColor
      )
    )

    this.planes.push(
      this.buildSideFillter(
        this.edge.interiorEnd(),
        this.edge.exteriorEnd(),
        this.wall.height,
        this.sideColor
      )
    )
  }

  // start, end have x and y attributes (i.e. corners)
  private makeWall(
    start: { x: number; y: number },
    end: { x: number; y: number },
    transform: THREE.Matrix4,
    invTransform: THREE.Matrix4,
    material: THREE.Material
  ): THREE.Mesh {
    const v1 = this.toVec3(start)
    const v2 = this.toVec3(end)
    const v3 = v2.clone()
    v3.y = this.wall.height
    const v4 = v1.clone()
    v4.y = this.wall.height

    const points = [v1.clone(), v2.clone(), v3.clone(), v4.clone()]

    points.forEach((p) => {
      p.applyMatrix4(transform)
    })

    // Hemmet: öppningar som når upp till väggens överkant (låga väggar) blir hack i kanten i stället för hål
    const x0 = points[0].x, x1 = points[1].x, bottom = points[0].y, top = points[2].y, dir = x1 >= x0 ? 1 : -1
    const notches: { a: number; b: number; y: number }[] = []
    const holes: THREE.Vector2[][] = []
    if (this.th.raise) return this.makeRaised(points, invTransform, transform, material, v1, v2)
    this.wall.items.forEach((item: any) => {
      const pos = item.position.clone()
      pos.applyMatrix4(transform)
      const halfSize = item.halfSize
      const min = halfSize.clone().multiplyScalar(-1).add(pos)
      const max = halfSize.clone().add(pos)
      const lo = Math.max(min.y, bottom), hi = max.y
      if (lo >= top - 2) return // helt ovanför väggen
      if (hi >= top - 3) {
        const a = Math.max(Math.min(min.x, max.x), Math.min(x0, x1) + 1), b = Math.min(Math.max(min.x, max.x), Math.max(x0, x1) - 1)
        if (b > a) notches.push({ a, b, y: Math.max(lo, bottom + 1) })
        return
      }
      holes.push([new THREE.Vector2(min.x, min.y), new THREE.Vector2(max.x, min.y), new THREE.Vector2(max.x, max.y), new THREE.Vector2(min.x, max.y)])
    })
    const outline = [new THREE.Vector2(x0, bottom), new THREE.Vector2(x1, bottom), new THREE.Vector2(x1, top)]
    notches.sort((p, q) => (q.a - p.a) * dir)
    for (const n of notches) {
      const first = dir > 0 ? n.b : n.a, second = dir > 0 ? n.a : n.b
      outline.push(new THREE.Vector2(first, top), new THREE.Vector2(first, n.y), new THREE.Vector2(second, n.y), new THREE.Vector2(second, top))
    }
    outline.push(new THREE.Vector2(x0, top))
    const shape = new THREE.Shape(outline)
    holes.forEach((h) => shape.holes.push(new THREE.Path(h)))

    const geometry = new THREE.ShapeGeometry(shape)

    // Transform vertices
    geometry.applyMatrix4(invTransform)

    // make UVs
    const totalDistance = Utils.distance(v1.x, v1.z, v2.x, v2.z)
    const height = this.wall.height

    // Get position attribute
    const positionAttribute = geometry.getAttribute('position')
    const uvs: number[] = []

    // Calculate UVs based on vertex positions
    for (let i = 0; i < positionAttribute.count; i++) {
      const x = positionAttribute.getX(i)
      const y = positionAttribute.getY(i)
      const z = positionAttribute.getZ(i)

      const vertex = new THREE.Vector3(x, y, z)
      const u = Utils.distance(v1.x, v1.z, vertex.x, vertex.z) / totalDistance
      const v = vertex.y / height

      uvs.push(u, v)
    }

    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))

    // Compute vertex normals for proper lighting
    geometry.computeVertexNormals()

    // Normalize all normals to ensure consistent shading
    const normalAttribute = geometry.getAttribute('normal')
    for (let i = 0; i < normalAttribute.count; i++) {
      const normal = new THREE.Vector3(
        normalAttribute.getX(i),
        normalAttribute.getY(i),
        normalAttribute.getZ(i)
      )
      normal.normalize()
      normalAttribute.setXYZ(i, normal.x, normal.y, normal.z)
    }
    normalAttribute.needsUpdate = true

    const mesh = new THREE.Mesh(geometry, material)

    return mesh
  }

  private lerp(a: { x: number; y: number }, b: { x: number; y: number }, t: number) {
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  }

  /** Hemmet (verklig stil): väggen går upp runt dörrar och fönster som är högre än väggen, så att de syns */
  private raiseY(top: number): number { return Math.min(top + 14, 272) }
  private makeRaised(points: THREE.Vector3[], invTransform: THREE.Matrix4, transform: THREE.Matrix4, material: THREE.Material, v1: THREE.Vector3, v2: THREE.Vector3): THREE.Mesh {
    const x0 = points[0].x, x1 = points[1].x, bottom = points[0].y, top = points[2].y, dir = x1 >= x0 ? 1 : -1, L = Math.abs(x1 - x0)
    const U = (x: number) => (x - x0) * dir, X = (u: number) => x0 + u * dir
    const segs: { a: number; b: number; y: number }[] = [], doors: { a: number; b: number; y: number }[] = [], holes: THREE.Vector2[][] = []
    this.wall.items.forEach((item: any) => {
      if (!item.halfSize) return
      const pos = item.position.clone().applyMatrix4(transform), hs = item.halfSize
      const ua = U(pos.x - hs.x), ub = U(pos.x + hs.x), a = Math.max(1, Math.min(ua, ub)), b = Math.min(L - 1, Math.max(ua, ub))
      const lo = Math.max(pos.y - hs.y, bottom), hi = pos.y + hs.y
      if (b <= a) return
      if (hi > top - 3) segs.push({ a: Math.max(0, a - 15), b: Math.min(L, b + 15), y: this.raiseY(hi) })
      if (lo <= bottom + 3) doors.push({ a, b, y: Math.min(hi, this.raiseY(hi) - 4) })
      else holes.push([new THREE.Vector2(X(a), lo), new THREE.Vector2(X(b), lo), new THREE.Vector2(X(b), Math.min(hi, this.raiseY(hi) - 4)), new THREE.Vector2(X(a), Math.min(hi, this.raiseY(hi) - 4))])
    })
    segs.sort((p, q) => p.a - q.a); const ms: typeof segs = []
    for (const g of segs) { const l = ms[ms.length - 1]; if (l && g.a <= l.b) { l.b = Math.max(l.b, g.b); l.y = Math.max(l.y, g.y) } else ms.push({ ...g }) }
    doors.sort((p, q) => p.a - q.a)
    const out: THREE.Vector2[] = [new THREE.Vector2(X(0), bottom)]
    for (const d of doors) out.push(new THREE.Vector2(X(d.a), bottom), new THREE.Vector2(X(d.a), d.y), new THREE.Vector2(X(d.b), d.y), new THREE.Vector2(X(d.b), bottom))
    out.push(new THREE.Vector2(X(L), bottom), new THREE.Vector2(X(L), top))
    for (let i = ms.length - 1; i >= 0; i--) { const g = ms[i]; out.push(new THREE.Vector2(X(g.b), top), new THREE.Vector2(X(g.b), g.y), new THREE.Vector2(X(g.a), g.y), new THREE.Vector2(X(g.a), top)) }
    out.push(new THREE.Vector2(X(0), top))
    // dubbla punkter (t.ex. dörr vid väggens ände) tas bort
    const clean = out.filter((p, i) => i === 0 || p.distanceTo(out[i - 1]) > 0.01)
    const shape = new THREE.Shape(clean); holes.forEach((h) => shape.holes.push(new THREE.Path(h)))
    const geometry = new THREE.ShapeGeometry(shape); geometry.applyMatrix4(invTransform)
    const totalDistance = Utils.distance(v1.x, v1.z, v2.x, v2.z), height = this.wall.height, pa = geometry.getAttribute('position'), uvs: number[] = []
    for (let i = 0; i < pa.count; i++) uvs.push(Utils.distance(v1.x, v1.z, pa.getX(i), pa.getZ(i)) / totalDistance, pa.getY(i) / height)
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); geometry.computeVertexNormals()
    return new THREE.Mesh(geometry, material)
  }
  /** Hemmet: delar av väggen (0..1 längs kanten) där en dörr/ett fönster når över väggens överkant */
  private notchT(): { t0: number; t1: number; y: number }[] {
    if (this.th.raise) {
      const s = this.edge.interiorStart(), e = this.edge.interiorEnd(), dx = e.x - s.x, dz = e.y - s.y, len = Math.hypot(dx, dz) || 1, H = this.wall.height
      const segs: { t0: number; t1: number; y: number }[] = []
      this.wall.items.forEach((item: any) => {
        if (!item.halfSize) return
        const top = item.position.y + item.halfSize.y; if (top < H - 3) return
        const t = ((item.position.x - s.x) * dx + (item.position.z - s.y) * dz) / (len * len), h = (item.halfSize.x + 15) / len
        segs.push({ t0: Math.max(0.002, t - h), t1: Math.min(0.998, t + h), y: this.raiseY(top) })
      })
      segs.sort((a, b) => a.t0 - b.t0); const out: typeof segs = []
      for (const g of segs) { const l = out[out.length - 1]; if (l && g.t0 <= l.t1) { l.t1 = Math.max(l.t1, g.t1); l.y = Math.max(l.y, g.y) } else out.push({ ...g }) }
      return out
    }
    const s = this.edge.interiorStart(), e = this.edge.interiorEnd()
    const dx = e.x - s.x, dz = e.y - s.y, len = Math.hypot(dx, dz) || 1
    const out: { t0: number; t1: number; y: number }[] = []
    const H = this.wall.height
    this.wall.items.forEach((item: any) => {
      const top = item.position.y + item.halfSize.y, bot = item.position.y - item.halfSize.y
      if (top < H - 3 || bot >= H - 2) return
      const t = ((item.position.x - s.x) * dx + (item.position.z - s.y) * dz) / (len * len), h = item.halfSize.x / len
      const t0 = Math.max(0.002, t - h), t1 = Math.min(0.998, t + h)
      if (t1 > t0) out.push({ t0, t1, y: Math.max(bot, 1) })
    })
    return out.sort((a, b) => a.t0 - b.t0)
  }

  private buildFillerT(t0: number, t1: number, height: number, color: number): THREE.Mesh {
    const es = this.edge.exteriorStart(), ee = this.edge.exteriorEnd(), is = this.edge.interiorStart(), ie = this.edge.interiorEnd()
    const shape = new THREE.Shape([this.toVec2(this.lerp(es, ee, t0)), this.toVec2(this.lerp(es, ee, t1)), this.toVec2(this.lerp(is, ie, t1)), this.toVec2(this.lerp(is, ie, t0))])
    const filler = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false }))
    filler.rotation.set(Math.PI / 2, 0, 0)
    filler.position.y = height
    return filler
  }

  private buildSideFillter(
    p1: { x: number; y: number },
    p2: { x: number; y: number },
    height: number,
    color: number,
    y0: number = 0
  ): THREE.Mesh {
    const points = [
      this.toVec3(p1, y0),
      this.toVec3(p2, y0),
      this.toVec3(p2, height),
      this.toVec3(p1, height)
    ]

    const geometry = new THREE.BufferGeometry()

    const positions = new Float32Array([
      points[0].x,
      points[0].y,
      points[0].z,
      points[1].x,
      points[1].y,
      points[1].z,
      points[2].x,
      points[2].y,
      points[2].z,
      points[0].x,
      points[0].y,
      points[0].z,
      points[2].x,
      points[2].y,
      points[2].z,
      points[3].x,
      points[3].y,
      points[3].z
    ])

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.computeVertexNormals()

    const fillerMaterial = new THREE.MeshBasicMaterial({
      color: color,
      side: THREE.DoubleSide,
      toneMapped: false
    })

    const filler = new THREE.Mesh(geometry, fillerMaterial)
    return filler
  }

  private buildFiller(edge: HalfEdge, height: number, side: THREE.Side, color: number): THREE.Mesh {
    const points = [
      this.toVec2(edge.exteriorStart()),
      this.toVec2(edge.exteriorEnd()),
      this.toVec2(edge.interiorEnd()),
      this.toVec2(edge.interiorStart())
    ]

    const fillerMaterial = new THREE.MeshBasicMaterial({
      color: color,
      side: side,
      toneMapped: false
    })

    const shape = new THREE.Shape(points)
    const geometry = new THREE.ShapeGeometry(shape)

    const filler = new THREE.Mesh(geometry, fillerMaterial)
    filler.rotation.set(Math.PI / 2, 0, 0)
    filler.position.y = height
    return filler
  }

  private toVec2(pos: { x: number; y: number }): THREE.Vector2 {
    return new THREE.Vector2(pos.x, pos.y)
  }

  private toVec3(pos: { x: number; y: number }, height?: number): THREE.Vector3 {
    const h = height ?? 0
    return new THREE.Vector3(pos.x, h, pos.y)
  }
}
