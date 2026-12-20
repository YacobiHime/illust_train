'use strict';
// ポーズの小さな絵（棒人間）。標準的な体の骨にポーズの回転を当てて、斜め前から見た形を 2D で描く。
// 3D の表示は使わないので、たくさんのポーズでもすぐ描ける。
// 色は関節の印と同じ（青＝モデルの左・赤＝右・緑＝体の真ん中）。奥にある骨ほど薄く描く。
// figure.js（Figure）・pose-import.js（PoseImport）の後に読み込む。

const PoseThumb = (() => {
  const Q = PoseImport._Q;
  // 骨の付け根の位置（親の付け根からのずれ。T ポーズ・メートル・+Z が前・モデルの左が +X）
  const OFF = { hips: [0, 0.95, 0], spine: [0, 0.08, 0], chest: [0, 0.12, 0], upperChest: [0, 0.1, 0], neck: [0, 0.12, 0], head: [0, 0.08, 0] };
  // 骨の先（子の無い骨だけ）
  const TIP = { head: [0, 0.1, 0] };
  for (const [s, k] of [['left', 1], ['right', -1]]) {
    Object.assign(OFF, {
      [`${s}Shoulder`]: [k * 0.03, 0.08, 0], [`${s}UpperArm`]: [k * 0.12, 0, 0], [`${s}LowerArm`]: [k * 0.27, 0, 0], [`${s}Hand`]: [k * 0.24, 0, 0],
      [`${s}UpperLeg`]: [k * 0.09, -0.06, 0], [`${s}LowerLeg`]: [0, -0.42, 0], [`${s}Foot`]: [0, -0.4, 0],
    });
    TIP[`${s}Hand`] = [k * 0.16, 0, 0];
    TIP[`${s}Foot`] = [0, -0.06, 0.15];
  }
  const NAMES = Object.keys(OFF);
  const sideOf = (n) => (n.startsWith('left') ? 'left' : n.startsWith('right') ? 'right' : 'center');

  /** ポーズ（ボーン名 → [x,y,z] 度）→ 線（{ a, b, side, name }）と頭の位置 */
  function segments(bones) {
    const b = bones || {};
    const W = {}, P = {};
    const q = (n) => (b[n] ? PoseImport.fromEuler(b[n]) : Q.id());
    for (const n of NAMES) {
      const parent = Figure.BONE_PARENT[n];
      const pw = parent ? W[parent] : Q.id();
      const pp = parent ? P[parent] : [0, 0, 0];
      const o = Q.rot(pw, OFF[n]);
      P[n] = [pp[0] + o[0], pp[1] + o[1], pp[2] + o[2]];
      W[n] = Q.mul(pw, q(n));
    }
    const segs = [];
    for (const n of NAMES) {
      const parent = Figure.BONE_PARENT[n];
      if (parent && n !== 'leftShoulder' && n !== 'rightShoulder' && n !== 'leftUpperLeg' && n !== 'rightUpperLeg') {
        segs.push({ a: P[parent], b: P[n], side: sideOf(n), name: n });
      } else if (parent) {
        segs.push({ a: P[parent], b: P[n], side: 'center', name: n }); // 肩・腰の横の線は体の真ん中の色
      }
      if (TIP[n]) {
        const t = Q.rot(W[n], TIP[n]);
        if (n !== 'head') segs.push({ a: P[n], b: [P[n][0] + t[0], P[n][1] + t[1], P[n][2] + t[2]], side: sideOf(n), name: n + 'Tip' });
      }
    }
    const ht = Q.rot(W.head, [0, 0.11, 0.01]);
    const head = [P.head[0] + ht[0], P.head[1] + ht[1], P.head[2] + ht[2]];
    return { segs, head, headR: 0.1 };
  }

  const COLORS = { left: [58, 123, 213], right: [224, 86, 58], center: [43, 160, 110] };

  /**
   * canvas に描く。yaw：見る向き（度。0＝正面、＋でモデルの左側から）
   */
  function draw(canvas, bones, { yaw = 32, pitch = 8, bg = null } = {}) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
    const { segs, head, headR } = segments(bones);
    const cy = Math.cos((yaw * Math.PI) / 180), sy = Math.sin((yaw * Math.PI) / 180);
    const cp = Math.cos((pitch * Math.PI) / 180), sp = Math.sin((pitch * Math.PI) / 180);
    // 見る向きに回す（y 軸まわり → 少し見下ろす）。z が大きいほど手前
    const view = (p) => {
      const x = p[0] * cy + p[2] * sy, z0 = -p[0] * sy + p[2] * cy;
      return [x, p[1] * cp - z0 * sp, p[1] * sp + z0 * cp];
    };
    const vs = segs.map((s) => ({ ...s, a: view(s.a), b: view(s.b) }));
    const vh = view(head);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const grow = (p, r = 0) => { minX = Math.min(minX, p[0] - r); maxX = Math.max(maxX, p[0] + r); minY = Math.min(minY, p[1] - r); maxY = Math.max(maxY, p[1] + r); };
    vs.forEach((s) => { grow(s.a); grow(s.b); });
    grow(vh, headR);
    const pad = 0.08 * Math.min(w, h);
    const scale = Math.min((w - pad * 2) / Math.max(0.4, maxX - minX), (h - pad * 2) / Math.max(0.4, maxY - minY));
    const ox = w / 2 - ((minX + maxX) / 2) * scale, oy = h / 2 + ((minY + maxY) / 2) * scale;
    const sx = (p) => [ox + p[0] * scale, oy - p[1] * scale];
    let minZ = Infinity, maxZ = -Infinity;
    vs.forEach((s) => { for (const p of [s.a, s.b]) { minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]); } });
    const near = (z) => (maxZ - minZ < 1e-6 ? 1 : (z - minZ) / (maxZ - minZ)); // 0＝奥、1＝手前
    const col = (side, z) => {
      const c = COLORS[side], k = 0.45 + 0.55 * near(z);
      return `rgb(${c.map((v) => Math.round(255 - (255 - v) * k)).join(',')})`;
    };
    // 床の影
    ctx.fillStyle = 'rgba(0,0,0,.08)';
    ctx.beginPath();
    ctx.ellipse(w / 2, Math.min(h - pad * 0.6, oy - minY * scale + 2), w * 0.28, h * 0.035, 0, 0, Math.PI * 2);
    ctx.fill();
    const lw = Math.max(2, scale * 0.045);
    ctx.lineCap = 'round';
    const items = vs.map((s) => ({ z: (s.a[2] + s.b[2]) / 2, draw() {
      ctx.strokeStyle = col(s.side, this.z);
      ctx.lineWidth = s.side === 'center' ? lw * 1.25 : lw;
      ctx.beginPath(); ctx.moveTo(...sx(s.a)); ctx.lineTo(...sx(s.b)); ctx.stroke();
    } }));
    items.push({ z: vh[2], draw() {
      ctx.fillStyle = col('center', this.z);
      ctx.beginPath(); ctx.arc(...sx(vh), headR * scale, 0, Math.PI * 2); ctx.fill();
    } });
    items.sort((a, b) => a.z - b.z).forEach((it) => it.draw());
  }

  return { segments, draw };
})();

if (typeof module !== 'undefined') module.exports = PoseThumb;
