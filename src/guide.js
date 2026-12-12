'use strict';
// 頭（球＋十字線）と箱のガイドの形を計算する（描画は呼び出し側で SVG にする）。
// 座標：右が +x、上が +y、手前（見ている人の方）が +z。画面の y は下向きなので投影で反転する。
// 角度は度。yaw＝左右を向く、pitch＝上下を向く（あおり・俯瞰）、roll＝首をかしげる。

const Guide = (() => {
  const rad = (d) => (d * Math.PI) / 180;

  /** 回転行列（R = Rz(roll)·Rx(pitch)·Ry(yaw)）。行優先の 3x3 */
  function rotation(yaw, pitch, roll) {
    const [a, b, c] = [rad(yaw), rad(pitch), rad(roll)];
    const ry = [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
    // pitch が正のとき顔が上を向く（手前の点が上へ動く）
    const rx = [1, 0, 0, 0, Math.cos(b), Math.sin(b), 0, -Math.sin(b), Math.cos(b)];
    const rz = [Math.cos(c), -Math.sin(c), 0, Math.sin(c), Math.cos(c), 0, 0, 0, 1];
    return mul(rz, mul(rx, ry));
  }
  function mul(m, n) {
    const r = new Array(9).fill(0);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += m[i * 3 + k] * n[k * 3 + j];
    return r;
  }
  const apply = (m, [x, y, z]) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];

  /**
   * パースの強さ 0〜1 → カメラまでの距離 D（物の大きさ＝1 に対して）。
   * 0 で D=∞（平行投影）、1 で D=2.5（かなり強いパース）。
   */
  const cameraDistance = (persp) => (persp <= 0.001 ? Infinity : 2.5 / Math.min(1, persp) ** 1.5);

  /** 3D の点を画面へ。view = { cx, cy, scale, D } */
  function project([x, y, z], { cx, cy, scale, D }) {
    const k = Number.isFinite(D) ? D / (D - z) : 1;
    return [cx + x * k * scale, cy - y * k * scale];
  }

  /** 点列を、見える部分と隠れる部分に分けた折れ線にする */
  function splitPolyline(points3d, visibleFn, view) {
    const runs = [];
    let cur = null;
    for (const p of points3d) {
      const vis = visibleFn(p);
      const q = project(p, view);
      if (cur && cur.hidden !== vis) {
        cur.points.push(q);
        continue;
      }
      // 見え方が変わった：境目の点を前の線にも入れて、線が途切れないようにする
      if (cur) cur.points.push(q);
      cur = { hidden: !vis, points: [q] };
      runs.push(cur);
    }
    return runs.filter((r) => r.points.length >= 2);
  }

  /**
   * 頭のガイド：球の輪郭・顔の中心線・目の高さの線・顔の向き（鼻の方向）。
   * opts = { yaw, pitch, roll, persp, cx, cy, scale }
   */
  function head(opts) {
    const m = rotation(opts.yaw, opts.pitch, opts.roll);
    const D = cameraDistance(opts.persp);
    const view = { cx: opts.cx, cy: opts.cy, scale: opts.scale, D };
    // 球の表面の点が見えるのは、カメラ側を向いているとき：z > 1/D（平行投影なら z > 0）
    const zMin = Number.isFinite(D) ? 1 / D : 0;
    const visible = (p) => p[2] > zMin;
    const N = 96;
    const circle = (fn) => Array.from({ length: N + 1 }, (_, i) => apply(m, fn((i / N) * Math.PI * 2)));
    // 中心線：顔の正面を通る縦の大円（x=0 の面）
    const center = circle((t) => [0, Math.sin(t), Math.cos(t)]);
    // 目の高さの線：横の大円（y=0 の面）
    const eye = circle((t) => [Math.sin(t), 0, Math.cos(t)]);
    const front = apply(m, [0, 0, 1]);
    const nose = apply(m, [0, 0, 1.3]);
    const outlineR = Number.isFinite(D) ? D / Math.sqrt(D * D - 1) : 1;
    return {
      outline: { cx: opts.cx, cy: opts.cy, r: outlineR * opts.scale },
      lines: [
        ...splitPolyline(center, visible, view).map((r) => ({ ...r, kind: 'center' })),
        ...splitPolyline(eye, visible, view).map((r) => ({ ...r, kind: 'eye' })),
        { kind: 'nose', hidden: !visible(front), points: [project(front, view), project(nose, view)] },
      ],
      facing: visible(front),
    };
  }

  // 立方体の頂点と面（外から見て反時計回り）
  const CUBE_V = [
    [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], // 奥の面 0-3
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1], // 手前の面 4-7
  ];
  const CUBE_F = [
    [4, 5, 6, 7], // 手前 +z
    [1, 0, 3, 2], // 奥 -z
    [5, 1, 2, 6], // 右 +x
    [0, 4, 7, 3], // 左 -x
    [7, 6, 2, 3], // 上 +y
    [0, 1, 5, 4], // 下 -y
  ];
  const CUBE_E = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

  /**
   * 箱のガイド。opts = { yaw, pitch, roll, persp, w, h, d, cx, cy, scale }
   * w/h/d は幅・高さ・奥行きの比（1 で立方体）。
   */
  function box(opts) {
    const m = rotation(opts.yaw, opts.pitch, opts.roll);
    const D = cameraDistance(opts.persp);
    const view = { cx: opts.cx, cy: opts.cy, scale: opts.scale, D };
    const half = [opts.w / 2, opts.h / 2, opts.d / 2];
    const v3 = CUBE_V.map(([x, y, z]) => apply(m, [x * half[0], y * half[1], z * half[2]]));
    const v2 = v3.map((p) => project(p, view));
    // 投影後の向き（符号付き面積）で、こちらを向いている面かを決める。画面は y 下向きなので符号が逆になる
    const facing = CUBE_F.map((f) => {
      let area = 0;
      for (let i = 0; i < f.length; i++) {
        const [x1, y1] = v2[f[i]];
        const [x2, y2] = v2[f[(i + 1) % f.length]];
        area += x1 * y2 - x2 * y1;
      }
      return area < 0;
    });
    const edges = CUBE_E.map(([a, b]) => {
      const faces = CUBE_F.map((f, i) => (f.includes(a) && f.includes(b) ? i : -1)).filter((i) => i >= 0);
      const hidden = !faces.some((i) => facing[i]);
      return { hidden, points: [v2[a], v2[b]] };
    });
    return { edges, facing };
  }

  return { rotation, apply, project, cameraDistance, head, box };
})();

if (typeof module !== 'undefined') module.exports = Guide;
