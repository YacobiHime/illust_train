'use strict';
// ポーズの解き方：「足は床のここ、手は腰に、体重は右足」という書き方のポーズ（poses.js）を、
// モデルの骨の長さに合わせて、関節の角度（VRM の正規化したボーン名 → [x, y, z] 度）に直す。
//   ・足の裏は床に着け、ひざは2本の骨の IK で決める
//   ・体重の乗る足の真上に重心が来るように、腰の位置を決める
//   ・手は腰・ひざ・頭などの表面に触れる所へ置き、ひじは自然な向きに曲げる
//   ・腕を上げると肩（鎖骨）も上がり、背骨・首は何か所かに分けて曲げる。手のひねりは前腕と手首に分ける
//   ・下ろした腕が腰や太ももにめり込むときは外へ逃がし、手が届かないときは背中を曲げて届かせる
// three.js は使わない（node のテストと、小さな絵でも同じものを使うため）。figure.js の前に読み込む。
// 四元数・ベクトル・オイラー角の計算もここに置く（pose-import.js・pose-thumb.js も使う）。

const PoseSolve = (() => {
  const RAD = Math.PI / 180;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------- 四元数 [x, y, z, w] ----------
  const Q = {
    id: () => [0, 0, 0, 1],
    mul(a, b) {
      return [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
      ];
    },
    inv: (a) => [-a[0], -a[1], -a[2], a[3]],
    norm(a) {
      const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1;
      return a.map((v) => v / l);
    },
    axis(ax, ang) {
      const s = Math.sin(ang / 2);
      return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)];
    },
    rot(q, v) {
      const p = Q.mul(Q.mul(q, [v[0], v[1], v[2], 0]), Q.inv(q));
      return [p[0], p[1], p[2]];
    },
    angle: (q) => 2 * Math.acos(Math.min(1, Math.abs(q[3]))),
    slerp(a, b, t) {
      let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
      let bb = b;
      if (d < 0) { d = -d; bb = b.map((v) => -v); }
      if (d > 0.9995) return Q.norm(a.map((v, i) => v + (bb[i] - v) * t));
      const th = Math.acos(d), s = Math.sin(th);
      const ka = Math.sin((1 - t) * th) / s, kb = Math.sin(t * th) / s;
      return a.map((v, i) => v * ka + bb[i] * kb);
    },
    /** 3 本の直交する軸（列）を持つ回転行列 → 四元数 */
    fromBasis(x, y, z) {
      const [m11, m12, m13, m21, m22, m23, m31, m32, m33] = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
      const tr = m11 + m22 + m33;
      let q;
      if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); q = [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s]; }
      else if (m11 > m22 && m11 > m33) { const s = 2 * Math.sqrt(1 + m11 - m22 - m33); q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s]; }
      else if (m22 > m33) { const s = 2 * Math.sqrt(1 + m22 - m11 - m33); q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s]; }
      else { const s = 2 * Math.sqrt(1 + m33 - m11 - m22); q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s]; }
      return Q.norm(q);
    },
  };
  // ---------- ベクトル [x, y, z] ----------
  const V3 = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    scale: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: (a) => Math.hypot(a[0], a[1], a[2]),
    unit(a) { const l = V3.len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
    lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
    /** a から、単位ベクトル n の向きの分を引いたもの */
    flat: (a, n) => { const d = a[0] * n[0] + a[1] * n[1] + a[2] * n[2]; return [a[0] - n[0] * d, a[1] - n[1] * d, a[2] - n[2] * d]; },
  };
  const { add, sub, scale, dot, cross, len, unit, lerp, flat } = V3;

  /** 四元数 → オイラー角 'XYZ'（度。three.js と同じ決め方） */
  function toEuler(q) {
    const [x, y, z, w] = q;
    const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w), m13 = 2 * (x * z + y * w);
    const m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - x * w);
    const m32 = 2 * (y * z + x * w), m33 = 1 - 2 * (x * x + y * y);
    const ry = Math.asin(clamp(m13, -1, 1));
    let rx, rz;
    if (Math.abs(m13) < 0.9999999) { rx = Math.atan2(-m23, m33); rz = Math.atan2(-m12, m11); }
    else { rx = Math.atan2(m32, m22); rz = 0; }
    return [rx / RAD, ry / RAD, rz / RAD];
  }
  /** オイラー角 'XYZ'（度）→ 四元数 */
  function fromEuler(r) {
    const [c1, c2, c3] = r.map((v) => Math.cos((v * RAD) / 2));
    const [s1, s2, s3] = r.map((v) => Math.sin((v * RAD) / 2));
    return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
  }
  const rx = (deg) => Q.axis([1, 0, 0], deg * RAD);
  const ry = (deg) => Q.axis([0, 1, 0], deg * RAD);
  const rz = (deg) => Q.axis([0, 0, 1], deg * RAD);
  /** 体の向き [前へ倒す, 左を向く, 左へ傾ける]（度）→ 四元数。先に向きを変えてから、その向きの前へ倒す */
  const turned = ([lean = 0, turn = 0, tilt = 0]) => Q.mul(Q.mul(ry(turn), rx(lean)), rz(-tilt));

  // ---------- 体 ----------
  // 骨のつながり（子 → 親）。指は figure.js で足す
  const PARENT = { hips: null, spine: 'hips', chest: 'spine', upperChest: 'chest', neck: 'upperChest', head: 'neck' };
  // 標準の体：同梱の「素体」の T ポーズでの骨の位置（メートル。+Z が前、モデルの左が +X、床が y = 0）
  const STD = {
    hips: [0, 0.897, 0.004], spine: [0, 0.948, 0.016], chest: [0, 1.057, 0.019], upperChest: [0, 1.161, 0.005], neck: [0, 1.289, -0.032], head: [0, 1.36, -0.024],
  };
  for (const [s, k] of [['left', 1], ['right', -1]]) {
    Object.assign(PARENT, {
      [`${s}Shoulder`]: 'upperChest', [`${s}UpperArm`]: `${s}Shoulder`, [`${s}LowerArm`]: `${s}UpperArm`, [`${s}Hand`]: `${s}LowerArm`,
      [`${s}UpperLeg`]: 'hips', [`${s}LowerLeg`]: `${s}UpperLeg`, [`${s}Foot`]: `${s}LowerLeg`, [`${s}Toes`]: `${s}Foot`,
    });
    Object.assign(STD, {
      [`${s}Shoulder`]: [k * 0.022, 1.264, -0.024], [`${s}UpperArm`]: [k * 0.1, 1.252, -0.024], [`${s}LowerArm`]: [k * 0.313, 1.252, -0.024], [`${s}Hand`]: [k * 0.519, 1.252, -0.024],
      [`${s}UpperLeg`]: [k * 0.075, 0.859, 0], [`${s}LowerLeg`]: [k * 0.075, 0.496, -0.007], [`${s}Foot`]: [k * 0.075, 0.078, -0.032], [`${s}Toes`]: [k * 0.075, 0.021, 0.068],
    });
  }
  const NAMES = Object.keys(PARENT);
  const SIDES = ['L', 'R'];
  const NAME = { L: 'left', R: 'right' };
  const SIGN = { L: 1, R: -1 };
  const other = (sd) => (sd === 'L' ? 'R' : 'L');
  // 背骨全体の曲がりを、3つの骨に分ける割合 [前後, ねじり, 横]（ねじりは胸の方が大きい）
  const SPINE = { spine: [0.38, 0.2, 0.4], chest: [0.36, 0.42, 0.36], upperChest: [0.26, 0.38, 0.24] };
  // 体の部分の重さ（全体を1とする）
  const MASS = { head: 0.081, thorax: 0.216, abdomen: 0.139, pelvis: 0.142, upperArm: 0.028, foreArm: 0.016, hand: 0.006, thigh: 0.1, shin: 0.0465, foot: 0.0145 };
  // 手のどこを、触れる所に置くか（左手。手首からの cm。[指の方へ, 手の甲の方へ, 親指の方へ]）
  const TOUCH = {
    palm: [6, -2.2, 0], // 手のひら
    fingers: [11, -1.2, 0], // 指の腹
    tip: [15.5, -0.6, 1.2], // 人さし指の先
    back: [6, 1.2, 0], // 手の甲
    knuckle: [8, -0.6, 0], // 握った手の指の付け根
    heel: [1.5, -2, 0], // 手のひらの付け根
    thumb: [6, -1.6, 3.4], // 親指の側
    wrist: [0, 0, 0],
    grip: [7.6, -3, 0], // 握った物の軸
    elbow: [-20.6, -3, 0], // ひじ
  };

  // 体の太さ（標準の体、cm）：腰の骨から見た高さ → [横の半分, 前後の半分]。下ろした腕がめり込まないようにするのに使う
  const HIP_X = [[-14, 14.6], [-8, 15], [0, 13.6], [4, 12.6], [8, 11], [12, 9.4], [18, 9]];
  const HIP_Z = [[-14, 7.6], [-8, 7.8], [0, 8.8], [8, 7.6], [18, 7]];
  const THIGH = [8, 5.4]; // 太ももの半径（付け根、ひざ）

  const bodies = new WeakMap();
  /** 骨の位置（T ポーズ）から、長さ・つながり・大きさの比を求める */
  function bodyOf(skel) {
    if (bodies.has(skel)) return bodies.get(skel);
    const has = (n) => Array.isArray(skel[n]);
    const up = (n) => { let p = PARENT[n]; while (p && !has(p)) p = PARENT[p]; return p || null; };
    const off = {}, parent = {};
    for (const n of NAMES) {
      if (!has(n)) continue;
      parent[n] = up(n);
      off[n] = parent[n] ? sub(skel[n], skel[parent[n]]) : skel[n].slice();
    }
    const dist = (a, b) => len(sub(skel[a], skel[b]));
    const legLen = dist('leftUpperLeg', 'leftLowerLeg') + dist('leftLowerLeg', 'leftFoot');
    const armLen = dist('leftUpperArm', 'leftLowerArm') + dist('leftLowerArm', 'leftHand');
    const trunk = dist('hips', 'head');
    // 背骨の無い骨の分は、下の骨にまとめる
    const spine = [];
    for (const n of ['spine', 'chest', 'upperChest']) {
      if (has(n) || !spine.length) spine.push({ n: has(n) ? n : 'hips', w: SPINE[n].slice() });
      else SPINE[n].forEach((v, i) => { spine[spine.length - 1].w[i] += v; });
    }
    const b = {
      has, off, parent, spine: spine.filter((x) => x.n !== 'hips'),
      top: up('leftShoulder'),
      kLeg: legLen / 0.7818, kArm: armLen / 0.419, k: (trunk / 0.4639 + legLen / 0.7818) / 2,
      ankle: Math.max(0.01, skel.leftFoot[1]),
      ball: has('leftToes') ? [0, Math.max(0.005, skel.leftToes[1]), Math.max(0.03, skel.leftToes[2] - skel.leftFoot[2])] : [0, skel.leftFoot[1] * 0.27, skel.leftFoot[1] * 1.28],
    };
    bodies.set(skel, b);
    return b;
  }

  // ---------- 書き方をそろえる ----------
  const DOWN = { a: [0.2, -1, 0.02], b: [0.1, -1, 0.2], roll: 8 }; // 力を抜いて下ろした腕
  const copy = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
  /** 片側だけ書いてあれば、もう片側も同じ形（左右対称）にする */
  const both = (o, d) => {
    const v = o || {};
    return { L: copy(v.L || v.R || d), R: copy(v.R || v.L || d) };
  };
  /** ポーズを、省いた所も埋めた形にする。jitter があれば、触れる所と床に着く所は保ったまま少し動かす */
  function prepare(pose, { jitter = 0, rng = Math.random } = {}) {
    const wob = (amp) => (jitter ? (rng() * 2 - 1) * amp * jitter : 0);
    const S = {
      hips: (pose.hips || [0, 0, 0]).map((v) => v + wob(3)),
      spine: (pose.spine || [0, 0, 0]).map((v) => v + wob(5)),
      look: pose.look ? [pose.look[0] || 0, pose.look[1] || 0, pose.look[2] || 0].map((v) => v + wob(8)) : null,
      head: pose.look ? null : (pose.head || [0, 0, 0]).map((v) => v + wob(7)),
      at: pose.at ? pose.at.slice() : [null, null, null],
      weight: pose.weight, lead: pose.lead || [0, 0], ext: pose.ext || 0.998,
      seat: pose.seat ? (pose.seat === true ? 41 : pose.seat) : 0,
      ground: pose.ground ? (pose.ground === true ? 4.5 : pose.ground) : 0, // 床に座ったときの、股関節の高さ
      leg: both(pose.leg, { at: [9, 0], turn: 8 }),
      arm: both(pose.arm, DOWN),
      hand: pose.hand || 'relax',
    };
    const nudge = (v, amp) => { const u = unit(v); return add(u, [wob(amp), wob(amp), wob(amp)]); };
    for (const sd of SIDES) {
      const g = S.leg[sd], a = S.arm[sd];
      if (g.a) { g.a = nudge(g.a, 0.07); g.b = nudge(g.b, 0.07); }
      else if (g.lay) g.lay = g.lay.map((v) => v + wob(5));
      else if (g.at && !g.on) { g.at = [g.at[0] + wob(1.2), g.at[1] + wob(1.6)]; g.turn = (g.turn || 0) + wob(6); }
      if (a.a) { a.a = nudge(a.a, 0.09); a.b = nudge(a.b, 0.09); }
      else if (a.e) a.e = nudge(a.e, 0.12);
    }
    return S;
  }

  // ---------- 2本の骨 ----------
  /** 根元 R から先 T まで、長さ a・b の2本の骨で届かせる。曲がり角は pole の側へ出す */
  function twoBone(R, T, a, b, pole) {
    const d0 = sub(T, R);
    const reach = len(d0);
    const u = reach > 1e-6 ? scale(d0, 1 / reach) : [0, -1, 0];
    const d = clamp(reach, Math.abs(a - b) + 1e-4, (a + b) * 0.9995);
    let p = flat(pole, u);
    if (len(p) < 1e-5) p = flat(Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1], u);
    p = unit(p);
    const cos = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const mid = add(add(R, scale(u, a * cos)), scale(p, a * Math.sqrt(1 - cos * cos)));
    const end = add(R, scale(u, d));
    return { mid, end, hinge: cross(p, u), miss: Math.max(0, reach - (a + b) * 0.9995) };
  }
  /**
   * 2本の骨の向き da・db から、下の骨の向き db と曲げる軸 hinge を決める。guide は自然に曲がるときの軸。
   * ほとんど伸びた腕や脚では、向きが少しずれただけで曲がる側が裏返る（太ももが半回転ねじれる）ので、guide の側へそろえる
   */
  function bend(da, db, guide) {
    const n = unit(flat(guide, da)), m = cross(n, da), back = dot(db, m); // m：自然に曲がる側
    if (back < 0 && dot(da, db) > 0.93) db = unit(sub(db, scale(m, back * 1.2)));
    const h = cross(da, db);
    return { db, hinge: add(h, scale(n, Math.max(0.06, 0.2 - len(h)))) };
  }
  /** 骨の休みの向き rest と曲げる軸 axis を、dir と hinge に合わせる回転 */
  function orient(rest, axis, dir, hinge) {
    const e0 = unit(rest), h0 = unit(flat(axis, e0)), e = unit(dir), h = unit(flat(hinge, e));
    return Q.mul(Q.fromBasis(e, h, cross(e, h)), Q.inv(Q.fromBasis(e0, h0, cross(e0, h0))));
  }
  /** 向き a を向き b に重ねる、いちばん小さい回転 */
  function swing(a, b) {
    const u = unit(a), v = unit(b), c = cross(u, v), d = dot(u, v);
    if (d < -0.99999) return Q.axis(unit(flat(Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], u)), Math.PI);
    return Q.norm([c[0], c[1], c[2], 1 + d]);
  }
  const line = (pts) => (v) => { // 折れ線の関数（[x, y] の並び）
    if (v <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) if (v <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + ((y1 - y0) * (v - x0)) / (x1 - x0); }
    return pts[pts.length - 1][1];
  };
  // 腕の高さ（度。水平が 0）に合わせて、肩を上げる角度
  const shoulderLift = line([[-90, -4], [-50, -3], [0, 3], [45, 13], [90, 24]]);
  const hipX = line(HIP_X), hipZ = line(HIP_Z);

  // ---------- 解く ----------
  /**
   * ポーズを解く。
   * 返すもの：{ bones（関節の角度）, hands（手の形）, support（腰から見た、重心の真下の [x, z]。メートル）, props（小物）, P（骨の位置）, check（テストと確認用） }
   */
  function solve(pose, skel = STD, opt = {}) {
    const B = bodyOf(skel), S = prepare(pose, opt);
    const cm = 0.01 * B.k, cmL = 0.01 * B.kLeg;
    const W = {}, P = {}; // 骨の世界での向きと位置
    const check = { miss: {}, knee: {}, elbow: {}, wrist: {}, ankle: {} };

    // 1. 体の軸（腰 → 背骨 → 首 → 頭）
    let stoop = Q.id(); // 手が届くように、背骨に足す曲げ（世界で見た回転）
    let top = null;
    function solveTorso() {
      W.hips = turned(S.hips);
      let w = W.hips, t = 0;
      for (const { n, w: [bend, twist, side] } of B.spine) {
        w = Q.mul(w, turned([S.spine[0] * bend, S.spine[1] * twist, S.spine[2] * side]));
        t += 1 / B.spine.length;
        W[n] = Q.mul(Q.slerp(Q.id(), stoop, t), w);
      }
      top = W[B.top];
      const face = S.look ? turned([-S.look[1], S.look[0], S.look[2]]) : Q.mul(top, turned(S.head));
      const turnOfHead = Q.mul(Q.inv(top), face);
      check.neck = Q.angle(turnOfHead) / RAD;
      if (B.has('neck')) W.neck = Q.mul(top, Q.slerp(Q.id(), turnOfHead, 0.45));
      W.head = face;
    }
    solveTorso();

    // 2. 床に着く足：足首の位置と足の向き（腰の位置によらない）
    const foot = {};
    for (const sd of SIDES) {
      const g = S.leg[sd];
      if (!g.at || g.on) continue;
      const yaw = ry(SIGN[sd] * (g.turn || 0)), heel = g.heel || 0;
      const base = [SIGN[sd] * g.at[0] * cmL, (g.y || 0) * cmL, g.at[1] * cmL];
      const piv = heel >= 0 ? B.ball : [0, 0, -0.045 * B.kLeg]; // かかとを上げるときは足指の付け根、つま先を上げるときはかかとが支え
      const q = Q.mul(yaw, Q.mul(rx(heel), rz(-SIGN[sd] * (g.edge || 0))));
      foot[sd] = {
        q, yaw: SIGN[sd] * (g.turn || 0), toes: rx(heel > 0 ? -heel : 0),
        ankle: add(add(base, Q.rot(yaw, piv)), Q.rot(q, sub([0, B.ankle, 0], piv))),
        center: add(base, Q.rot(yaw, [0, 0, (heel > 12 ? 0.095 : heel < -8 ? -0.03 : 0.045) * B.kLeg])), // 体重を受ける所
      };
    }

    // 3. 腰の位置（まず仮に置き、重心が支える所の上に来るまで少しずつずらす）
    const planted = SIDES.filter((sd) => foot[sd]);
    let goal = null;
    if (planted.length && !S.seat && !S.ground) {
      const t = S.weight === 'L' ? 0 : S.weight === 'R' ? 1 : S.weight ?? 0.5;
      const c = planted.length === 2 ? lerp(foot.L.center, foot.R.center, t) : foot[planted[0]].center;
      goal = add(c, [S.lead[0] * cmL, 0, S.lead[1] * cmL]);
    }
    const balance = goal && S.at[0] === null && S.at[2] === null && S.weight !== null;
    const hipAt = [S.at[0] === null ? (goal ? goal[0] : 0) : S.at[0] * cmL, 0, S.at[2] === null ? (goal ? goal[2] : 0) : S.at[2] * cmL];
    const hipJoint = (sd) => Q.rot(W.hips, B.off[`${NAME[sd]}UpperLeg`]);
    const boneLen = (n) => len(B.off[n]);
    const legLen = (sd) => boneLen(`${NAME[sd]}LowerLeg`) + boneLen(`${NAME[sd]}Foot`);
    /** 腰の高さ：いちばん伸びる脚が、決めた長さ（ext）まで伸びる高さ */
    function hipHeight() {
      if (S.at[1] !== null) return S.at[1] * cmL;
      if (S.seat) return (S.seat + 7) * cmL - Math.min(hipJoint('L')[1], hipJoint('R')[1]);
      if (S.ground) return S.ground * cmL - Math.min(hipJoint('L')[1], hipJoint('R')[1]);
      if (!planted.length) return skel.hips[1];
      return Math.min(...planted.map((sd) => {
        const j = hipJoint(sd), A = foot[sd].ankle;
        const l = legLen(sd) * (S.leg[sd].ext || S.ext);
        const r = Math.hypot(hipAt[0] + j[0] - A[0], hipAt[2] + j[2] - A[2]);
        return A[1] + Math.sqrt(Math.max(0.01, l * l - r * r)) - j[1];
      }));
    }

    /** 触れる相手の、基準の点と向き。x は、その腕・脚の側（外）が ＋ */
    function anchor(name, sd) {
      const own = NAME[sd], opp = NAME[other(sd)];
      const s = /2$/.test(name) ? opp : own;
      switch (name.replace(/2$/, '')) {
        case 'hips': return { o: P.hips, q: W.hips };
        case 'waist': return { o: P.spine || P.hips, q: W.spine || W.hips };
        case 'chest': return { o: P[B.top], q: top };
        case 'head': return { o: P.head, q: W.head };
        case 'thigh': return { o: P[`${s}LowerLeg`], q: W[`${s}UpperLeg`] }; // ひざが基準、+Y が太ももの付け根の方
        case 'knee': return { o: P[`${s}LowerLeg`], q: ry(S.hips[1]) }; // ひざが基準、向きは床に合わせる（+Y が上、+Z が体の前）
        case 'shin': return { o: P[`${s}LowerLeg`], q: W[`${s}LowerLeg`] };
        case 'foot': return { o: P[`${s}Foot`], q: W[`${s}Foot`] };
        case 'arm': return { o: P[`${s}LowerArm`], q: W[`${s}UpperArm`] };
        case 'elbow': return { o: P[`${s}LowerArm`], q: top }; // ひじが基準、向きは胸に合わせる
        case 'fore': return { o: P[`${s}LowerArm`], q: W[`${s}LowerArm`] };
        case 'hand': return { o: P[`${s}Hand`], q: W[`${s}Hand`] };
        case 'floor': return { o: [P.hips[0], 0, P.hips[2]], q: ry(S.hips[1]) }; // 腰の真下の床
        default: return { o: [0, 0, 0], q: Q.id() };
      }
    }
    const inFrame = (name) => (name === 'world' ? Q.id() : name === 'hips' ? W.hips : name === 'floor' ? ry(S.hips[1]) : name === 'head' ? W.head : top);
    const outward = (v, sd) => [v[0] * SIGN[sd], v[1], v[2]];

    function solveLeg(sd) {
      const s = NAME[sd], g = S.leg[sd];
      const [U, L, F, T] = ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'].map((x) => s + x);
      const H = add(P.hips, hipJoint(sd));
      const a = boneLen(L), b = boneLen(F);
      P[U] = H;
      let hinge;
      if (g.a || g.lay) {
        const f = g.lay || g.in === 'world' ? Q.id() : W.hips;
        let da, db;
        if (g.lay) { // 床に寝かせた脚：太ももとすねの向き（上から見て、外へ何度か）だけ決めて、ひざと足首が床に着く高さに
          const toward = (from, y, l, deg) => {
            const dy = clamp((y * cmL - from[1]) / l, -0.999, 0.999), h = Math.sqrt(1 - dy * dy), t = (S.hips[1] + SIGN[sd] * deg) * RAD;
            return [Math.sin(t) * h, dy, Math.cos(t) * h];
          };
          da = toward(H, g.knee ?? 5, a, g.lay[0]);
          P[L] = add(H, scale(da, a));
          db = toward(P[L], g.ankle ?? 4.5, b, g.lay[1]);
        } else {
          da = unit(Q.rot(f, outward(g.a, sd)));
          db = unit(Q.rot(f, outward(g.b, sd)));
          P[L] = add(H, scale(da, a));
        }
        // のびきったときのひざの向き。決めていなければ、付け根をねじらずに振り上げたときの向き
        const n = g.lay || Array.isArray(g.knee) ? cross(Q.rot(f, outward(g.lay ? [0.1, 1, 0] : g.knee, sd)), da) : Q.rot(Q.mul(swing(Q.rot(W.hips, B.off[L]), da), W.hips), [1, 0, 0]);
        ({ db, hinge } = bend(da, db, n));
        P[F] = add(P[L], scale(db, b));
      } else {
        let A, pole;
        if (g.on) {
          const an = anchor(g.on, sd);
          A = add(an.o, Q.rot(an.q, scale(outward(g.at, sd), cm)));
          pole = Q.rot(W.hips, outward(g.knee || [0.2, 0.3, 1], sd));
        } else {
          A = foot[sd].ankle;
          if (Array.isArray(g.knee)) pole = outward(g.knee, sd);
          else { // ひざは、つま先と腰の向きの間へ（knee は外へ開く角度）
            const y = (foot[sd].yaw * 0.65 + S.hips[1] * 0.35 + SIGN[sd] * (g.knee || 0)) * RAD;
            pole = [Math.sin(y), 0.35, Math.cos(y)];
          }
        }
        const r = twoBone(H, A, a, b, pole);
        P[L] = r.mid;
        P[F] = r.end;
        hinge = r.hinge;
        check.miss[s + 'Leg'] = r.miss;
      }
      W[U] = orient(B.off[L], [1, 0, 0], sub(P[L], H), hinge);
      W[L] = orient(B.off[F], [1, 0, 0], sub(P[F], P[L]), hinge);
      if (foot[sd]) W[F] = foot[sd].q;
      else if (g.flat) W[F] = Q.mul(ry(S.hips[1] + SIGN[sd] * (g.turn || 0)), rx(g.foot || 0)); // 床と平行な足
      else W[F] = Q.mul(W[L], Q.mul(ry(SIGN[sd] * (g.turn || 0)), rx(g.foot ?? 20)));
      W[T] = Q.mul(W[F], foot[sd] ? foot[sd].toes : rx(-(g.toes || 0)));
      P[T] = add(P[F], Q.rot(W[F], B.off[T] || sub(B.ball, [0, B.ankle, 0])));
      check.knee[sd] = Math.acos(clamp(dot(unit(sub(P[L], H)), unit(sub(P[F], P[L]))), -1, 1)) / RAD;
      check.ankle[sd] = Q.angle(Q.mul(Q.inv(W[L]), W[F])) / RAD;
    }

    /** 点 p（半径 r cm の手や前腕）が、腰や太ももにどれだけめり込んでいるか（メートル） */
    function buried(p, r) {
      const q = scale(Q.rot(Q.inv(W.hips), sub(p, P.hips)), 1 / cm);
      let deep = 0;
      if (q[1] > -14 && q[1] < 18) {
        const x = hipX(q[1]) + r, e = Math.hypot(q[0] / x, q[2] / (hipZ(q[1]) + r));
        deep = Math.max(0, (1 - e) * x * cm);
      }
      for (const s of ['left', 'right']) {
        const h = P[`${s}UpperLeg`], v = sub(P[`${s}LowerLeg`], h);
        const t = clamp(dot(sub(p, h), v) / dot(v, v), 0, 1);
        deep = Math.max(deep, (THIGH[0] + (THIGH[1] - THIGH[0]) * t + r) * cmL - len(sub(p, add(h, scale(v, t)))));
      }
      return deep;
    }

    function solveArm(sd) {
      const s = NAME[sd], k = SIGN[sd], A = S.arm[sd];
      const [C, U, L, H] = ['Shoulder', 'UpperArm', 'LowerArm', 'Hand'].map((x) => s + x);
      const a = boneLen(L), b = boneLen(H);
      const frame = inFrame(A.in);
      const an = A.on ? anchor(A.on, sd) : null;
      const target = an ? add(an.o, Q.rot(an.q, scale(outward(A.at, sd), cm))) : null;
      const root = add(P[B.parent[C] || B.top], Q.rot(top, B.off[C] || [0, 0, 0]));
      const place = (qs) => add(root, Q.rot(qs, B.off[U]));

      // 肩（鎖骨）：腕の向きに合わせて、上げ下げと前後
      const toArm = unit(Q.rot(Q.inv(top), an ? sub(target, place(top)) : Q.rot(frame, outward(A.a, sd))));
      const [lift = 0, fwd = 0] = A.shoulder || [];
      const up = shoulderLift(Math.asin(clamp(toArm[1], -1, 1)) / RAD) + lift;
      const front = 14 * Math.max(0, toArm[2]) - 10 * Math.max(0, -toArm[2]) + 10 * Math.max(0, -toArm[0] * k) + fwd;
      const qs = B.has(C) ? Q.mul(top, Q.mul(ry(-k * front), rz(k * up))) : top;
      W[C] = qs;
      P[C] = root;
      const R = place(qs);
      P[U] = R;

      const pole = Q.rot(top, outward(A.e || (toArm[1] > 0.55 ? [1, -0.1, -0.1] : [0.5, -0.7, -0.6]), sd)); // ひじの向き
      const rest = [k, 0, 0], axis = [0, -k, 0];
      const byDir = (fingers, palm) => { // 指の向きと手のひらの向き → 手の回転
        const f = unit(fingers), n = unit(flat(palm, f));
        return Q.mul(Q.fromBasis(f, n, cross(f, n)), Q.inv(Q.fromBasis(rest, [0, -1, 0], cross(rest, [0, -1, 0]))));
      };
      const free = (wl) => { // 手の向きを決めないとき：前腕からの、ひねりと手首の曲げ
        const [flex = 6, side = 0] = A.wrist || [];
        return Q.mul(Q.mul(wl, rx(A.roll || 0)), Q.mul(rz(-k * flex), ry(-k * side)));
      };
      const local = (v) => Q.rot(an ? an.q : frame, outward(v, sd));
      const aimed = (q, f) => Q.mul(swing(Q.rot(q, rest), f), q); // 手の向きはそのままに、指だけ f へ向ける
      let elbow, wrist, hinge, hand;
      const settle = () => {
        W[U] = orient(rest, axis, sub(elbow, R), hinge);
        W[L] = orient(rest, axis, sub(wrist, elbow), hinge);
      };
      if (!an) {
        let da = unit(Q.rot(frame, outward(A.a, sd))), db = unit(Q.rot(frame, outward(A.b, sd)));
        const out = Q.rot(W.hips, [k, 0, 0]);
        const curled = /^(hold|fist|point|pinch)$/.test(A.hand || S.hand);
        const thick = cm * (B.kArm / B.k);
        for (let i = 0; ; i++) {
          ({ db, hinge } = bend(da, db, cross(pole, da)));
          elbow = add(R, scale(da, a));
          wrist = add(elbow, scale(db, b));
          settle();
          hand = A.f && A.p ? byDir(local(A.f), local(A.p)) : A.f ? aimed(free(W[L]), local(A.f)) : free(W[L]);
          if (i === 8) break;
          // 前腕・手首・手のひら・指先が体に入っていたら、肩から外へ開く
          const at = (x, y) => add(wrist, Q.rot(hand, [x * k * thick, y * thick, 0]));
          let turn = 0;
          for (const [q, r] of [[lerp(elbow, wrist, 0.4), 2.5], [lerp(elbow, wrist, 0.8), 1.9], [at(6, -1.5), 1.6], curled ? [at(9, -4.5), 1.6] : [at(14, -3), 1]]) {
            const deep = buried(q, r);
            if (deep > 0.001) turn = Math.max(turn, deep / Math.max(0.1, len(sub(q, R))));
          }
          if (!turn) break;
          const open = (d) => Q.rot(Q.axis(unit(cross(d, out)), turn), d);
          da = unit(open(da)); db = unit(open(db));
        }
      } else {
        const touch = TOUCH[A.touch || 'palm'];
        const grip = scale([touch[0] * k, touch[1], touch[2]], cm * (B.kArm / B.k));
        let fdir = A.f ? local(A.f) : sub(target, R);
        for (let i = 0; i < 6; i++) {
          if (A.p) hand = byDir(fdir, local(A.p));
          else if (i === 0) hand = byDir(fdir, [0, -1, 0]);
          else hand = A.f ? aimed(free(W[L]), local(A.f)) : free(W[L]);
          const wristGoal = sub(target, Q.rot(hand, grip));
          const r = twoBone(R, wristGoal, a, b, pole);
          elbow = r.mid; wrist = r.end; hinge = r.hinge;
          check.miss[s + 'Arm'] = r.miss;
          short[sd] = r.miss > 0.002 && !/^(chest|head|arm|elbow|fore|hand)/.test(A.on) ? { from: R, to: unit(sub(wristGoal, R)), miss: r.miss } : null;
          settle();
          if (!A.f) fdir = sub(wrist, elbow);
          if (A.f && A.p) break;
        }
      }
      P[L] = elbow;
      P[H] = wrist;
      // 手のひねり（前腕の軸まわり）は、半分あまりを前腕で、残りを手首で受ける
      const rel = Q.mul(Q.inv(W[L]), hand);
      let tw = (2 * Math.atan2(rel[0], rel[3])) / RAD;
      if (tw > 180) tw -= 360; else if (tw < -180) tw += 360;
      W[L] = Q.mul(W[L], rx(clamp(tw * 0.6, -80, 80)));
      W[H] = hand;
      const wr = Q.mul(Q.inv(W[L]), hand);
      check.wrist[sd] = Math.acos(clamp(Q.rot(wr, rest)[0] * k, -1, 1)) / RAD;
      check.twist = Object.assign(check.twist || {}, { [sd]: tw });
      check.elbow[sd] = Math.acos(clamp(dot(unit(sub(elbow, R)), unit(sub(wrist, elbow))), -1, 1)) / RAD;
    }

    function centerOfMass() {
      let x = 0, z = 0, y = 0;
      const put = (p, m) => { x += p[0] * m; y += p[1] * m; z += p[2] * m; };
      put(add(P.head, Q.rot(W.head, [0, 0.09 * B.k, 0])), MASS.head);
      const chest = P[B.top], belly = P.spine || P.hips;
      put(lerp(chest, P.neck || P.head, 0.3), MASS.thorax);
      put(lerp(belly, chest, 0.4), MASS.abdomen);
      put(P.hips, MASS.pelvis);
      for (const sd of SIDES) {
        const s = NAME[sd];
        put(lerp(P[`${s}UpperArm`], P[`${s}LowerArm`], 0.44), MASS.upperArm);
        put(lerp(P[`${s}LowerArm`], P[`${s}Hand`], 0.43), MASS.foreArm);
        put(add(P[`${s}Hand`], Q.rot(W[`${s}Hand`], [SIGN[sd] * 0.06 * B.k, 0, 0])), MASS.hand);
        put(lerp(P[`${s}UpperLeg`], P[`${s}LowerLeg`], 0.43), MASS.thigh);
        put(lerp(P[`${s}LowerLeg`], P[`${s}Foot`], 0.43), MASS.shin);
        put(lerp(P[`${s}Foot`], P[`${s}Toes`], 0.5), MASS.foot);
      }
      return [x, y, z];
    }

    const short = { L: null, R: null }; // 手が届いていない腕
    for (let i = 0; i < 24; i++) {
      hipAt[1] = hipHeight();
      P.hips = hipAt.slice();
      for (const b of ['spine', 'chest', 'upperChest', 'neck', 'head']) if (B.has(b)) P[b] = add(P[B.parent[b]], Q.rot(W[B.parent[b]], B.off[b]));
      const free = SIDES.filter((sd) => S.leg[sd].on && /2$/.test(S.leg[sd].on)); // もう片方の脚に乗せる脚は後で
      for (const sd of SIDES.filter((x) => !free.includes(x)).concat(free)) solveLeg(sd);
      const after = SIDES.filter((sd) => S.arm[sd].on && /^(arm|elbow|fore|hand)2$/.test(S.arm[sd].on)); // もう片方の腕に触れる腕は後で
      for (const sd of SIDES.filter((x) => !after.includes(x)).concat(after)) solveArm(sd);
      const c = centerOfMass();
      check.com = c;
      // 手が届かないときは、肩がその分だけ近づくように背中を曲げる
      const need = SIDES.map((sd) => short[sd]).filter(Boolean);
      const more = i < 16 && need.length > 0;
      if (more) {
        const pivot = P.spine || P.hips;
        let r = [0, 0, 0];
        for (const { from, to, miss } of need) {
          const v = sub(from, pivot);
          r = add(r, scale(cross(v, to), miss / dot(v, v) / need.length));
        }
        const next = Q.norm(Q.mul(Q.axis(unit(r), Math.min(0.2, len(r))), stoop));
        if (Q.angle(next) < 45 * RAD) stoop = next;
        solveTorso();
      }
      const dx = balance ? goal[0] - c[0] : 0, dz = balance ? goal[2] - c[2] : 0;
      if (!more && Math.hypot(dx, dz) < 0.0004) break;
      hipAt[0] += dx * 1.1;
      hipAt[2] += dz * 1.1;
    }
    check.goal = goal;
    check.stoop = Q.angle(stoop) / RAD;

    // 4. 小物の位置と向き（+Y が物の縦の軸、+Z が物の正面。メートル）。
    //    床に置く物は腰の真下の床から、手に持つ物は持つ手から見て書く（ポーズを直したとき、手に付いて動くように）
    const things = (pose.props || []).slice();
    if (S.seat) things.unshift({ kind: 'chair', on: 'floor', at: [0, 0, 6], size: [42, S.seat, 40] });
    const props = things.map((g) => {
      const gripOf = (sd, grip = TOUCH.grip) => add(P[`${NAME[sd]}Hand`], Q.rot(W[`${NAME[sd]}Hand`], scale([grip[0] * SIGN[sd], grip[1], grip[2]], cm * (B.kArm / B.k))));
      const inHand = (sd, p) => Q.rot(Q.inv(W[`${NAME[sd]}Hand`]), sub(p, P[`${NAME[sd]}Hand`]));
      const by = g.at === 'LR' ? 'R' : g.at === 'L' || g.at === 'R' ? g.at : null; // 持つ手（両手なら右）
      let o, q;
      if (by) {
        o = g.at === 'LR' ? lerp(gripOf('L', g.grip), gripOf('R', g.grip), 0.5) : gripOf(by, g.grip);
        q = g.in === 'hand' ? W[`${NAME[by]}Hand`] : inFrame(g.in || 'world');
      } else {
        const an = anchor(g.on || 'floor', 'L');
        o = add(an.o, Q.rot(an.q, scale(g.at, cmL)));
        q = an.q;
      }
      const y = unit(g.up || [0, 1, 0]), z = unit(flat(g.front || (Math.abs(y[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]), y));
      q = Q.mul(q, Q.fromBasis(cross(y, z), y, z));
      if (g.off) o = add(o, Q.rot(q, scale(g.off, cm)));
      if (!by) return { kind: g.kind, size: g.size || null, scale: B.kLeg, hand: null, at: [o[0] - P.hips[0], o[1], o[2] - P.hips[2]], q };
      return {
        kind: g.kind, size: g.size || null, scale: B.k, hand: NAME[by], at: inHand(by, o), q: Q.mul(Q.inv(W[`${NAME[by]}Hand`]), q),
        ...(g.to ? { toHand: NAME[g.to], to: inHand(g.to, gripOf(g.to, g.toGrip)) } : {}),
      };
    });

    // 5. 世界での向き → 親からの角度
    const bones = {};
    for (const n of NAMES) {
      if (!B.has(n) || !W[n]) continue;
      const p = B.parent[n];
      const q = p ? Q.mul(Q.inv(W[p]), W[n]) : W[n];
      if (Q.angle(q) > 0.05 * RAD) bones[n] = toEuler(q).map((v) => Math.round(v * 10) / 10 || 0);
    }
    const sup = check.com;
    return {
      bones,
      hands: { L: S.arm.L.hand || S.hand, R: S.arm.R.hand || S.hand },
      support: [sup[0] - P.hips[0], sup[2] - P.hips[2]],
      props,
      P, W, check,
    };
  }

  return { Q, V3, toEuler, fromEuler, PARENT, STD, NAMES, DOWN, TOUCH, bodyOf, solve };
})();

if (typeof module !== 'undefined') module.exports = PoseSolve;
