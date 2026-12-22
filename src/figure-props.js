// ポーズと一緒に出す小物（椅子・本・傘・剣など）の形。figure3d.js から使う。
// どれもここで組み立てた単純な形で、外のデータは使わない。
//
// 決まり：長さは cm。+Y が縦の軸、+Z が正面。原点は、持つ物なら「手で持つ所」、置く物なら「床に着く真ん中」。
// どこにどの向きで置くかは、ポーズ（poses.js の props）を解いた結果（pose-solve.js）が決める。
import * as THREE from './vendor/three/three.module.min.js';

const TAU = Math.PI * 2;

export function createProps() {
  // ---------- 材質（名前は、アニメ調の質感分け（figure3d.js の kindOf）にも使う） ----------
  const made = new Map();
  const mat = (name, color, opt = {}) => {
    if (!made.has(name)) made.set(name, Object.assign(new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0, ...opt }), { name: 'prop-' + name }));
    return made.get(name);
  };
  const M = {
    get wood() { return mat('wood', 0xb9a88f); },
    get stone() { return mat('stone', 0xcfcac1, { roughness: 0.9 }); },
    get rail() { return mat('rail', 0xd9d8d3, { roughness: 0.5 }); },
    get carton() { return mat('carton', 0xc8a472, { roughness: 0.9 }); },
    get tape() { return mat('tape', 0xe3d2a8); },
    get paper() { return mat('paper', 0xf6f2e7, { roughness: 0.9 }); },
    get cover() { return mat('cover', 0x8b4046); },
    get board() { return mat('board', 0x44607a); },
    get phone() { return mat('phone', 0x30333a, { roughness: 0.4 }); },
    get screen() { return mat('screen', 0xa9cbe8, { roughness: 0.25, emissive: 0x5f86a8, emissiveIntensity: 0.35 }); },
    get umbrella() { return mat('umbrella', 0x51719a, { side: THREE.DoubleSide, roughness: 0.6 }); },
    get steel() { return mat('metal-steel', 0xdde3ea, { roughness: 0.32, metalness: 0.15 }); },
    get gold() { return mat('metal-gold', 0xc7a04c, { roughness: 0.4, metalness: 0.15 }); },
    get grip() { return mat('leather-grip', 0x4d3830); },
    get bow() { return mat('bow', 0x86552f, { roughness: 0.5 }); },
    get string() { return mat('string', 0xefe9dc); },
    get shaft() { return mat('shaft', 0xdac9a3); },
    get feather() { return mat('feather', 0xbf4b40, { side: THREE.DoubleSide }); },
    get orange() { return mat('orange', 0xcb6d33, { roughness: 0.8 }); },
    get ink() { return mat('ink', 0x2b2d33); },
    get white() { return mat('white', 0xf5f4f0, { roughness: 0.6 }); },
    get seam() { return mat('seam', 0xb93a34); },
    get tea() { return mat('tea', 0xa9642f, { roughness: 0.2 }); },
    get pencil() { return mat('pencil', 0xe2ab3f, { roughness: 0.5 }); },
  };

  // ---------- 部品 ----------
  const mesh = (geo, m, x = 0, y = 0, z = 0) => {
    geo.clearGroups(); // 箱などは面ごとに材質の番号が付いているが、材質は1つだけなので外す
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.castShadow = true;
    o.receiveShadow = true;
    return o;
  };
  const box = (w, h, d, m, x, y, z) => mesh(new THREE.BoxGeometry(w, h, d), m, x, y, z);
  /** 円柱（下の半径・上の半径・高さ。原点は真ん中） */
  const rod = (r0, r1, h, m, x, y, z, seg = 20) => mesh(new THREE.CylinderGeometry(r1, r0, h, seg), m, x, y, z);
  const ball = (r, m, x, y, z) => mesh(new THREE.SphereGeometry(r, 32, 20), m, x, y, z);
  /** 点を通るなめらかな管 */
  const pipe = (pts, r, m, closed = false, n = 40) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed), n, r, 8, closed), m);
  /** 2点を結ぶまっすぐな棒 */
  const stick = (a, b, r, m, seg = 8) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
    const o = rod(r, r, Math.max(1e-3, d.length()), m, 0, 0, 0, seg);
    o.position.copy(A).add(B).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return o;
  };
  /** 角の丸い長方形 */
  const plate = (w, h, r) => {
    const s = new THREE.Shape(), x = w / 2, y = h / 2;
    s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -Math.PI / 2, 0);
    s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, Math.PI / 2);
    s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
    s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
    return s;
  };
  /** 面の角をはっきりさせる（刃のような形用） */
  const faceted = (geo) => { const g = geo.index ? geo.toNonIndexed() : geo; g.computeVertexNormals(); return g; };
  /** 回転体：[半径, 高さ] の並び */
  const lathe = (pts, m, seg = 36) => mesh(new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(...p)), seg), m);

  // ---------- 小物 ----------
  const table = (w, h, d, top, leg, inset) => {
    const y = h - top;
    const out = [box(w, top, d, M.wood, 0, h - top / 2, 0)];
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) out.push(box(leg, y, leg, M.wood, sx * (w / 2 - inset), y / 2, sz * (d / 2 - inset)));
    return out;
  };
  const MAKE = {
    /** 背もたれの無い椅子。size：[幅, 座面の高さ, 奥行き] */
    chair: ([w, h, d]) => table(w, h, d, 4, 3, 3),
    desk: ([w, h, d]) => table(w, h, d, 3, 4, 4),
    /** 2段の階段。size：[幅, 1段の高さ, 1段の奥行き]。原点は手前の段の真ん中 */
    steps: ([w, h, d]) => [box(w, h, d, M.stone, 0, h / 2, 0), box(w, h * 2, d, M.stone, 0, h, d)],
    /** 手すり。size：[幅, 高さ] */
    rail: ([w, h]) => {
      const out = [rod(2.4, 2.4, w, M.rail, 0, h - 2.4, 0), rod(1.3, 1.3, w, M.rail, 0, h * 0.12, 0)];
      out.forEach((o) => { o.rotation.z = Math.PI / 2; });
      for (const x of [-1, 1]) out.push(rod(2, 2, h - 3, M.rail, x * (w / 2 - 4), (h - 3) / 2, 0));
      for (let i = 1; i < 8; i++) out.push(rod(0.8, 0.8, h * 0.88 - 3, M.rail, -w / 2 + 4 + ((w - 8) * i) / 8, h * 0.56 - 1.5, 0, 10));
      return out;
    },
    carton: ([w, h, d]) => [box(w, h, d, M.carton), box(5, 0.3, d + 0.3, M.tape, 0, h / 2, 0), box(5, h * 0.3, 0.3, M.tape, 0, h * 0.35, d / 2), box(5, h * 0.3, 0.3, M.tape, 0, h * 0.35, -d / 2)],
    phone() {
      const body = new THREE.ExtrudeGeometry(plate(7.2, 15, 1), { depth: 0.5, bevelEnabled: true, bevelSize: 0.15, bevelThickness: 0.15, bevelSegments: 2, curveSegments: 6 });
      body.translate(0, 0, -0.25);
      return [mesh(body, M.phone), mesh(new THREE.ShapeGeometry(plate(6.7, 14.5, 0.8), 6), M.screen, 0, 0, 0.42), rod(0.75, 0.75, 0.3, M.ink, 2, 5.6, -0.5), rod(0.75, 0.75, 0.3, M.ink, 2, 3.7, -0.5)]
        .map((o, i) => { if (i > 1) o.rotation.x = Math.PI / 2; return o; });
    },
    /** 開いた本。手前（+Z）へ向かって浅い V の字に開く */
    book() {
      const out = [box(1.4, 21, 0.5, M.cover, 0, 0, -1)];
      for (const s of [-1, 1]) {
        const half = new THREE.Group();
        half.add(box(14.4, 21, 0.4, M.cover, s * 7.2, 0, -0.9), box(13.8, 20.2, 1.2, M.paper, s * 6.9, 0, -0.1));
        half.rotation.y = -s * 0.26;
        out.push(half);
      }
      return out;
    },
    umbrella() {
      const out = [rod(0.45, 0.45, 62, M.steel, 0, 36, 0, 10), rod(0.5, 0.15, 5, M.steel, 0, 69.5, 0, 10)];
      out.push(pipe([[0, 8, 0], [0, 0, 0], [0, -8, 0], [0, -11.4, 1.2], [0, -12.6, 4], [0, -11.4, 6.6], [0, -8.6, 7.6]], 1.05, M.grip));
      // かさの布：骨8本の間はまっすぐに張り、ふちは内へくぼむ
      const RIBS = 8, SUB = 6, RINGS = 10, phi = 0.98, R = 50 / Math.sin(phi), top = 67;
      const at = (a, t) => { // a：骨の数で数えた向き、t：0＝てっぺん 〜 1＝ふち
        const u = a - Math.floor(a), th = (u - 0.5) * (TAU / RIBS);
        const chord = Math.cos(Math.PI / RIBS) / Math.cos(th), dip = 1 - (2 * u - 1) ** 2;
        const r = R * Math.sin(phi * t) * chord * (1 - 0.05 * dip * t * t), y = top - R * (1 - Math.cos(phi * t));
        return [r * Math.cos((a / RIBS) * TAU), y - 0.4 * dip * t, r * Math.sin((a / RIBS) * TAU)];
      };
      const pos = [], idx = [], n = RIBS * SUB;
      for (let i = 0; i <= RINGS; i++) for (let j = 0; j <= n; j++) pos.push(...at((j % n) / SUB, i / RINGS));
      for (let i = 0; i < RINGS; i++) for (let j = 0; j < n; j++) { const a = i * (n + 1) + j, b = a + n + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      out.push(mesh(g, M.umbrella));
      for (let k = 0; k < RIBS; k++) {
        const rib = [0.04, 0.3, 0.6, 1].map((t) => { const p = at(k + 1e-6, t); return [p[0] * 0.995, p[1] - 0.35, p[2] * 0.995]; });
        out.push(pipe(rib, 0.2, M.steel, false, 12), stick([0, 42, 0], rib[2], 0.18, M.steel, 6));
      }
      return out;
    },
    /** 両手で持てる剣。原点は、つばに近い方の手 */
    sword() {
      const out = [rod(1.35, 1.35, 23, M.grip, 0, -5.2, 0), ball(2.1, M.gold, 0, -18, 0), box(19, 1.8, 2.6, M.gold, 0, 7.2, 0)];
      const flatten = (g) => { g.rotateY(Math.PI / 4).scale(1.35, 1, 0.3); return faceted(g); };
      const blade = flatten(new THREE.CylinderGeometry(2, 2.45, 62, 4, 1));
      const tip = flatten(new THREE.CylinderGeometry(0.02, 2, 9, 4, 1));
      out.push(mesh(blade, M.steel, 0, 39, 0), mesh(tip, M.steel, 0, 74.5, 0));
      return out;
    },
    /** 弓と矢。原点は弓を持つ手、+Z が的の方。to は弦を引く手の位置 */
    bow(_, to) {
      const n = to ? [to.x, to.y, to.z] : [0, 0, -50];
      const limb = (s) => [[0, s * 5, 0], [0, s * 22, 1.5], [0, s * 42, -5], [0, s * 57, -15], [0, s * 63, -17], [0, s * 67, -15]];
      const out = [rod(1.5, 1.5, 13, M.grip)];
      for (const s of [-1, 1]) out.push(pipe(limb(s), 1.05, M.bow, false, 30), stick([0, s * 64.5, -16.6], n, 0.16, M.string, 6));
      const rest = [1.6, 1, 0], d = new THREE.Vector3(...rest).sub(new THREE.Vector3(...n)).normalize();
      const on = (k) => [n[0] + d.x * k, n[1] + d.y * k, n[2] + d.z * k];
      const reach = new THREE.Vector3(...rest).distanceTo(new THREE.Vector3(...n)) + 9;
      out.push(stick(n, on(reach), 0.35, M.shaft));
      const head = mesh(new THREE.ConeGeometry(0.85, 4, 8), M.steel);
      head.position.set(...on(reach + 2));
      head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
      out.push(head);
      for (let k = 0; k < 3; k++) {
        const f = new THREE.BufferGeometry();
        f.setAttribute('position', new THREE.Float32BufferAttribute([0, 3, 0, 0, 11, 0, 0, 4, 1.9], 3));
        f.setIndex([0, 1, 2]);
        f.rotateY((k / 3) * TAU);
        f.computeVertexNormals();
        const o = mesh(f, M.feather, ...n);
        o.quaternion.copy(head.quaternion);
        out.push(o);
      }
      return out;
    },
    soccer([r]) {
      const out = [ball(r, M.white)];
      const g = (1 + Math.sqrt(5)) / 2;
      for (const [a, b] of [[1, g], [1, -g], [-1, g], [-1, -g]]) for (const v of [[0, a, b], [a, b, 0], [b, 0, a]]) {
        const o = mesh(new THREE.SphereGeometry(r * 1.006, 5, 4, 0, TAU, 0, 0.36), M.ink);
        o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...v).normalize());
        out.push(o);
      }
      return out;
    },
    basketball([r]) {
      const ring = (rr, x) => { const o = mesh(new THREE.TorusGeometry(rr, r * 0.016, 6, 56), M.ink); o.rotation.y = Math.PI / 2; o.position.x = x; return o; };
      const flat = mesh(new THREE.TorusGeometry(r, r * 0.016, 6, 56), M.ink), level = mesh(new THREE.TorusGeometry(r, r * 0.016, 6, 56), M.ink);
      level.rotation.x = Math.PI / 2;
      return [ball(r, M.orange), flat, level, ring(r * 0.8, r * 0.6), ring(r * 0.8, -r * 0.6)];
    },
    baseball([r]) {
      const pts = Array.from({ length: 48 }, (_, i) => {
        const t = (i / 48) * TAU;
        return [r * (0.72 * Math.cos(t) + 0.28 * Math.cos(3 * t)), r * (0.72 * Math.sin(t) - 0.28 * Math.sin(3 * t)), r * 2 * Math.sqrt(0.72 * 0.28) * Math.sin(2 * t)];
      });
      return [ball(r, M.white), pipe(pts, r * 0.045, M.seam, true, 96)];
    },
    /** 取っ手を持つカップ。原点は取っ手、+Z がカップの本体の方 */
    cup() {
      const c = new THREE.Group();
      const tea = mesh(new THREE.CircleGeometry(3.3, 28), M.tea, 0, 1.9, 0);
      tea.rotation.x = -Math.PI / 2;
      c.add(lathe([[0, -3], [2, -3], [2.1, -2.6], [3.1, -1.4], [3.7, 0.6], [4, 3], [3.75, 3], [3.45, 0.7], [2.8, -1.2], [0, -2.2]], M.white), tea);
      c.position.set(0, 0, 5.2);
      const h = mesh(new THREE.TorusGeometry(1.6, 0.35, 8, 24), M.white, 0, 0.2, 0.6);
      h.rotation.y = Math.PI / 2;
      return [c, h];
    },
    saucer: () => [lathe([[0, -0.3], [3.2, -0.3], [7, 1.1], [7.2, 1.3], [6.8, 1.3], [3.2, 0.2], [0, 0.2]], M.white)],
    mic: () => [rod(1.15, 1.7, 17, M.phone, 0, 0, 0), rod(1.9, 1.9, 1.2, M.gold, 0, 8.6, 0), ball(2.7, M.steel, 0, 11, 0)],
    /** スケッチブック。原点は紙の真ん中 */
    sketchbook() {
      const out = [box(25, 33, 0.5, M.board, 0, 0, -0.7), box(24.4, 32, 0.9, M.paper, 0, -0.3, 0)];
      for (let i = 0; i < 12; i++) { const o = mesh(new THREE.TorusGeometry(0.8, 0.12, 6, 14), M.steel, -11 + i * 2, 16.2, -0.1); o.rotation.y = Math.PI / 2; out.push(o); }
      return out;
    },
    /** えんぴつ。原点は持つ所、−Y が芯 */
    pencil: () => [rod(0.42, 0.42, 14, M.pencil, 0, 4, 0, 6), rod(0.12, 0.42, 1.8, M.shaft, 0, -3.9, 0, 6), rod(0.02, 0.12, 0.6, M.ink, 0, -5.1, 0, 6)],
  };

  // ---------- 置く ----------
  const root = new THREE.Group();
  const meshes = []; // 今出している小物のメッシュ
  function clear() {
    for (const o of meshes) o.geometry.dispose();
    meshes.length = 0;
    root.clear();
  }
  const _v = new THREE.Vector3(), _q = new THREE.Quaternion();
  /**
   * 小物を並べ直す。list：[{ kind, size, scale, at（世界での位置。メートル）, q（向き。四元数）, to（つなぐ先。世界での位置） }]
   */
  function place(list) {
    clear();
    for (const p of list) {
      if (!MAKE[p.kind]) continue;
      const g = new THREE.Group();
      g.name = p.kind;
      g.position.set(...p.at);
      g.quaternion.set(...p.q);
      const k = 0.01 * (p.scale || 1);
      g.scale.setScalar(k);
      const to = p.to ? _v.set(...p.to).sub(g.position).applyQuaternion(_q.copy(g.quaternion).invert()).multiplyScalar(1 / k) : null;
      g.add(...MAKE[p.kind](p.size || [], to));
      root.add(g);
    }
    root.traverse((o) => { if (o.isMesh) meshes.push(o); });
    root.updateMatrixWorld(true);
  }

  return { root, meshes, place, clear, KINDS: Object.keys(MAKE) };
}
