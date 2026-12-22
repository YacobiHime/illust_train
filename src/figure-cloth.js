// スカートの布を、今のポーズの体に沿わせる（同梱の制服モデル用）。
//
// 骨に付いて動くだけの布は、脚を大きく曲げると体が突き抜けたり、椅子の座面にめり込んだりする。
// そこで、T ポーズから目的のポーズまで少しずつ動かしながら（figure3d.js の hang）、
//   ・布は伸びない（縮むのは少しだけ許す）  ・体の表面・床・座面より内側へは入らない  ・傾いた分だけ下へ垂れる
// の3つを満たす形を求める。落ち着いたら止める（動かし続けはしない）。
import * as THREE from './vendor/three/three.module.min.js';

const GAP = 0.008; // 布と体のすき間（布の三角形が粗いので、角の間から体が出ないよう少し広め）
const CELL = 0.035;
const KEEP = 0.05; // 骨に付いて動いただけの形へ、少しずつ戻す強さ（太ももの反対側へ抜けないように）

/**
 * @param {THREE.Object3D} root モデル（T ポーズ・拡大なし）
 * @param {Set<THREE.Bone>} skirts スカートの揺れものボーン
 * @param {[THREE.Bone, THREE.Bone][]} legs 左右の [太ももの骨, すねの骨]
 * @returns {null | { meshes:Set, begin(), follow(place), settle(place, rounds) }} スカートが無ければ null
 */
export function createDrape(root, skirts, legs) {
  root.updateMatrixWorld(true);
  const skinned = [];
  root.traverse((o) => { if (o.isSkinnedMesh && o.geometry.attributes.normal && o.geometry.attributes.skinIndex) skinned.push(o); });
  const weightOf = (o, test) => {
    const { skinIndex: si, skinWeight: sw } = o.geometry.attributes;
    const on = o.skeleton.bones.map(test);
    return (i) => { let w = 0; for (let k = 0; k < 4; k++) if (on[si.getComponent(i, k)]) w += sw.getComponent(i, k); return w; };
  };

  // ---------- 布：同じ場所の頂点を1つの粒にまとめる ----------
  const cloth = [];
  let n = 0;
  const X0 = []; // 粒の、T ポーズでの場所
  const pairs = new Map(); // 布の辺
  const tris = [];
  for (const o of skinned) {
    const w = weightOf(o, (b) => skirts.has(b));
    const { position: pos, normal: nor } = o.geometry.attributes;
    let has = false;
    for (let i = 0; i < pos.count && !has; i++) has = w(i) > 0.3;
    if (!has) continue;
    const at = new Map(), grain = new Int32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((x) => Math.round(x * 5000)).join();
      if (!at.has(key)) { at.set(key, n++); X0.push(pos.getX(i), pos.getY(i), pos.getZ(i)); }
      grain[i] = at.get(key);
    }
    const ix = o.geometry.index;
    const opposite = new Map();
    for (let i = 0; i < ix.count; i += 3) {
      const t = [grain[ix.getX(i)], grain[ix.getX(i + 1)], grain[ix.getX(i + 2)]];
      if (t[0] === t[1] || t[1] === t[2] || t[2] === t[0]) continue;
      tris.push(...t);
      for (let k = 0; k < 3; k++) {
        const a = Math.min(t[k], t[(k + 1) % 3]), b = Math.max(t[k], t[(k + 1) % 3]), key = `${a},${b}`;
        pairs.set(key, [a, b, 0.9, 0.2]); // [粒, 粒, 伸びたときに戻す強さ, 縮んだときに戻す強さ]
        const c = t[(k + 2) % 3];
        // となりの三角形の向かいの角どうしもつなぐ（布が細かく折れて、裏返らないように）
        if (opposite.has(key) && opposite.get(key) !== c) { const d = opposite.get(key), e = `${Math.min(c, d)},${Math.max(c, d)}`; if (!pairs.has(e)) pairs.set(e, [c, d, 0.6, 0.6]); }
        opposite.set(key, c);
      }
    }
    cloth.push({ o, grain, P: pos.array.slice(), N: nor.array.slice() });
  }
  if (!n) return null;
  const rest = (a, b) => Math.hypot(X0[a * 3] - X0[b * 3], X0[a * 3 + 1] - X0[b * 3 + 1], X0[a * 3 + 2] - X0[b * 3 + 2]);
  const edges = [...pairs.values()].map(([a, b, k, c]) => [a, b, k, c, rest(a, b)]).sort((x, y) => y[2] - x[2]); // 本当の辺から先に直す

  // 腰より上は体に留める
  const hipY = Math.max(...[...skirts].map((b) => b.getWorldPosition(new THREE.Vector3()).y));
  const free = new Float32Array(n);
  let hem = Infinity;
  for (let i = 0; i < n; i++) { const y = X0[i * 3 + 1]; free[i] = Math.max(0, Math.min(1, (hipY + 0.11 - y) / 0.05)); hem = Math.min(hem, y); }

  // ---------- 体：スカートの内側にある所と、その下の脚 ----------
  const cx = 0, cz = X0.reduce((a, v, i) => (i % 3 === 2 ? a + v : a), 0) / n;
  const polar = (x, z) => [Math.atan2(x - cx, z - cz), Math.hypot(x - cx, z - cz)];
  const ringOf = [];
  for (let i = 0; i < n; i++) ringOf.push([...polar(X0[i * 3], X0[i * 3 + 2]), X0[i * 3 + 1]]);
  const body = [];
  for (const o of skinned) {
    if (cloth.some((c) => c.o === o)) continue;
    const pos = o.geometry.attributes.position;
    const w = weightOf(o, (b) => /hips|spine|upper_?leg|lower_?leg/i.test(b.name) && !skirts.has(b));
    const used = new Set(o.geometry.index ? Array.from(o.geometry.index.array) : []);
    const list = [];
    for (let i = 0; i < pos.count; i++) {
      if (!used.has(i) || w(i) < 0.5) continue;
      const y = pos.getY(i);
      if (y > hipY + 0.16 || y < hem - 0.32) continue;
      if (y > hem) {
        const [a, r] = polar(pos.getX(i), pos.getZ(i));
        let rs = Infinity;
        for (const [sa, sr, sy] of ringOf) {
          if (Math.abs(sy - y) > 0.05) continue;
          const d = Math.abs(sa - a);
          if (Math.min(d, 2 * Math.PI - d) < 0.35 && sr < rs) rs = sr;
        }
        if (r > rs + 0.012) continue; // 布の外側（上着のすそなど）
      }
      list.push(i);
    }
    if (list.length) body.push({ o, list });
  }

  const X = new Float64Array(n * 3); // 粒の今の場所
  const S = new Float64Array(n * 3); // 骨に付いて動いただけの場所

  // ---------- 太もも：骨を軸にした筒（高さ t と角度ごとの太さ） ----------
  // 近い表面へ押し出すだけだと、脚を大きく上げたときに布が太ももの反対側へ抜けることがある。軸から外へ押せば抜けない
  const ROWS = 12, COLS = 12;
  const thighs = legs.map(([up, low]) => {
    const a = up.getWorldPosition(new THREE.Vector3()), d = low.getWorldPosition(new THREE.Vector3()).sub(a), len = d.length();
    d.normalize();
    const u = new THREE.Vector3(0, 0, 1).addScaledVector(d, -d.z).normalize(), v = new THREE.Vector3().crossVectors(d, u);
    const R = new Float32Array((ROWS + 1) * COLS), p = new THREE.Vector3();
    for (const { o, list } of body) {
      const w = weightOf(o, (b) => b === up || b.name === up.name);
      for (const i of list) {
        if (w(i) < 0.4) continue;
        p.fromBufferAttribute(o.geometry.attributes.position, i).sub(a);
        const t = p.dot(d) / len, x = p.dot(u), y = p.dot(v), r = Math.hypot(x, y), g = Math.atan2(y, x);
        for (let j = 0; j <= ROWS; j++) for (let k = 0; k < COLS; k++) {
          const dg = Math.abs(((g - (k / COLS) * 2 * Math.PI + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
          if (Math.abs(t - j / ROWS) < 0.08 && dg < 0.45) R[j * COLS + k] = Math.max(R[j * COLS + k], r);
        }
      }
    }
    for (let j = 0; j <= ROWS; j++) { // 頂点の無い升は、同じ高さの平均で埋める
      const row = R.subarray(j * COLS, (j + 1) * COLS), some = row.filter((x) => x > 0);
      const mean = some.length ? some.reduce((x, y) => x + y, 0) / some.length : 0.065;
      for (let k = 0; k < COLS; k++) if (!row[k]) row[k] = mean;
    }
    // 粒ごとの、いるべき側。体の軸から見た向きで決める（前の布は、どちらの脚を上げても、その脚の前＝上に乗る）
    const home = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      p.set(Math.sin(ringOf[i][0]), 0, Math.cos(ringOf[i][0]));
      const x = p.dot(u), y = p.dot(v), l = Math.hypot(x, y) || 1;
      home[i * 2] = x / l; home[i * 2 + 1] = y / l;
    }
    return { up, len, R, home, max: Math.max(...R), rest: up.getWorldQuaternion(new THREE.Quaternion()).invert(), d0: d.clone(), u0: u.clone(), v0: v.clone(), a, d, u, v };
  });
  const turn = new THREE.Quaternion();
  const thighsNow = () => {
    for (const L of thighs) {
      L.up.getWorldQuaternion(turn).multiply(L.rest);
      L.up.getWorldPosition(L.a);
      L.d.copy(L.d0).applyQuaternion(turn); L.u.copy(L.u0).applyQuaternion(turn); L.v.copy(L.v0).applyQuaternion(turn);
    }
  };
  const thick = (L, t, g) => {
    const y = Math.max(0, Math.min(ROWS - 1e-3, t * ROWS)), x = ((g / (2 * Math.PI) + 2) % 1) * COLS;
    const j = Math.floor(y), k = Math.floor(x) % COLS, k1 = (k + 1) % COLS, fy = y - j, fx = x - Math.floor(x);
    const at = (r) => L.R[r * COLS + k] * (1 - fx) + L.R[r * COLS + k1] * fx;
    return at(j) * (1 - fy) + at(j + 1) * fy;
  };
  /** 粒 A と C の真ん中（A = C なら粒そのもの）が太ももの中なら、軸から外へ出す。深く入っているほど、いるべき側（home）へ寄せて出す */
  const offThigh = (A, C) => {
    for (const L of thighs) {
      const { a, d, u, v, home } = L;
      const X1 = (X[A] + X[C]) / 2, Y1 = (X[A + 1] + X[C + 1]) / 2, Z1 = (X[A + 2] + X[C + 2]) / 2;
      const x = X1 - a.x, y = Y1 - a.y, z = Z1 - a.z, s = x * d.x + y * d.y + z * d.z, t = s / L.len;
      if (t < 0.1 || t > 1.03) continue;
      let p = x * u.x + y * u.y + z * u.z, q = x * v.x + y * v.y + z * v.z;
      const r = Math.hypot(p, q);
      if (r > L.max + GAP) continue;
      const R0 = thick(L, t, Math.atan2(q, p)) + GAP;
      if (r >= R0) continue;
      const k = 0.7 * (R0 - r), h = (A / 3) * 2, i = (C / 3) * 2;
      p += (home[h] + home[i]) * k; q += (home[h + 1] + home[i + 1]) * k;
      const l = Math.hypot(p, q) || 1, R1 = thick(L, t, Math.atan2(q, p)) + GAP, f = Math.min(1, (t - 0.1) / 0.12);
      const cu = (p / l) * R1, cv = (q / l) * R1; // 筒の表面の場所
      const mx = (a.x + d.x * s + u.x * cu + v.x * cv - X1) * f, my = (a.y + d.y * s + u.y * cu + v.y * cv - Y1) * f, mz = (a.z + d.z * s + u.z * cu + v.z * cv - Z1) * f;
      const fa = free[A / 3], fc = free[C / 3];
      X[A] += mx * fa; X[A + 1] += my * fa; X[A + 2] += mz * fa;
      if (A !== C) { X[C] += mx * fc; X[C + 1] += my * fc; X[C + 2] += mz * fc; }
    }
  };

  // ---------- 骨の動きを頂点に当てる ----------
  // 何度も計算するので、使う頂点の骨の番号・重み・場所を、先に並べておく
  const pack = (o, list, P, N) => {
    const { skinIndex: si, skinWeight: sw } = o.geometry.attributes;
    const m = list.length, bi = new Uint16Array(m * 4), bw = new Float32Array(m * 4), p = new Float32Array(m * 3), q = new Float32Array(m * 3);
    const used = new Set();
    list.forEach((v, i) => {
      for (let k = 0; k < 4; k++) { bi[i * 4 + k] = si.getComponent(v, k); bw[i * 4 + k] = sw.getComponent(v, k); if (bw[i * 4 + k]) used.add(bi[i * 4 + k]); }
      for (let k = 0; k < 3; k++) { p[i * 3 + k] = P[v * 3 + k]; q[i * 3 + k] = N[v * 3 + k]; }
    });
    return { o, m, bi, bw, p, q, used: [...used], M: new Float64Array(o.skeleton.bones.length * 16) };
  };
  const bm = new THREE.Matrix4(), pre = new THREE.Matrix4();
  const bonesNow = (c) => {
    const { bones, boneInverses } = c.o.skeleton;
    pre.multiplyMatrices(c.o.matrixWorld, c.o.bindMatrixInverse);
    for (const b of c.used) bm.multiplyMatrices(bones[b].matrixWorld, boneInverses[b]).premultiply(pre).multiply(c.o.bindMatrix).toArray(c.M, b * 16);
  };
  const e = new Float64Array(16);
  const blend = (c, i) => { // 頂点 i に当てる行列を e に作る
    e.fill(0);
    for (let k = i * 4; k < i * 4 + 4; k++) {
      const w = c.bw[k];
      if (!w) continue;
      for (let j = 0, b = c.bi[k] * 16; j < 16; j++) e[j] += c.M[b + j] * w;
    }
  };
  for (const c of cloth) {
    c.all = pack(c.o, Array.from(c.grain, (_, i) => i), c.P, c.N);
    const first = new Map();
    c.grain.forEach((g, i) => { if (!first.has(g)) first.set(g, i); });
    c.ids = Int32Array.from(first.keys());
    c.one = pack(c.o, [...first.values()], c.P, c.N); // 粒ごとに1つ
  }
  for (const b of body) b.pack = pack(b.o, b.list, b.o.geometry.attributes.position.array, b.o.geometry.attributes.normal.array);
  const EA = Int32Array.from(edges, (x) => x[0] * 3), EB = Int32Array.from(edges, (x) => x[1] * 3);
  const EK = Float32Array.from(edges, (x) => x[2]), EC = Float32Array.from(edges, (x) => x[3]), EL = Float32Array.from(edges, (x) => x[4]);

  const drop = new Float32Array(n);
  /** 骨に付いて動いただけの布の形を S に */
  const ride = () => {
    for (const { one: c, ids } of cloth) {
      bonesNow(c);
      for (let i = 0; i < c.m; i++) {
        blend(c, i);
        const g = ids[i] * 3, x = c.p[i * 3], y = c.p[i * 3 + 1], z = c.p[i * 3 + 2];
        for (let r = 0; r < 3; r++) S[g + r] = e[r] * x + e[r + 4] * y + e[r + 8] * z + e[r + 12];
        drop[ids[i]] = Math.min(1, Math.hypot(e[4], e[5] - 1, e[6])); // どれだけ傾いたか
      }
    }
  };
  // 体の表面（場所と向き）と、それを近い順に探すための升目
  const BN = body.reduce((a, b) => a + b.pack.m, 0), B = new Float64Array(BN * 6), cells = new Map();
  const cellOf = (x, y, z) => (Math.floor(x / CELL) + 512) * 1048576 + (Math.floor(y / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512;
  const surface = () => {
    thighsNow();
    cells.clear();
    let j = 0;
    for (const { pack: c } of body) {
      bonesNow(c);
      for (let i = 0; i < c.m; i++, j += 6) {
        blend(c, i);
        const x = c.p[i * 3], y = c.p[i * 3 + 1], z = c.p[i * 3 + 2], u = c.q[i * 3], v = c.q[i * 3 + 1], w = c.q[i * 3 + 2];
        const nx = e[0] * u + e[4] * v + e[8] * w, ny = e[1] * u + e[5] * v + e[9] * w, nz = e[2] * u + e[6] * v + e[10] * w, l = Math.hypot(nx, ny, nz) || 1;
        B[j] = e[0] * x + e[4] * y + e[8] * z + e[12]; B[j + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; B[j + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        B[j + 3] = nx / l; B[j + 4] = ny / l; B[j + 5] = nz / l;
        const k = cellOf(B[j], B[j + 1], B[j + 2]), at = cells.get(k);
        if (at) at.push(j); else cells.set(k, [j]);
      }
    }
  };
  /** 粒 g が体の内側に入っていたら、いちばん近い表面の外へ出す */
  const pushOut = (g) => {
    const x = X[g], y = X[g + 1], z = X[g + 2];
    let sw = 0, sd = 0, nx = 0, ny = 0, nz = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const l = cells.get(cellOf(x + i * CELL, y + j * CELL, z + k * CELL));
      if (!l) continue;
      for (const b of l) {
        const dx = x - B[b], dy = y - B[b + 1], dz = z - B[b + 2], d2 = dx * dx + dy * dy + dz * dz;
        const w = 1 / (d2 * d2 + 1e-9);
        sw += w; sd += w * (dx * B[b + 3] + dy * B[b + 4] + dz * B[b + 5]);
        nx += w * B[b + 3]; ny += w * B[b + 4]; nz += w * B[b + 5];
      }
    }
    if (!sw) return;
    const need = GAP - sd / sw;
    if (need <= 0) return;
    const l = Math.hypot(nx, ny, nz) || 1, m = Math.min(need, 0.02);
    X[g] += (nx / l) * m; X[g + 1] += (ny / l) * m; X[g + 2] += (nz / l) * m;
  };
  /** 垂れる（pull の分だけ）・伸びない・入らない を、rounds 回くり返す */
  const relax = (rounds, pull, floor, seat, inner, firm) => {
    for (let r = 0; r < rounds; r++) {
      const g0 = pull * (1 - r / rounds);
      if (g0) for (let i = 0; i < n; i++) if (free[i]) X[i * 3 + 1] -= g0 * drop[i] * free[i];
      for (let k = 0; k < inner; k++) {
        for (let q = 0; q < EA.length; q++) {
          const A = EA[q], C = EB[q], fa = free[A / 3], fb = free[C / 3], f = fa + fb;
          if (!f) continue;
          const dx = X[C] - X[A], dy = X[C + 1] - X[A + 1], dz = X[C + 2] - X[A + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
          const m = ((l - EL[q]) / l) * (l > EL[q] ? EK[q] : EC[q]) * firm / f;
          X[A] += dx * m * fa; X[A + 1] += dy * m * fa; X[A + 2] += dz * m * fa;
          X[C] -= dx * m * fb; X[C + 1] -= dy * m * fb; X[C + 2] -= dz * m * fb;
        }
      }
      for (let i = 0; i < n; i++) {
        if (!free[i]) continue;
        const g = i * 3;
        pushOut(g);
        offThigh(g, g);
        if (floor !== null && X[g + 1] < floor + 0.004) X[g + 1] = floor + 0.004;
        if (seat && X[g + 1] < seat.y + 0.003 && X[g] > seat.x0 && X[g] < seat.x1 && X[g + 2] > seat.z0 && X[g + 2] < seat.z1) X[g + 1] = seat.y + 0.003;
      }
    }
  };
  const smooth = (P) => {
    const N = new Float64Array(n * 3);
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const q of [a, b, c]) { N[q] += nx; N[q + 1] += ny; N[q + 2] += nz; }
    }
    for (let i = 0; i < n * 3; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
    return N;
  };
  /** 計算した形を、メッシュへ書き戻す（骨の動きを引いた、元の座標で） */
  const write = () => {
    const before = smooth(S), after = smooth(X);
    const m = new THREE.Matrix3(), v = new THREE.Vector3();
    for (const { o, grain, all: c } of cloth) {
      const { position: pos, normal: nor } = o.geometry.attributes;
      bonesNow(c);
      for (let i = 0; i < c.m; i++) {
        const g = grain[i] * 3;
        blend(c, i);
        m.set(e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]);
        // 向き（法線）は、元のひだの向きに、形が変わった分だけ足す
        v.fromArray(c.q, i * 3).applyMatrix3(m).normalize();
        v.set(v.x + after[g] - before[g], v.y + after[g + 1] - before[g + 1], v.z + after[g + 2] - before[g + 2]).normalize();
        m.invert();
        v.applyMatrix3(m).normalize();
        nor.setXYZ(i, v.x, v.y, v.z);
        v.set(X[g] - e[12], X[g + 1] - e[13], X[g + 2] - e[14]).applyMatrix3(m);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      pos.needsUpdate = true;
      nor.needsUpdate = true;
    }
  };

  return {
    meshes: new Set(cloth.map((c) => c.o)),
    /** 今の骨の形（T ポーズ）から始める */
    begin() { ride(); X.set(S); },
    /** 骨が少し動いた後に呼ぶ：布も同じだけ動かしてから、体の外へ出す */
    follow({ floor = null, seat = null } = {}) {
      const old = S.slice();
      ride();
      for (let i = 0; i < X.length; i++) X[i] = free[(i / 3) | 0] ? X[i] + S[i] - old[i] + (S[i] - X[i]) * KEEP : S[i];
      surface();
      relax(4, 0, floor, seat, 1, 0.3);
    },
    /** 落ち着くまで計算して、メッシュに書きこむ。floor は床の高さ、seat は座面 { y, x0, x1, z0, z1 } */
    settle({ floor = 0, seat = null } = {}, rounds = 40) {
      ride();
      for (let i = 0; i < X.length; i++) if (!free[(i / 3) | 0]) X[i] = S[i];
      surface();
      relax(rounds, 0.0016, floor, seat, 3, 1);
      write();
    },
  };
}
