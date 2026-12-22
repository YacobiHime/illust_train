'use strict';
// ポーズの小さな絵：標準的な体つきの人形にポーズの関節の角度を当て、斜め前から見た形を描く。椅子や本などの小物も、簡単な形にして入れる。
// 3D の表示（three.js・WebGL）は使わない。だ円体・先の細い棒・平らな面を、画素ごとにいちばん手前のものを選んで塗るので、
// 組んだ腕や、椅子に隠れた脚も正しく見える。
// 色は関節の印と同じ（青＝モデルの左・赤＝右・緑＝体の真ん中）。顔の向きは、顔に入れた十字の線で分かる。
// pose-solve.js（PoseSolve）・figure.js（Figure）の後に読み込む。

const PoseThumb = (() => {
  const { Q, V3, STD, fromEuler } = typeof PoseSolve !== 'undefined' ? PoseSolve : require('./pose-solve.js');
  const F = typeof Figure !== 'undefined' ? Figure : require('./figure.js');
  const { add, sub } = V3;

  // ---------- 骨 ----------
  // 骨の付け根の、親の付け根からのずれ（T ポーズ・メートル）。体は標準の体、指はだいたいの長さ
  const OFF = {};
  for (const n of Object.keys(STD)) { const p = F.BONE_PARENT[n]; OFF[n] = p ? sub(STD[n], STD[p]) : STD[n].slice(); }
  const KNUCKLE = { Index: [0.085, 0, 0.025], Middle: [0.088, 0, 0.005], Ring: [0.085, 0, -0.014], Little: [0.078, 0, -0.032] };
  for (const [s, k] of [['left', 1], ['right', -1]]) {
    const x = (v) => [v[0] * k, v[1], v[2]];
    for (const [f, at] of Object.entries(KNUCKLE)) Object.assign(OFF, { [`${s}${f}Proximal`]: x(at), [`${s}${f}Intermediate`]: x([0.038, 0, 0]), [`${s}${f}Distal`]: x([0.024, 0, 0]) });
    Object.assign(OFF, { [`${s}ThumbMetacarpal`]: x([0.022, -0.008, 0.02]), [`${s}ThumbProximal`]: x([0.026, -0.004, 0.026]), [`${s}ThumbDistal`]: x([0.021, 0, 0.02]) });
  }

  /** ポーズ（ボーン名 → [x,y,z] 度）→ 骨の位置 P・向き W と、骨から見た点の位置 at(骨, ずれ) */
  function skeleton(bones) {
    const P = {}, W = {};
    for (const n of F.BONE_NAMES) {
      const p = F.BONE_PARENT[n];
      const q = bones && bones[n] ? fromEuler(bones[n]) : Q.id();
      P[n] = p ? add(P[p], Q.rot(W[p], OFF[n])) : OFF[n].slice();
      W[n] = p ? Q.mul(W[p], q) : q;
    }
    return { P, W, at: (n, o) => add(P[n], Q.rot(W[n], o)) };
  }

  // ---------- 形 ----------
  // 形は3つ：rod（先の細い棒。両端は丸い）・ball（だ円体）・face（平らな面。へこみの無い多角形）
  const rod = (a, b, ra, rb, part) => ({ t: 'rod', a, b, ra, rb, part });
  const ball = (c, r, q, part) => ({ t: 'ball', c, r, q, part });
  const face = (pts, part) => ({ t: 'face', pts, part });

  /** 体の形 */
  function bodyShapes({ P, W, at }) {
    const out = [];
    const body = (n, o, r) => out.push(ball(at(n, o), r, W[n], 'center'));
    body('hips', [0, -0.022, -0.004], [0.138, 0.1, 0.1]);
    body('spine', [0, 0.04, -0.004], [0.104, 0.11, 0.08]);
    body('chest', [0, 0.06, -0.006], [0.122, 0.125, 0.092]);
    body('upperChest', [0, 0.05, -0.016], [0.122, 0.082, 0.078]);
    out.push(rod(P.neck, at('head', [0, 0.02, 0]), 0.034, 0.032, 'center'));
    out.push({ ...ball(at('head', [0, 0.083, 0.004]), [0.09, 0.118, 0.102], W.head, 'center'), head: true });
    for (const s of ['left', 'right']) {
      const k = s === 'left' ? 1 : -1;
      const line = (a, b, ra, rb) => out.push(rod(a, b, ra, rb, s));
      out.push(rod(at(`${s}Shoulder`, [k * 0.02, -0.012, 0]), P[`${s}UpperArm`], 0.044, 0.042, 'center'));
      line(P[`${s}UpperArm`], P[`${s}LowerArm`], 0.041, 0.031);
      line(P[`${s}LowerArm`], P[`${s}Hand`], 0.032, 0.02);
      out.push(ball(at(`${s}Hand`, [k * 0.05, -0.002, 0]), [0.052, 0.017, 0.038], W[`${s}Hand`], s));
      for (const [f, r] of [['Index', 0.0095], ['Middle', 0.0095], ['Ring', 0.0095], ['Little', 0.0085]]) {
        const j = ['Proximal', 'Intermediate', 'Distal'].map((p) => `${s}${f}${p}`);
        line(P[j[0]], P[j[1]], r, r);
        line(P[j[1]], P[j[2]], r, r);
        line(P[j[2]], at(j[2], [k * 0.02, 0, 0]), r, r * 0.8);
      }
      const t = ['Metacarpal', 'Proximal', 'Distal'].map((p) => `${s}Thumb${p}`);
      line(P[t[0]], P[t[1]], 0.014, 0.012);
      line(P[t[1]], P[t[2]], 0.012, 0.01);
      line(P[t[2]], at(t[2], [k * 0.018, 0, 0.015]), 0.01, 0.009);
      line(P[`${s}UpperLeg`], P[`${s}LowerLeg`], 0.077, 0.05);
      line(P[`${s}LowerLeg`], P[`${s}Foot`], 0.05, 0.03);
      line(at(`${s}Foot`, [0, -0.047, -0.022]), P[`${s}Toes`], 0.031, 0.021);
      line(P[`${s}Foot`], P[`${s}Toes`], 0.03, 0.021);
      line(P[`${s}Toes`], at(`${s}Toes`, [0, -0.002, 0.048]), 0.021, 0.016);
    }
    return out;
  }

  // 小物の簡単な形（長さは cm。原点と向きは figure-props.js と同じ）
  const box = (w, h, d, x = 0, y = 0, z = 0) => {
    const [a, b, c] = [w / 2, h / 2, d / 2];
    const v = (i, j, k) => [x + a * i, y + b * j, z + c * k];
    return [
      [v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)], [v(-1, -1, -1), v(1, -1, -1), v(1, 1, -1), v(-1, 1, -1)],
      [v(-1, 1, -1), v(1, 1, -1), v(1, 1, 1), v(-1, 1, 1)], [v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)],
      [v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1)], [v(-1, -1, -1), v(-1, 1, -1), v(-1, 1, 1), v(-1, -1, 1)],
    ].map((p) => face(p));
  };
  const bar = (a, b, r, r2 = r) => rod(a, b, r, r2);
  const chain = (pts, r) => pts.slice(1).map((p, i) => bar(pts[i], p, r));
  const orb = (r, c = [0, 0, 0]) => ball(c, Array.isArray(r) ? r : [r, r, r], Q.id());
  const table = (w, h, d, top, leg) => {
    const x = w / 2 - leg - 1, z = d / 2 - leg - 1;
    return [...box(w, top, d, 0, h - top / 2, 0), ...[[-x, -z], [x, -z], [-x, z], [x, z]].map(([a, b]) => bar([a, h - top, b], [a, leg, b], leg))];
  };
  const PROP = {
    chair: { color: [203, 184, 156], make: ([w, h, d]) => table(w, h, d, 4, 1.7) },
    desk: { color: [203, 184, 156], make: ([w, h, d]) => table(w, h, d, 3, 2.2) },
    steps: { color: [208, 203, 193], make: ([w, h, d]) => [...box(w, h, d, 0, h / 2, 0), ...box(w, h * 2, d, 0, h, d)] },
    rail: { color: [186, 186, 182], make: ([w, h]) => [bar([-w / 2, h - 2.4, 0], [w / 2, h - 2.4, 0], 2.4), bar([-w / 2, h * 0.12, 0], [w / 2, h * 0.12, 0], 1.3), ...[-1, 1].map((s) => bar([s * (w / 2 - 4), 2, 0], [s * (w / 2 - 4), h - 3, 0], 2)), ...[1, 2, 3, 4, 5, 6, 7].map((i) => { const x = -w / 2 + 4 + ((w - 8) * i) / 8; return bar([x, h * 0.12, 0], [x, h - 3, 0], 0.8); })] },
    carton: { color: [205, 170, 122], make: ([w, h, d]) => box(w, h, d) },
    phone: { color: [84, 90, 102], make: () => box(7.4, 15, 1) },
    book: { color: [205, 120, 112], make: () => [-1, 1].map((s) => face([[0, -10.5, -1], [s * 14, -10.5, 2.8], [s * 14, 10.5, 2.8], [0, 10.5, -1]])) },
    sketchbook: { color: [196, 190, 176], make: () => box(25, 33, 1.4) },
    pencil: { color: [222, 170, 66], make: () => [bar([0, -5, 0], [0, 11, 0], 0.6)] },
    cup: { color: [226, 222, 212], make: () => [bar([0, -1, 5.2], [0, 1.6, 5.2], 2.2, 3.8), bar([0, -1, 0.8], [0, 1.6, 0.8], 0.7)] },
    saucer: { color: [226, 222, 212], make: () => [orb([7, 0.9, 7])] },
    mic: { color: [92, 96, 108], make: () => [bar([0, -8, 0], [0, 8, 0], 1.3, 1.8), orb(3, [0, 11, 0])] },
    soccer: { color: [214, 214, 212], make: ([r]) => [orb(r)] },
    baseball: { color: [226, 222, 212], make: ([r]) => [orb(r)] },
    basketball: { color: [222, 132, 70], make: ([r]) => [orb(r)] },
    sword: { color: [168, 180, 194], make: () => [bar([0, -17, 0], [0, 6, 0], 1.5), bar([-9, 7.2, 0], [9, 7.2, 0], 1.3), face([[-3, 8, 0], [3, 8, 0], [2.5, 70, 0], [0, 79, 0], [-2.5, 70, 0]]), bar([0, 8, 0], [0, 76, 0], 0.9, 0.5)] },
    bow: {
      color: [150, 104, 66],
      make: (_, to) => {
        const n = to || [0, 0, -50];
        const limb = (s) => [[0, s * 5, 0], [0, s * 22, 1.5], [0, s * 42, -5], [0, s * 57, -15], [0, s * 65, -16.6]];
        const d = sub([1.6, 1, 0], n), l = V3.len(d);
        return [...chain(limb(1), 1.2), ...chain(limb(-1), 1.2), bar([0, -5, 0], [0, 5, 0], 1.6), bar([0, 65, -16.6], n, 0.3), bar([0, -65, -16.6], n, 0.3), bar(n, add(n, V3.scale(d, (l + 13) / l)), 0.6)];
      },
    },
    umbrella: {
      color: [112, 146, 190],
      make: () => {
        const RIBS = 8, phi = 0.98, R = 50 / Math.sin(phi);
        const at = (k, t) => { const a = (k / RIBS) * Math.PI * 2, r = R * Math.sin(phi * t); return [r * Math.cos(a), 67 - R * (1 - Math.cos(phi * t)), r * Math.sin(a)]; };
        const out = [bar([0, -8, 0], [0, 70, 0], 0.8), ...chain([[0, -8, 0], [0, -12, 1.4], [0, -12.4, 4.6], [0, -8.6, 7.4]], 1.2)];
        for (let k = 0; k < RIBS; k++) for (let i = 0; i < 4; i++) out.push(face([at(k, i / 4), at(k + 1, i / 4), at(k + 1, (i + 1) / 4), at(k, (i + 1) / 4)]));
        return out;
      },
    },
  };
  /** 小物の形を、体と同じ座標にする */
  function propShapes(props, { P, W }, floor) {
    const out = [];
    for (const p of props || []) {
      const kind = PROP[p.kind];
      if (!kind || (p.hand && !P[`${p.hand}Hand`])) continue;
      const k = (p.scale || 1) / 100, hand = p.hand && `${p.hand}Hand`;
      const at = hand ? add(P[hand], Q.rot(W[hand], p.at)) : [P.hips[0] + p.at[0], floor + p.at[1], P.hips[2] + p.at[2]];
      const q = hand ? Q.mul(W[hand], p.q) : p.q;
      const to = p.to && p.toHand ? V3.scale(Q.rot(Q.inv(q), sub(add(P[`${p.toHand}Hand`], Q.rot(W[`${p.toHand}Hand`], p.to)), at)), 1 / k) : null;
      const put = (v) => add(at, V3.scale(Q.rot(q, v), k));
      for (const s of kind.make(p.size || [], to)) {
        const part = { color: kind.color };
        if (s.t === 'rod') out.push(rod(put(s.a), put(s.b), s.ra * k, s.rb * k, part));
        else if (s.t === 'ball') out.push(ball(put(s.c), s.r.map((v) => v * k), q, part));
        else out.push(face(s.pts.map(put), part));
      }
    }
    return out;
  }

  /** 形のいちばん低い所 */
  const lowest = (s) => (s.t === 'rod' ? Math.min(s.a[1] - s.ra, s.b[1] - s.rb)
    : s.t === 'ball' ? s.c[1] - Math.hypot(...[0, 1, 2].map((i) => Q.rot(s.q, [i === 0 ? s.r[0] : 0, i === 1 ? s.r[1] : 0, i === 2 ? s.r[2] : 0])[1]))
      : Math.min(...s.pts.map((p) => p[1])));

  /** ポーズ → 体と小物の形と、床の高さ。air：宙に浮く高さ（cm） */
  function shapesOf(bones, props = [], air = 0) {
    const sk = skeleton(bones);
    const body = bodyShapes(sk);
    let floor = Math.min(...body.map(lowest)) - (air || 0) / 100;
    const chair = (props || []).find((p) => p.kind === 'chair' && !p.hand && p.size);
    // 椅子に座っていて足が床に届かないときは、ももの裏が座面に着く高さ
    if (chair) floor = Math.min(floor, Math.min(sk.P.leftUpperLeg[1], sk.P.rightUpperLeg[1]) - 0.077 - (chair.size[1] * (chair.scale || 1)) / 100);
    return { sk, body, props: propShapes(props, sk, floor), floor };
  }

  // ---------- 塗る ----------
  const mix = (c, d, k) => c.map((v, i) => v + (d[i] - v) * k);
  const tones = (c) => [mix(c, [255, 255, 255], 0.52), mix(c, [255, 255, 255], 0.16), mix(c, [40, 44, 60], 0.22)]; // 明るい所・ふつう・影
  const PALETTE = { center: tones([70, 168, 126]), left: tones([72, 132, 216]), right: tones([228, 100, 74]) };
  const LINE = [62, 64, 74];
  const LIGHT = (() => { const l = Math.hypot(0.4, 0.72, 0.62); return [-0.4 / l, 0.72 / l, 0.62 / l]; })();

  /**
   * 画素を塗る。返すもの：{ w, h, data（RGBA）, seen（見えている画素の数。{ left, right, face }） }
   *   yaw：見る向き（度。0＝正面、＋でモデルの左側から）　pitch：見下ろす角度
   */
  function paint(bones, { props = [], air = 0, w = 192, h = 240, yaw = 32, pitch = 11, line = true } = {}) {
    const { body, props: things, floor } = shapesOf(bones, props, air);
    const RAD = Math.PI / 180;
    const V = Q.mul(Q.axis([1, 0, 0], pitch * RAD), Q.axis([0, 1, 0], -yaw * RAD));
    const sp = Math.sin(pitch * RAD), cp = Math.cos(pitch * RAD);
    const list = [...body, ...things].map((s) => {
      if (s.t === 'rod') return { ...s, a: Q.rot(V, s.a), b: Q.rot(V, s.b) };
      if (s.t === 'face') return { ...s, pts: s.pts.map((p) => Q.rot(V, p)) };
      const q = Q.mul(V, s.q), ax = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => Q.rot(q, e));
      const e = (i) => Math.hypot(ax[0][i] * s.r[0], ax[1][i] * s.r[1], ax[2][i] * s.r[2]);
      return { ...s, c: Q.rot(V, s.c), ax, ex: e(0), ey: e(1) };
    });
    // 全体が収まる大きさにする
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const grow = (x, y, rx, ry = rx) => { x0 = Math.min(x0, x - rx); x1 = Math.max(x1, x + rx); y0 = Math.min(y0, y - ry); y1 = Math.max(y1, y + ry); };
    for (const s of list) {
      if (s.t === 'rod') { grow(s.a[0], s.a[1], s.ra); grow(s.b[0], s.b[1], s.rb); }
      else if (s.t === 'ball') grow(s.c[0], s.c[1], s.ex, s.ey);
      else for (const p of s.pts) grow(p[0], p[1], 0);
    }
    // 真下の床に落ちる影（体の部分ごと）
    const drops = body.filter((s) => s.t === 'ball' || Math.max(s.ra, s.rb) > 0.015).map((s) => {
      const on = (p) => { const v = Q.rot(V, [p[0], floor, p[2]]); return [v[0], (floor * cp - v[1]) / sp]; };
      return s.t === 'rod' ? { a: on(s.a), b: on(s.b), r: Math.min(s.ra, s.rb) } : { a: on(s.c), b: on(s.c), r: Math.min(s.r[0], s.r[2]) };
    });
    for (const d of drops) for (const p of [d.a, d.b]) grow(p[0], floor * cp - p[1] * sp, d.r, d.r * sp);
    const pad = 0.045 * Math.min(w, h);
    const k = Math.min((w - pad * 2) / (x1 - x0), (h - pad * 2) / (y1 - y0), h / 1.05);
    const ox = w / 2 - ((x0 + x1) / 2) * k, oy = h / 2 + ((y0 + y1) / 2) * k;

    const n = w * h;
    const depth = new Float32Array(n).fill(-1e9);
    const data = new Uint8ClampedArray(n * 4);
    const side = new Uint8Array(n); // 1 左・2 右・3 顔・4 そのほか
    const own = new Uint16Array(n); // どの形か（1〜）
    let id = 0;
    // 影
    for (const d of drops) {
      const lo = Math.floor(oy - (floor * cp - (Math.min(d.a[1], d.b[1]) - d.r) * sp) * k), hi = Math.ceil(oy - (floor * cp - (Math.max(d.a[1], d.b[1]) + d.r) * sp) * k);
      const dx = d.b[0] - d.a[0], dz = d.b[1] - d.a[1], ll = dx * dx + dz * dz || 1;
      for (let y = Math.max(0, lo); y <= Math.min(h - 1, hi); y++) {
        const z = (floor * cp - (oy - y - 0.5) / k) / sp;
        for (let x = Math.max(0, Math.floor(ox + (Math.min(d.a[0], d.b[0]) - d.r) * k)); x <= Math.min(w - 1, Math.ceil(ox + (Math.max(d.a[0], d.b[0]) + d.r) * k)); x++) {
          const ex = (x + 0.5 - ox) / k - d.a[0], ez = z - d.a[1];
          const t = Math.min(1, Math.max(0, (ex * dx + ez * dz) / ll));
          if ((ex - dx * t) ** 2 + (ez - dz * t) ** 2 < d.r * d.r) data[(y * w + x) * 4 + 3] = 34;
        }
      }
    }
    const put = (i, z, tone, l, part, isFace) => {
      depth[i] = z;
      own[i] = id;
      const c = l > 0.6 ? tone[0] : l > 0.16 ? tone[1] : tone[2];
      const j = i * 4;
      data[j] = c[0]; data[j + 1] = c[1]; data[j + 2] = c[2]; data[j + 3] = 255;
      side[i] = isFace ? 3 : part === 'left' ? 1 : part === 'right' ? 2 : 4;
    };
    const span = (cx, r, max) => [Math.max(0, Math.floor(cx - r)), Math.min(max - 1, Math.ceil(cx + r))];
    for (const s of list) {
      id++;
      const tone = PALETTE[s.part] || (s.part.tone = s.part.tone || tones(s.part.color));
      if (s.t === 'rod') {
        // 太さが直線で変わる棒＝球を a から b まで動かした形。画素ごとに、いちばん手前に来る球の所（t）を式で求める
        const ax = ox + s.a[0] * k, ay = oy - s.a[1] * k, az = s.a[2] * k, ra = Math.max(0.8, s.ra * k), rb = Math.max(0.8, s.rb * k);
        const dx = s.b[0] * k + ox - ax, dy = oy - s.b[1] * k - ay, dz = (s.b[2] - s.a[2]) * k, dr = rb - ra;
        const A = dr * dr - dx * dx - dy * dy;
        const [px0, px1] = [Math.max(0, Math.floor(Math.min(ax - ra, ax + dx - rb))), Math.min(w - 1, Math.ceil(Math.max(ax + ra, ax + dx + rb)))];
        const [py0, py1] = [Math.max(0, Math.floor(Math.min(ay - ra, ay + dy - rb))), Math.min(h - 1, Math.ceil(Math.max(ay + ra, ay + dy + rb)))];
        for (let y = py0; y <= py1; y++) {
          for (let x = px0; x <= px1; x++) {
            const ex = x + 0.5 - ax, ey = y + 0.5 - ay;
            const B = 2 * (ra * dr + ex * dx + ey * dy), C = ra * ra - ex * ex - ey * ey;
            let t;
            if (A < -1e-6) {
              const D = B * B - 4 * A * C;
              if (D < 0) continue;
              t = Math.min(1, Math.max(0, -B / (2 * A) + (dz * Math.sqrt(D / (dz * dz - A))) / (-2 * A)));
            } else t = (C >= 0 ? Math.sqrt(C) : -1e9) > (A + B + C >= 0 ? dz + Math.sqrt(A + B + C) : -1e9) ? 0 : 1; // ほぼ見ている向きの棒
            const D = A * t * t + B * t + C;
            if (D < 0) continue;
            const up = Math.sqrt(D), z = az + dz * t + up, i = y * w + x;
            if (z <= depth[i]) continue;
            const r = ra + dr * t;
            put(i, z, tone, ((ex - dx * t) * LIGHT[0] - (ey - dy * t) * LIGHT[1] + up * LIGHT[2]) / r, s.part);
          }
        }
      } else if (s.t === 'ball') {
        const cx = ox + s.c[0] * k, cy = oy - s.c[1] * k, cz = s.c[2] * k, u = s.ax, r = s.r.map((v) => 1 / Math.max(0.8, v * k) ** 2);
        const m = (i, j) => u[0][i] * u[0][j] * r[0] + u[1][i] * u[1][j] * r[1] + u[2][i] * u[2][j] * r[2];
        const m00 = m(0, 0), m11 = m(1, 1), m22 = m(2, 2), m01 = m(0, 1), m02 = m(0, 2), m12 = m(1, 2);
        const [px0, px1] = span(cx, s.ex * k + 1, w), [py0, py1] = span(cy, s.ey * k + 1, h);
        for (let y = py0; y <= py1; y++) {
          for (let x = px0; x <= px1; x++) {
            const ex = x + 0.5 - cx, ey = cy - y - 0.5;
            const B = m02 * ex + m12 * ey, C = m00 * ex * ex + 2 * m01 * ex * ey + m11 * ey * ey - 1;
            const D = B * B - m22 * C;
            if (D < 0) continue;
            const ez = (Math.sqrt(D) - B) / m22, z = cz + ez, i = y * w + x;
            if (z <= depth[i]) continue;
            const nx = m00 * ex + m01 * ey + m02 * ez, ny = m01 * ex + m11 * ey + m12 * ez, nz = m02 * ex + m12 * ey + m22 * ez;
            const l = (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) / Math.hypot(nx, ny, nz);
            if (!s.head) { put(i, z, tone, l, s.part); continue; }
            // 顔：前半分は明るくして、真ん中の線と目の高さの線を入れる
            const loc = (a) => (ex * a[0] + ey * a[1] + ez * a[2]) / k;
            const fx = loc(u[0]), fy = loc(u[1]), fz = loc(u[2]);
            const front = fz > 0.012 && fy < 0.07;
            put(i, z, tone, front ? 1 : l * 0.62, s.part, front);
            if (front && line && (Math.abs(fx) < 0.0055 || Math.abs(fy + 0.018) < 0.0055)) { const j = i * 4; for (let c = 0; c < 3; c++) data[j + c] = tone[2][c]; }
          }
        }
      } else {
        const p = s.pts.map((v) => [ox + v[0] * k, oy - v[1] * k, v[2] * k]);
        const e = sub(p[1], p[0]), f = sub(p[p.length - 1], p[0]);
        let nn = V3.unit(V3.cross(e, f));
        if (Math.abs(nn[2]) < 0.02) continue; // 真横から見た面
        if (nn[2] < 0) nn = V3.scale(nn, -1);
        const l = nn[0] * LIGHT[0] - nn[1] * LIGHT[1] + nn[2] * LIGHT[2];
        const xs = p.map((v) => v[0]), ys = p.map((v) => v[1]);
        const [px0] = span(Math.min(...xs), 0, w), [, px1] = span(Math.max(...xs), 0, w), [py0] = span(Math.min(...ys), 0, h), [, py1] = span(Math.max(...ys), 0, h);
        for (let y = py0; y <= py1; y++) {
          for (let x = px0; x <= px1; x++) {
            let plus = false, minus = false;
            for (let a = 0; a < p.length && !(plus && minus); a++) {
              const A = p[a], B = p[(a + 1) % p.length];
              const c = (B[0] - A[0]) * (y + 0.5 - A[1]) - (B[1] - A[1]) * (x + 0.5 - A[0]);
              if (c > 0) plus = true; else if (c < 0) minus = true;
            }
            if (plus && minus) continue;
            const z = p[0][2] - (nn[0] * (x + 0.5 - p[0][0]) + nn[1] * (y + 0.5 - p[0][1])) / nn[2], i = y * w + x;
            if (z > depth[i]) put(i, z, tone, l, s.part);
          }
        }
      }
    }
    // 輪郭：手前の形と、奥の別の形（か背景）との境目に線を引く
    const seen = { left: 0, right: 0, face: 0 };
    const gap = 0.022 * k, wide = line ? Math.max(1, Math.round(w / 130)) : 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!side[i]) continue;
        if (side[i] === 1) seen.left++; else if (side[i] === 2) seen.right++; else if (side[i] === 3) seen.face++;
        const behind = (j) => own[j] !== own[i] && depth[j] < depth[i] - gap;
        for (let d = 1; d <= wide; d++) {
          if ((x + d < w && behind(i + d)) || (x >= d && behind(i - d)) || (y + d < h && behind(i + d * w)) || (y >= d && behind(i - d * w))) {
            const j = i * 4;
            data[j] = LINE[0]; data[j + 1] = LINE[1]; data[j + 2] = LINE[2];
            break;
          }
        }
      }
    }
    return { w, h, data, seen };
  }

  /** 腕や脚・顔がよく見える方の向き（ふだんはモデルの左前から。右前からの方がずっとよく見えるときだけ変える） */
  function bestYaw(bones, props, yaw = 32) {
    const score = (y) => { const s = paint(bones, { props, w: 48, h: 60, yaw: y, line: false }).seen; return s.left + s.right + Math.min(s.left, s.right) + s.face * 1.5; };
    return score(-yaw) > score(yaw) * 1.1 ? -yaw : yaw;
  }

  /** canvas に描く。yaw を省くと、見やすい向きを選ぶ */
  function draw(canvas, bones, { props = [], air = 0, yaw = null, pitch = 11 } = {}) {
    const { width: w, height: h } = canvas;
    const r = paint(bones, { props, air, w, h, pitch, yaw: yaw === null ? bestYaw(bones, props) : yaw });
    canvas.getContext('2d').putImageData(new ImageData(r.data, w, h), 0, 0);
  }

  return { skeleton, shapesOf, paint, bestYaw, draw, KINDS: Object.keys(PROP) };
})();

if (typeof module !== 'undefined') module.exports = PoseThumb;
