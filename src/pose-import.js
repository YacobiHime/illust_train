'use strict';
// ポーズのファイル（MMD の VPD・VRM の VRMA）を、このアプリのポーズ（VRM のボーン名 → [x,y,z] 度）に直す。
// 直したポーズは、どのモデル（素体・VRM・PMX）にも当てられ、「ポーズを作る」で動かしたり保存したりできる。
// ファイルの中身は読むだけ。three.js は使わない（node のテストでも動かせるように）。figure.js（Figure）の後に読み込む。
//
// 向き：モデルは +Z を向き、モデルの左は +X、上は +Y（右手系）。MMD は左手系なので Z を反転して読む。
// MMD のモデルは腕を約 35° 下げた形（A ポーズ）が基準なので、腕から先の回転はその分を直して T ポーズ基準にする。
// 脚を「足ＩＫ」の位置で決めているポーズは、標準的な脚の長さで 2 本の骨の IK を解いて、太もも・ひざ・足首の回転にする。

const PoseImport = (() => {
  const DEG = 180 / Math.PI;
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
  const V3 = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    scale: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: (a) => Math.hypot(a[0], a[1], a[2]),
    unit(a) { const l = V3.len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  };

  /** 四元数 → オイラー角 'XYZ'（度。three.js と同じ決め方） */
  function toEuler(q) {
    const [x, y, z, w] = q;
    const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w), m13 = 2 * (x * z + y * w);
    const m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - x * w);
    const m32 = 2 * (y * z + x * w), m33 = 1 - 2 * (x * x + y * y);
    const ry = Math.asin(Math.max(-1, Math.min(1, m13)));
    let rx, rz;
    if (Math.abs(m13) < 0.9999999) { rx = Math.atan2(-m23, m33); rz = Math.atan2(-m12, m11); }
    else { rx = Math.atan2(m32, m22); rz = 0; }
    return [rx * DEG, ry * DEG, rz * DEG];
  }
  /** オイラー角 'XYZ'（度）→ 四元数 */
  function fromEuler(r) {
    const [c1, c2, c3] = r.map((v) => Math.cos(v / DEG / 2));
    const [s1, s2, s3] = r.map((v) => Math.sin(v / DEG / 2));
    return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
  }
  const round1 = (v) => Math.round(v * 10) / 10 || 0;
  const toBones = (qs) => {
    const out = {};
    for (const [k, q] of Object.entries(qs)) if (Q.angle(q) > 0.05 / DEG) out[k] = toEuler(q).map(round1);
    return Figure.cleanBones(out);
  };

  // ---------- VPD ----------
  const FW = { 0: '０', 1: '１', 2: '２', 3: '３', 4: '４', 5: '５', 6: '６', 7: '７', 8: '８', 9: '９' };
  /** ボーン名の書き方のゆれ（半角の数字・IK）をそろえる */
  const normName = (n) => String(n).trim().replace(/[0-9]/g, (d) => FW[d]).replace(/IK/g, 'ＩＫ').replace(/Ｐ/g, 'P');

  /**
   * VPD の文字（Shift_JIS は読む側で直しておく）→ { model, bones: { 名前: { t: [x,y,z], q: [x,y,z,w] } } }。
   * 右手系に直してある（Z と、回転の x・y を反転）
   */
  function parseVpd(text) {
    const s = String(text).replace(/\r/g, '');
    if (!/^\s*Vocaloid Pose Data file/.test(s)) throw new Error('VPD のファイルではありません');
    const model = ((s.match(/\n\s*([^\n;]*?)\s*;/) || [])[1] || '').replace(/\.osm$/i, '');
    const num = '([-+\\d.eE]+)';
    const re = new RegExp(`Bone\\d+\\s*\\{([^\\n]*)\\n\\s*${num}\\s*,\\s*${num}\\s*,\\s*${num}\\s*;[^\\n]*\\n\\s*${num}\\s*,\\s*${num}\\s*,\\s*${num}\\s*,\\s*${num}\\s*;`, 'g');
    const bones = {};
    for (const m of s.matchAll(re)) {
      const v = m.slice(2).map(Number);
      if (!v.every(Number.isFinite)) continue;
      bones[normName(m[1])] = { t: [v[0], v[1], -v[2]], q: Q.norm([-v[3], -v[4], v[5], v[6]]) };
    }
    if (!Object.keys(bones).length) throw new Error('VPD の中にボーンがありません');
    return { model, bones };
  }

  // 標準的な MMD モデルの形（MMD の 1 = 約 8cm。右手系・+Z が前）
  const STD = {
    hip: [0, 12.6, 0], // 脚の付け根の高さ（腰の回転の中心）
    legX: 1.0, // 脚の付け根の左右の位置
    ankle: [0.8, 1.4, -0.3], // 足首（＝足ＩＫ）の休みの位置（左。右は x を反転）
    thigh: 5.5, shin: 5.6, // 太もも・すねの長さ
    armDown: 35, // 休みの形で腕を下げている角度（度）
  };
  const SIDES = [['left', '左', 1], ['right', '右', -1]];
  const FINGER_MMD = { Thumb: ['親指', ['０', '１', '２']], Index: ['人指', ['１', '２', '３']], Middle: ['中指', ['１', '２', '３']], Ring: ['薬指', ['１', '２', '３']], Little: ['小指', ['１', '２', '３']] };
  const FINGER_PARTS = { Thumb: ['Metacarpal', 'Proximal', 'Distal'] };
  const partsOf = (f) => FINGER_PARTS[f] || ['Proximal', 'Intermediate', 'Distal'];
  const FINGER_JP = new Set();
  for (const [, j] of SIDES) for (const [jp, nums] of Object.values(FINGER_MMD)) for (const n of nums) FINGER_JP.add(j + jp + n);

  /**
   * VPD → このアプリのポーズ。
   * 返すもの：{ kind: 'body' | 'hand', bones, sides: ['left'...]（手だけのとき、入っている手）, ik: { left, right }（IK で脚を決めたか） }
   */
  function vpdToPose(vpd) {
    const B = vpd.bones;
    const q = (n) => (B[n] ? B[n].q : Q.id());
    const t = (n) => (B[n] ? B[n].t : [0, 0, 0]);
    const moved = (n) => B[n] && (Q.angle(B[n].q) > 0.2 / DEG || V3.len(B[n].t) > 0.01);
    const names = Object.keys(B).filter(moved);
    const handOnly = names.length > 0 && names.every((n) => FINGER_JP.has(n));
    const out = {};
    const ik = { left: false, right: false };

    if (!handOnly) {
      const H0 = [q('センター'), q('グルーブ'), q('腰'), q('下半身')].reduce(Q.mul);
      const all = q('全ての親');
      out.hips = Q.mul(all, H0);
      out.spine = Q.mul(Q.inv(q('下半身')), q('上半身'));
      if (B['上半身２']) out.chest = q('上半身２');
      if (B['上半身３']) out.upperChest = q('上半身３');
      out.neck = q('首');
      out.head = q('頭');
      const shift = V3.add(V3.add(t('センター'), t('グルーブ')), t('腰'));
      for (const [s, j, k] of SIDES) {
        out[`${s}Shoulder`] = Q.mul(q(`${j}肩P`), q(`${j}肩`));
        // 腕から先は A ポーズ基準 → T ポーズ基準（腕を水平に上げる回転 R で直す）
        const R = Q.axis([0, 0, 1], (k * STD.armDown) / DEG);
        const Ri = Q.inv(R);
        out[`${s}UpperArm`] = Q.mul(Q.mul(q(`${j}腕`), q(`${j}腕捩`)), Ri);
        out[`${s}LowerArm`] = Q.mul(Q.mul(R, Q.mul(q(`${j}ひじ`), q(`${j}手捩`))), Ri);
        out[`${s}Hand`] = Q.mul(Q.mul(R, q(`${j}手首`)), Ri);
        fingers(out, s, j, q, R, Ri);
        // 脚
        const leg = legPose(H0, shift, k, q(`${j}足`), q(`${j}ひざ`), B[`${j}足ＩＫ`]);
        ik[s] = leg.ik;
        out[`${s}UpperLeg`] = leg.upper;
        out[`${s}LowerLeg`] = leg.lower;
        out[`${s}Foot`] = leg.ik ? leg.foot : q(`${j}足首`);
        out[`${s}Toes`] = q(`${j}つま先`);
      }
      return { kind: 'body', bones: toBones(out), sides: [], ik };
    }

    const sides = [];
    for (const [s, j, k] of SIDES) {
      if (!names.some((n) => n.startsWith(j))) continue;
      sides.push(s);
      const R = Q.axis([0, 0, 1], (k * STD.armDown) / DEG);
      fingers(out, s, j, q, R, Q.inv(R));
    }
    return { kind: 'hand', bones: toBones(out), sides, ik };
  }

  function fingers(out, s, j, q, R, Ri) {
    for (const [f, [jp, nums]] of Object.entries(FINGER_MMD)) {
      partsOf(f).forEach((part, i) => { out[`${s}${f}${part}`] = Q.mul(Q.mul(R, q(`${j}${jp}${nums[i]}`)), Ri); });
    }
  }

  /**
   * 片脚の回転。足ＩＫ が動いていて、太もも・ひざの回転だけでは足首がそこへ届かないときは、IK を解く。
   * H0：下半身までの回転、shift：センターなどの移動、k：左 1・右 -1
   */
  function legPose(H0, shift, k, qUp, qKnee, ikBone) {
    const a = STD.thigh, b = STD.shin;
    const root = V3.add(V3.add(STD.hip, shift), Q.rot(H0, [k * STD.legX, 0, 0]));
    const fk = { ik: false, upper: qUp, lower: qKnee, foot: null };
    if (!ikBone || (V3.len(ikBone.t) < 0.05 && Q.angle(ikBone.q) < 1 / DEG)) return fk;
    const ankleRest = [k * STD.ankle[0], STD.ankle[1], STD.ankle[2]];
    const target = V3.add(ankleRest, ikBone.t);
    // 太もも・ひざの回転のまま（FK）で、足首がどこに来るか
    const W = Q.mul(H0, qUp);
    const fkAnkle = V3.add(root, Q.rot(W, V3.add([0, -a, 0], Q.rot(qKnee, [0, -b, 0]))));
    if (V3.len(V3.sub(fkAnkle, target)) < 0.6) return fk;

    const d = V3.sub(target, root);
    const dist = Math.max(Math.abs(a - b) + 1e-3, Math.min(a + b - 1e-3, V3.len(d)));
    const inner = Math.acos(Math.max(-1, Math.min(1, (a * a + b * b - dist * dist) / (2 * a * b))));
    const K = Q.axis([1, 0, 0], Math.PI - inner); // ひざは前に出る（すねが後ろへ）
    const e = V3.unit(V3.add([0, -a, 0], Q.rot(K, [0, -b, 0])));
    const dir = V3.unit(d);
    // ひざの曲がる向きは、ファイルの太ももの回転（脚を組む・ひねるなど）に合わせる
    let hx = Q.rot(W, [1, 0, 0]);
    hx = V3.sub(hx, V3.scale(dir, V3.dot(hx, dir)));
    if (V3.len(hx) < 1e-4) hx = [1, 0, 0];
    hx = V3.unit(hx);
    const from = Q.fromBasis(e, [1, 0, 0], V3.cross(e, [1, 0, 0]));
    const to = Q.fromBasis(dir, hx, V3.cross(dir, hx));
    const Wt = Q.mul(to, Q.inv(from));
    const footWorld = ikBone.q; // 足の向きは足ＩＫ の回転のまま
    return { ik: true, upper: Q.mul(Q.inv(H0), Wt), lower: K, foot: Q.mul(Q.inv(Q.mul(Wt, K)), footWorld) };
  }

  // ---------- VRMA（VRM のアニメーション。glTF のバイナリ） ----------
  /** VRMA を読み、{ duration, bones: [VRM の名前...], sample(t) → ポーズ } を返す */
  function parseVrma(buffer) {
    const dv = new DataView(buffer);
    if (buffer.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('VRMA（glTF）のファイルではありません');
    let json = null, bin = null;
    for (let off = 12; off + 8 <= buffer.byteLength;) {
      const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
      const body = buffer.slice(off + 8, off + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder('utf-8').decode(body));
      else if (type === 0x004e4942) bin = body;
      off += 8 + len;
    }
    const ext = json && json.extensions && json.extensions.VRMC_vrm_animation;
    const human = ext && ext.humanoid && ext.humanoid.humanBones;
    if (!human) throw new Error('VRMA の中に人の骨の情報がありません');
    const nodes = json.nodes || [];
    const parent = new Array(nodes.length).fill(-1);
    nodes.forEach((n, i) => (n.children || []).forEach((c) => { parent[c] = i; }));
    const rest = nodes.map((n) => (n.rotation ? Q.norm(n.rotation) : Q.id()));
    const accessor = (i) => {
      const a = json.accessors[i];
      const bv = json.bufferViews[a.bufferView];
      const comps = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
      if (a.componentType !== 5126 || !comps) throw new Error('VRMA の数値の形式に対応していません');
      const stride = (bv.byteStride || comps * 4) / 4;
      const base = new Float32Array(bin, (bv.byteOffset || 0) + (a.byteOffset || 0), (a.count - 1) * stride + comps);
      const out = [];
      for (let k = 0; k < a.count; k++) out.push(comps === 1 ? base[k * stride] : Array.from(base.subarray(k * stride, k * stride + comps)));
      return out;
    };
    const anim = (json.animations || [])[0];
    if (!anim) throw new Error('VRMA の中に動きがありません');
    const tracks = new Map(); // node → { times, values, step, cubic }
    let duration = 0;
    for (const ch of anim.channels) {
      if (!ch.target || ch.target.path !== 'rotation') continue;
      const sm = anim.samplers[ch.sampler];
      const times = accessor(sm.input), values = accessor(sm.output);
      duration = Math.max(duration, times[times.length - 1] || 0);
      tracks.set(ch.target.node, { times, values, step: sm.interpolation === 'STEP', cubic: sm.interpolation === 'CUBICSPLINE' });
    }
    const valueAt = (tr, tm) => {
      const { times, values } = tr;
      const v = (k) => Q.norm(tr.cubic ? values[k * 3 + 1] : values[k]);
      if (tm <= times[0]) return v(0);
      const last = times.length - 1;
      if (tm >= times[last]) return v(last);
      let k = 0;
      while (k < last - 1 && times[k + 1] <= tm) k++;
      if (tr.step) return v(k);
      return Q.slerp(v(k), v(k + 1), (tm - times[k]) / (times[k + 1] - times[k] || 1));
    };
    const boneNode = {};
    for (const [name, o] of Object.entries(human)) if (o && Number.isInteger(o.node)) boneNode[vrm1Name(name)] = o.node;
    const known = Figure.BONE_NAMES.filter((n) => boneNode[n] !== undefined);
    // 骨の親：Figure のつながりをたどって、VRMA にある骨まで上がる
    const humanParent = (n) => { let p = Figure.BONE_PARENT[n]; while (p && boneNode[p] === undefined) p = Figure.BONE_PARENT[p]; return p || null; };

    function sample(tm) {
      const worldAnim = new Map(), worldRest = new Map();
      const world = (i, map, local) => {
        if (i < 0) return Q.id();
        if (map.has(i)) return map.get(i);
        const w = Q.mul(world(parent[i], map, local), local(i));
        map.set(i, w);
        return w;
      };
      const restOf = (i) => rest[i];
      const animOf = (i) => (tracks.has(i) ? valueAt(tracks.get(i), tm) : rest[i]);
      // 正規化した骨の世界の回転 = 動いた世界の回転 × 休みの世界の回転⁻¹
      const Wn = (n) => Q.mul(world(boneNode[n], worldAnim, animOf), Q.inv(world(boneNode[n], worldRest, restOf)));
      const qs = {};
      for (const n of known) {
        const p = humanParent(n);
        qs[n] = p ? Q.mul(Q.inv(Wn(p)), Wn(n)) : Wn(n);
      }
      return toBones(qs);
    }
    return { duration, bones: known, sample };
  }
  /** VRM 0.x の指の名前を 1.0 にそろえる */
  function vrm1Name(n) {
    return String(n).replace(/^(left|right)Thumb(Proximal|Intermediate|Distal)$/, (m, s, p) => `${s}Thumb${{ Proximal: 'Metacarpal', Intermediate: 'Proximal', Distal: 'Distal' }[p]}`);
  }

  /** 動きの中で、いちばん大きく動いている時のポーズを選ぶ（指はのぞく） */
  function pickFrame(anim, steps = 48) {
    if (!(anim.duration > 0)) return { time: 0, bones: anim.sample(0) };
    let best = null;
    for (let i = 0; i <= steps; i++) {
      const tm = (anim.duration * i) / steps;
      const bones = anim.sample(tm);
      let score = 0;
      for (const [n, r] of Object.entries(bones)) if (Figure.BODY_BONES.includes(n)) score += Q.angle(fromEuler(r));
      if (!best || score > best.score + 1e-6) best = { time: tm, bones, score };
    }
    return { time: best.time, bones: best.bones };
  }

  // ---------- 名前 ----------
  /**
   * ファイルの場所から、ポーズの名前を作る。「Pose 1」「3」のように番号だけのものは、フォルダの名前を前につける。
   * 手のポーズは、番号や「_右手」「_左手」を外す
   */
  function nameOf(path, kind) {
    const parts = String(path).split(/[\\/]+/).filter(Boolean);
    const file = (parts.pop() || '').replace(/\.\w+$/, '');
    const folder = (parts.pop() || '').replace(/^[_\s]+/, '').trim();
    let name = file.trim();
    if (kind === 'hand') name = name.replace(/^\d+[_\s-]*/, '').replace(/[_\s-]*(右手|左手|right|left|R|L)$/i, '').trim() || file;
    else if (/^(pose\s*)?\d+[!！]?$/i.test(name) && folder) name = `${folder} ${name}`;
    return name.replace(/\s+/g, ' ').slice(0, 40);
  }

  /** 右手の指の骨を、左手の形に（左右反転して）うつす。手の形は左手で覚える */
  function leftHandOf(bones, side) {
    const out = {};
    for (const n of Figure.FINGER_BONES) {
      if (!n.startsWith(side)) continue;
      const r = bones[n];
      if (!r) continue;
      out['left' + n.slice(side.length)] = side === 'left' ? r.slice() : [r[0], -r[1], -r[2]];
    }
    return Figure.cleanBones(out);
  }

  return { parseVpd, vpdToPose, parseVrma, pickFrame, nameOf, leftHandOf, toEuler, fromEuler, STD, _Q: Q };
})();

if (typeof module !== 'undefined') module.exports = PoseImport;
