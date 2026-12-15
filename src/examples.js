'use strict';
// 課題のお手本の図。Drawabox の図を写したものではなく、このアプリで描いた説明用の図
// （手で引いたような少しの揺れを、決まった乱数で付けている）。実際の作例は公式ページで見る。
// guide.js（回転と投影）を使う。メイン窓とテストで使う。
//
// Examples.has(id) / Examples.svg(id) … SVG の文字列 / Examples.notes(id) … 見るところ（短い箇条書き）
// id … curriculum.js の演習の id。自由描きは 'free:head'（頭部の立体）・'free:body'（人体を組む）

const Examples = (() => {
  const G = typeof Guide !== 'undefined' ? Guide : require('./guide.js');
  const VW = 320, VH = 200;
  const TAU = Math.PI * 2;

  // ---------- 描くための道具 ----------
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const f = (v) => (Math.round(v * 10) / 10).toString();
  const STY = {
    ink: 'stroke="#2b2b2b" stroke-width="1.6"',
    soft: 'stroke="#2b2b2b" stroke-width="1.1" stroke-opacity=".55"',
    thin: 'stroke="#8f8f8f" stroke-width=".9"',
    hid: 'stroke="#8f8f8f" stroke-width="1" stroke-dasharray="4 3"',
    ok: 'stroke="#2f7d4f" stroke-width="1.6"',
    bad: 'stroke="#c0392b" stroke-width="1.6"',
    badthin: 'stroke="#c0392b" stroke-width="1" stroke-dasharray="3 3"',
    acc: 'stroke="#2f5f9e" stroke-width="1.2"',
    ghost: 'stroke="#2f5f9e" stroke-width="1" stroke-dasharray="3 3"',
    c1: 'stroke="#c0392b" stroke-width="1"',
    c2: 'stroke="#2f7d4f" stroke-width="1"',
    c3: 'stroke="#2f5f9e" stroke-width="1"',
  };
  const poly = (pts, sty = 'ink', fill = 'none') =>
    `<polyline points="${pts.map((p) => `${f(p[0])},${f(p[1])}`).join(' ')}" fill="${fill}" ${STY[sty]} stroke-linecap="round" stroke-linejoin="round"/>`;
  const polygon = (pts, fill = '#fff') => `<polygon points="${pts.map((p) => `${f(p[0])},${f(p[1])}`).join(' ')}" fill="${fill}" stroke="none"/>`;
  const dot = ([x, y], r = 2.2, c = '#2b2b2b') => `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${c}"/>`;
  const COLORS = { lbl: '#555', ok: '#2f7d4f', bad: '#c0392b', acc: '#2f5f9e' };
  /** 文字（\n で改行） */
  const text = (x, y, s, c = 'lbl', anchor = 'start', size = 10.5, bold = false) =>
    `<text x="${f(x)}" y="${f(y)}" fill="${COLORS[c]}" font-size="${size}" text-anchor="${anchor}" ${bold ? 'font-weight="bold"' : ''}>${String(s).split('\n').map((l, i) => `<tspan x="${f(x)}" dy="${i ? '1.25em' : 0}">${esc(l)}</tspan>`).join('')}</text>`;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const title = (x, s, good) => text(x, 15, s, good ? 'ok' : 'bad', 'start', 11.5, true);
  const divider = () => `<line x1="160" y1="6" x2="160" y2="194" stroke="#e2ddd2" stroke-width="1"/>`;
  /** 矢印の先（点 p で、向き d） */
  function arrowHead(p, d, sty = 'acc', size = 6) {
    const L = Math.hypot(d[0], d[1]) || 1;
    const ux = d[0] / L, uy = d[1] / L;
    const a = [p[0] - ux * size - uy * size * 0.55, p[1] - uy * size + ux * size * 0.55];
    const b = [p[0] - ux * size + uy * size * 0.55, p[1] - uy * size - ux * size * 0.55];
    return poly([a, p, b], sty);
  }

  /** a から b へ、手で引いたような線（bow … 弓なり、noise … 揺れ、どちらも px） */
  function hline(r, a, b, { bow = 0, noise = 0.35, n = 24 } = {}) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L;
    // 揺れは、なめらかになるよう少ない数の乱数をつないで作る
    const k = [r(), r(), r(), r(), r()].map((v) => (v - 0.5) * 2 * noise);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const s = t * (k.length - 1);
      const j = Math.min(k.length - 2, Math.floor(s));
      const w = k[j] + (k[j + 1] - k[j]) * (s - j);
      const off = bow * 4 * t * (1 - t) + w * Math.sin(Math.PI * t);
      pts.push([a[0] + dx * t + nx * off, a[1] + dy * t + ny * off]);
    }
    return pts;
  }

  /** 楕円の点列（rot はラジアン） */
  function ellipsePts(cx, cy, rx, ry, rot = 0, t0 = 0, t1 = TAU, n = 72) {
    const c = Math.cos(rot), s = Math.sin(rot);
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = t0 + ((t1 - t0) * i) / n;
      const x = Math.cos(t) * rx, y = Math.sin(t) * ry;
      return [cx + x * c - y * s, cy + x * s + y * c];
    });
  }
  /** 2〜3周なぞった楕円（周ごとに少しだけ大きさが変わる） */
  function handEllipse(r, cx, cy, rx, ry, rot = 0, { turns = 2, jit = 0.04, lumpy = 0 } = {}) {
    const n = Math.round(80 * turns);
    const start = r() * TAU;
    const j1 = (r() - 0.5) * jit, j2 = (r() - 0.5) * jit;
    const lump = [r(), r(), r()].map((v) => (v - 0.5) * lumpy);
    const c = Math.cos(rot), s = Math.sin(rot);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const t = start + u * TAU * turns;
      const k = 1 + j1 * u + j2 * Math.sin(u * Math.PI) + lump[0] * Math.sin(2 * t) + lump[1] * Math.sin(3 * t + 1) + lump[2] * Math.cos(t);
      const x = Math.cos(t) * rx * k, y = Math.sin(t) * ry * k;
      pts.push([cx + x * c - y * s, cy + x * s + y * c]);
    }
    return pts;
  }

  /** 2本の直線の交点（p1-p2 と p3-p4）。平行なら null */
  function intersect(p1, p2, p3, p4) {
    const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
    if (Math.abs(d) < 1e-9) return null;
    const a = p1[0] * p2[1] - p1[1] * p2[0];
    const b = p3[0] * p4[1] - p3[1] * p4[0];
    return [(a * (p3[0] - p4[0]) - (p1[0] - p2[0]) * b) / d, (a * (p3[1] - p4[1]) - (p1[1] - p2[1]) * b) / d];
  }

  /** 単位正方形 → 四角形 q（4点、時計回り）への射影変換 */
  function homography(q) {
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
    const den = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / den;
    const h = (dx1 * sy - sx * dy1) / den;
    const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0;
    const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, ff = y0;
    return ([u, v]) => {
      const w = g * u + h * v + 1;
      return [(a * u + b * v + c) / w, (d * u + e * v + ff) / w];
    };
  }

  /** 四角形に内接する楕円（遠近のついた正方形の中の円）。手描きの2周 */
  function ellipseInQuad(r, q, { turns = 2, jit = 0.03 } = {}) {
    const H = homography(q);
    const n = Math.round(90 * turns);
    const start = r() * TAU;
    const j = (r() - 0.5) * jit;
    return Array.from({ length: n + 1 }, (_, i) => {
      const u = i / n;
      const t = start + u * TAU * turns;
      const k = 0.5 * (1 + j * u);
      return H([0.5 + Math.cos(t) * k, 0.5 + Math.sin(t) * k]);
    });
  }

  // 箱（guide.js と同じ向き）。頂点と、見えている面・辺
  const CUBE_V = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
  const CUBE_F = [[4, 5, 6, 7], [1, 0, 3, 2], [5, 1, 2, 6], [0, 4, 7, 3], [7, 6, 2, 3], [0, 1, 5, 4]];
  const CUBE_E = [[0, 1], [3, 2], [4, 5], [7, 6], [1, 2], [0, 3], [5, 6], [4, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const EDGE_AXIS = [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]; // 0=横 1=縦 2=奥行き
  function boxGeo({ yaw, pitch, roll = 0, persp = 0.3, cx, cy, scale, w = 1, h = 1, d = 1 }) {
    const m = G.rotation(yaw, pitch, roll);
    const D = G.cameraDistance(persp);
    const view = { cx, cy, scale, D };
    const v2 = CUBE_V.map(([x, y, z]) => G.project(G.apply(m, [(x * w) / 2, (y * h) / 2, (z * d) / 2]), view));
    const facing = CUBE_F.map((fc) => {
      let a = 0;
      for (let i = 0; i < 4; i++) {
        const [x1, y1] = v2[fc[i]], [x2, y2] = v2[fc[(i + 1) % 4]];
        a += x1 * y2 - x2 * y1;
      }
      return a < 0;
    });
    const edges = CUBE_E.map(([a, b], i) => ({
      a, b, axis: EDGE_AXIS[i], p: [v2[a], v2[b]],
      hidden: !CUBE_F.some((fc, k) => facing[k] && fc.includes(a) && fc.includes(b)),
    }));
    const faces = CUBE_F.filter((_, k) => facing[k]).map((fc) => fc.map((i) => v2[i]));
    return { v2, edges, faces };
  }
  /** 箱を描く（見える面を白く塗ってから辺を引く。hidden=true なら隠れた辺も点線で） */
  function drawBox(r, g, { hidden = false, sty = 'ink', fill = true } = {}) {
    let s = fill ? g.faces.map((fc) => polygon(fc)).join('') : '';
    for (const e of g.edges) {
      if (e.hidden && !hidden) continue;
      s += poly(hline(r, e.p[0], e.p[1], { noise: 0.4 }), e.hidden ? 'hid' : sty);
    }
    return s;
  }

  // ---------- 図 ----------
  const FIGS = {};

  FIGS['l1-superimposed'] = (r) => {
    let s = divider() + title(10, '○ よい例', true) + title(170, '× 失敗例', false);
    const S = [22, 160], E = [140, 62];
    const dx = E[0] - S[0], dy = E[1] - S[1], L = Math.hypot(dx, dy);
    const ux = dx / L, uy = dy / L;
    for (let i = 0; i < 8; i++) {
      const a = [S[0] + (r() - 0.5) * 1.2, S[1] + (r() - 0.5) * 1.2];
      const ext = r() * 12, side = (r() - 0.5) * 7;
      const b = [E[0] + ux * ext - uy * side, E[1] + uy * ext + ux * side];
      s += poly(hline(r, a, b, { noise: 0.3 }), 'soft');
    }
    s += dot(S, 2.6, '#2f7d4f') + text(24, 178, '始点はそろえる', 'ok');
    s += text(26, 52, '終わりは少し\nはみ出してよい', 'lbl');
    const S2 = [182, 160], E2 = [300, 62];
    for (let i = 0; i < 8; i++) {
      const a = [S2[0] + (r() - 0.5) * 12, S2[1] + (r() - 0.5) * 12];
      const b = [E2[0] + (r() - 0.5) * 14, E2[1] + (r() - 0.5) * 14];
      s += poly(hline(r, a, b, { noise: 2.2, bow: (r() - 0.5) * 6 }), 'soft');
    }
    s += text(182, 182, '始点がばらける・\nゆっくり引いて揺れる', 'bad');
    return s;
  };

  FIGS['l1-ghosted-lines'] = (r) => {
    let s = divider() + title(10, '○ 手順', true) + title(170, '比べる', true);
    const A = [24, 150], B = [138, 78];
    s += dot(A) + dot(B) + text(14, 168, '① 点を2つ打つ');
    const nx = -(B[1] - A[1]), ny = B[0] - A[0], L = Math.hypot(nx, ny);
    for (const k of [12, 20]) {
      const o = [(nx / L) * -k, (ny / L) * -k];
      const a = [A[0] + o[0] + 10, A[1] + o[1] - 6], b = [B[0] + o[0] - 10, B[1] + o[1] + 6];
      s += poly([a, b], 'ghost');
    }
    s += text(40, 72, '② 線の上で\n何度か素振り', 'acc');
    s += poly(hline(r, A, [B[0] + 4, B[1] - 2.5], { noise: 0.25 }), 'ink');
    s += text(70, 140, '③ 一気に引く', 'lbl');
    // 右：点に合わせようとして揺れた線 と 少し外れてもまっすぐな線
    s += dot([180, 100]) + dot([300, 52]);
    s += poly(hline(r, [180, 100], [300, 52], { noise: 2.6, n: 40 }), 'bad');
    s += text(196, 112, '× 点に合わせようと\nして揺れる', 'bad');
    s += dot([180, 170]) + dot([300, 128]);
    s += poly(hline(r, [180, 170], [297, 136], { noise: 0.25 }), 'ok');
    s += text(184, 188, '○ 外れてもまっすぐならよい', 'ok');
    return s;
  };

  FIGS['l1-ghosted-planes'] = (r) => {
    const q = [[62, 52], [246, 36], [286, 150], [40, 172]];
    let s = title(10, '○ 手順', true);
    for (let i = 0; i < 4; i++) s += poly(hline(r, q[i], q[(i + 1) % 4]), 'ink');
    s += poly(hline(r, q[0], q[2], { noise: 0.3 }), 'acc') + poly(hline(r, q[1], q[3], { noise: 0.3 }), 'acc');
    const c = intersect(q[0], q[2], q[1], q[3]);
    // 交点を通る、遠近に合った線（向かい合う辺の消失点へ向かう線）
    const vp1 = intersect(q[0], q[1], q[3], q[2]);
    const vp2 = intersect(q[0], q[3], q[1], q[2]);
    const through = (vp, e1, e2) => {
      const dir = vp ? vp : [c[0] + (e1[1][0] - e1[0][0]), c[1] + (e1[1][1] - e1[0][1])];
      return [intersect(c, dir, e1[0], e1[1]), intersect(c, dir, e2[0], e2[1])];
    };
    const [a1, b1] = through(vp1, [q[0], q[3]], [q[1], q[2]]);
    const [a2, b2] = through(vp2, [q[0], q[1]], [q[3], q[2]]);
    s += poly(hline(r, a1, b1, { noise: 0.3 }), 'ok') + poly(hline(r, a2, b2, { noise: 0.3 }), 'ok');
    for (const p of q) s += dot(p);
    s += dot(c, 2.4, '#2f5f9e');
    s += text(312, 26, '① 4つの角に点', 'lbl', 'end');
    s += text(250, 170, '② 辺を引く', 'lbl', 'start');
    s += text(190, 156, '③ 対角線', 'acc');
    s += text(70, 118, '④ 交点を通る線で\n4つに分ける', 'ok');
    s += text(300, 196, 'どの線もゴースティングで一気に', 'lbl', 'end', 9.5);
    return s;
  };

  FIGS['l1-ellipse-tables'] = (r) => {
    let s = divider() + title(10, '○ よい例', true) + title(170, '× 失敗例', false);
    const row = (x0, x1, y0, y1, bad) => {
      let out = poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], 'thin');
      const ry = (y1 - y0) / 2 - 1.5;
      let x = x0 + 1.5;
      let i = 0;
      while (x < x1 - 14) {
        const rx = Math.min((x1 - 1.5 - x) / 2, ry * (0.45 + ((i * 37) % 10) / 14));
        if (rx < 6) break;
        const gap = bad ? 3 + r() * 6 : 0;
        const cx = x + rx + gap;
        if (cx + rx > x1 - 1) break;
        const cy = bad ? (y0 + y1) / 2 + (r() - 0.5) * 6 : (y0 + y1) / 2;
        out += poly(handEllipse(r, cx, cy, rx * (bad ? 0.88 : 1), ry * (bad ? 0.82 : 1), bad ? (r() - 0.5) * 0.3 : 0,
          { turns: bad ? 1.1 : 2.2, lumpy: bad ? 0.14 : 0, jit: 0.04 }), 'soft');
        x = cx + rx;
        i++;
      }
      return out;
    };
    s += row(10, 150, 28, 78) + row(10, 150, 82, 126) + row(10, 150, 130, 164);
    s += text(12, 184, '枠と隣の楕円に接する・2〜3周', 'ok');
    s += row(170, 310, 28, 78, true) + row(170, 310, 82, 126, true) + row(170, 310, 130, 164, true);
    s += text(172, 184, 'すき間がある・形がゆがむ', 'bad');
    return s;
  };

  FIGS['l1-ellipses-in-planes'] = (r) => {
    let s = divider() + title(10, '○ よい例', true) + title(170, '× 失敗例', false);
    const q1 = [[22, 44], [128, 34], [148, 104], [14, 116]];
    const q2 = [[40, 128], [140, 136], [124, 184], [30, 178]];
    for (const q of [q1, q2]) {
      for (let i = 0; i < 4; i++) s += poly(hline(r, q[i], q[(i + 1) % 4]), 'ink');
      s += poly(ellipseInQuad(r, q), 'soft');
    }
    s += text(152, 196, '4辺すべてに接する', 'ok', 'end');
    const q3 = [[182, 44], [288, 34], [308, 104], [174, 116]];
    for (let i = 0; i < 4; i++) s += poly(hline(r, q3[i], q3[(i + 1) % 4]), 'ink');
    s += poly(handEllipse(r, 240, 76, 40, 20, -0.05, { turns: 1.1, lumpy: 0.12 }), 'bad');
    s += text(182, 140, '辺から離れている・\n遠近と合わない向き', 'bad');
    return s;
  };

  FIGS['l1-funnels'] = (r) => {
    let s = title(10, '○ よい例', true);
    const A = [70, 176], B = [262, 34];
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy);
    const ux = dx / L, uy = dy / L;
    const rot = Math.atan2(uy, ux) + Math.PI / 2; // 長い軸は中心線に直角
    s += poly([[A[0] - ux * 10, A[1] - uy * 10], [B[0] + ux * 10, B[1] + uy * 10]], 'ghost');
    const ends = [[], []];
    for (let i = 0; i < 5; i++) {
      const t = 0.08 + i * 0.21;
      const c = [A[0] + dx * t, A[1] + dy * t];
      const R = 16 + i * 9, deg = 0.22 + i * 0.07;
      s += poly(handEllipse(r, c[0], c[1], R, R * deg, rot, { turns: 2, jit: 0.03 }), 'soft');
      ends[0].push([c[0] + Math.cos(rot) * R, c[1] + Math.sin(rot) * R]);
      ends[1].push([c[0] - Math.cos(rot) * R, c[1] - Math.sin(rot) * R]);
    }
    s += poly(ends[0], 'ink') + poly(ends[1], 'ink');
    s += text(20, 40, '楕円の短い軸を、\n中心線（点線）にそろえる', 'acc');
    s += text(200, 150, '奥へ行くほど\n楕円の開きが変わる', 'lbl');
    return s;
  };

  FIGS['l1-plotted'] = (r) => {
    let s = title(10, '○ 手順の見本', true);
    const hy = 52, VL = [12, hy], VR = [308, hy];
    s += poly([[4, hy], [316, hy]], 'thin') + dot(VL, 2.6, '#2f5f9e') + dot(VR, 2.6, '#2f5f9e');
    s += text(16, hy - 8, '消失点', 'acc') + text(304, hy - 8, '消失点', 'acc', 'end') + text(160, hy - 6, '地平線（目の高さ）', 'lbl', 'middle');
    const Ft = [156, 102], Fb = [156, 176];
    const at = (p, vp, x) => intersect(p, vp, [x, 0], [x, 1]);
    const Lt = at(Ft, VL, 92), Lb = at(Fb, VL, 92), Rt = at(Ft, VR, 232), Rb = at(Fb, VR, 232);
    const Bt = intersect(Lt, VR, Rt, VL), Bb = intersect(Lb, VR, Rb, VL);
    for (const p of [Lt, Lb, Bt, Bb]) s += poly([p, VR], 'thin');
    for (const p of [Rt, Rb, Bt, Bb]) s += poly([p, VL], 'thin');
    const E = (a, b, sty = 'ink') => poly(hline(r, a, b, { noise: 0.3 }), sty);
    s += E(Ft, Fb) + E(Lt, Lb) + E(Rt, Rb) + E(Ft, Lt) + E(Ft, Rt) + E(Fb, Lb) + E(Fb, Rb) + E(Lt, Bt) + E(Rt, Bt);
    s += E(Bt, Bb, 'hid') + E(Lb, Bb, 'hid') + E(Rb, Bb, 'hid');
    s += text(250, 150, '隠れた辺も\n点線で描く', 'lbl');
    s += text(20, 120, '辺はすべて\n消失点へ向かう', 'acc');
    return s;
  };

  FIGS['l1-rough'] = (r) => {
    let s = title(10, '○ 確かめ方', true);
    const hy = 46, VP = [160, hy];
    s += poly([[4, hy], [316, hy]], 'thin') + dot(VP, 2.8, '#2f5f9e') + text(166, hy - 6, '消失点', 'acc');
    const boxes = [[22, 104, 70, 46, 0.22], [128, 136, 66, 46, 0.25], [228, 92, 72, 52, 0.2]];
    for (const [x, y, w, h, k] of boxes) {
      const front = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
      const err = () => (r() - 0.5) * 0.14; // 少しずれた奥行きの線
      const back = front.map((p) => {
        const e = err();
        const vx = VP[0] - p[0], vy = VP[1] - p[1];
        return [p[0] + (vx * Math.cos(e) - vy * Math.sin(e)) * k, p[1] + (vx * Math.sin(e) + vy * Math.cos(e)) * k];
      });
      // のばした線（ずれが見える）
      for (let i = 0; i < 4; i++) {
        const p = front[i], b = back[i];
        const t = (hy - p[1]) / (b[1] - p[1]);
        if (t > 1 && t < 12) s += poly([b, [p[0] + (b[0] - p[0]) * t, hy]], 'badthin');
      }
      for (let i = 0; i < 4; i++) s += poly(hline(r, front[i], front[(i + 1) % 4], { noise: 0.3 }), 'ink');
      for (let i = 0; i < 4; i++) s += poly(hline(r, front[i], back[i], { noise: 0.3 }), 'ink');
      for (let i = 0; i < 4; i++) s += poly(hline(r, back[i], back[(i + 1) % 4], { noise: 0.3 }), 'soft');
    }
    s += text(12, 196, '奥行きの辺をのばして（赤い点線）、消失点からどれだけずれたかを見る', 'bad', 'start', 9.5);
    return s;
  };

  FIGS['l1-rotated'] = (r) => {
    let s = title(10, '○ 少しずつ回す', true);
    const yaws = [-50, -25, 0, 25, 50];
    yaws.forEach((yaw, i) => {
      for (const [pitch, cy] of [[24, 70], [-18, 148]]) {
        const g = boxGeo({ yaw, pitch, persp: 0.35, cx: 36 + i * 58, cy, scale: 22 });
        s += drawBox(r, g, { hidden: true });
      }
    });
    s += poly([[40, 190], [280, 190]], 'acc') + arrowHead([280, 190], [1, 0]);
    s += text(160, 186, '隣どうしの差は小さく', 'acc', 'middle');
    s += text(316, 30, '上から見た箱', 'lbl', 'end') + text(316, 110, '下から見た箱', 'lbl', 'end');
    return s;
  };

  FIGS['l1-organic'] = (r) => {
    let s = title(10, '○ よい例', true);
    const specs = [
      [286, 40, 15, 30, -20, 10], [246, 60, 21, -40, 25, -15], [198, 82, 28, 15, -10, 20],
      [138, 108, 36, 50, 30, 5], [70, 140, 44, -25, 15, -10], [178, 150, 26, 65, -25, 25],
    ];
    for (const [cx, cy, sc, yaw, pitch, roll] of specs) {
      s += drawBox(r, boxGeo({ yaw, pitch, roll, persp: 0.4, cx, cy, scale: sc, w: 1.2, h: 0.8, d: 1 }));
    }
    s += text(214, 146, '手前は大きく、\n奥は小さく。\n重なりで前後を\nはっきりさせる', 'lbl');
    return s;
  };

  FIGS['c250-boxes'] = (r) => {
    let s = title(10, '○ 確かめ方', true);
    const g = boxGeo({ yaw: 38, pitch: 24, roll: 0, persp: 0.75, cx: 96, cy: 104, scale: 40 });
    const sty = ['c1', 'c2', 'c3'];
    for (let axis = 0; axis < 3; axis++) {
      for (const e of g.edges.filter((x) => x.axis === axis)) {
        // 同じ向きの辺は、のばすと1点に集まる。のばす向きは、辺が短くなる側
        const others = g.edges.filter((x) => x.axis === axis && x !== e);
        const vp = intersect(e.p[0], e.p[1], others[0].p[0], others[0].p[1]);
        if (!vp) continue;
        const near = Math.hypot(vp[0] - e.p[0][0], vp[1] - e.p[0][1]) < Math.hypot(vp[0] - e.p[1][0], vp[1] - e.p[1][1]) ? e.p[0] : e.p[1];
        const dx = vp[0] - near[0], dy = vp[1] - near[1], L = Math.hypot(dx, dy);
        const len = Math.min(L, 110);
        s += poly([near, [near[0] + (dx / L) * len, near[1] + (dy / L) * len]], sty[axis]);
      }
    }
    s += drawBox(r, g, { hidden: true, fill: false });
    s += text(214, 36, '同じ向きの4本の辺を\nのばすと、遠くで\n1点に集まっていく', 'lbl');
    s += text(12, 176, '集まらずに開いたり、交差したりしていたら、次の箱で直す', 'bad', 'start', 9.5);
    return s;
  };

  FIGS['l2-arrows'] = (r) => {
    let s = title(10, '○ よい例', true);
    const P = [[26, 164], [170, 214], [110, 18], [292, 64]];
    const bez = (t) => {
      const u = 1 - t;
      return [0, 1].map((k) => u * u * u * P[0][k] + 3 * u * u * t * P[1][k] + 3 * u * t * t * P[2][k] + t * t * t * P[3][k]);
    };
    const N = 80, e1 = [], e2 = [], mid = [];
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * 0.93;
      const c = bez(t), c2 = bez(Math.min(1, t + 0.01));
      const dx = c2[0] - c[0], dy = c2[1] - c[1], L = Math.hypot(dx, dy) || 1;
      const w = 15 * (1 - 0.72 * t);
      const tw = Math.max(-1, Math.min(1, (0.56 - t) / 0.07)); // ここでねじれて裏返る
      const k = w * (Math.abs(tw) < 1 ? Math.sin((tw * Math.PI) / 2) : Math.sign(tw));
      e1.push([c[0] - (dy / L) * k, c[1] + (dx / L) * k]);
      e2.push([c[0] + (dy / L) * k, c[1] - (dx / L) * k]);
      mid.push(c);
    }
    s += poly(e1, 'ink') + poly(e2, 'ink');
    const tip = bez(1), base = bez(0.93), b2 = bez(0.925);
    const dx = base[0] - b2[0], dy = base[1] - b2[1], L = Math.hypot(dx, dy) || 1;
    const hw = 15 * (1 - 0.72 * 0.93) * 1.9;
    s += poly([[base[0] - (dy / L) * hw, base[1] + (dx / L) * hw], tip, [base[0] + (dy / L) * hw, base[1] - (dx / L) * hw]], 'ink');
    s += poly(mid, 'ghost');
    s += text(12, 112, '手前は太く', 'lbl') + text(316, 118, '奥へ行くほど細く', 'lbl', 'end');
    s += text(156, 136, 'ねじれて裏返るところで\n向きの変化を見せる', 'acc');
    return s;
  };

  FIGS['l2-sausage'] = (r) => {
    let s = title(10, '○ よい例', true);
    const P = [[66, 140], [120, 162], [200, 70], [264, 76]];
    const bez = (t) => {
      const u = 1 - t;
      return [0, 1].map((k) => u * u * u * P[0][k] + 3 * u * u * t * P[1][k] + 3 * u * t * t * P[2][k] + t * t * t * P[3][k]);
    };
    const R = 22, N = 80;
    const side = [[], []], center = [];
    const frame = (t) => {
      const c = bez(t), c2 = bez(Math.min(1, t + 0.005)), c0 = bez(Math.max(0, t - 0.005));
      const dx = c2[0] - c0[0], dy = c2[1] - c0[1], L = Math.hypot(dx, dy) || 1;
      return { c, tx: dx / L, ty: dy / L };
    };
    for (let i = 0; i <= N; i++) {
      const { c, tx, ty } = frame(i / N);
      side[0].push([c[0] - ty * R, c[1] + tx * R]);
      side[1].push([c[0] + ty * R, c[1] - tx * R]);
      center.push(c);
    }
    // 両端は球（外側の半円）
    const cap = (t, dir) => {
      const { c, tx, ty } = frame(t);
      const a = Math.atan2(tx * dir, -ty * dir);
      return ellipsePts(c[0], c[1], R, R, 0, a, a + Math.PI, 40);
    };
    s += poly(side[0], 'ink') + poly(side[1], 'ink') + poly(cap(0, 1), 'ink') + poly(cap(1, -1), 'ink');
    s += poly(center, 'ghost');
    // 輪郭線：中心線に直角な楕円の手前半分。開き具合は少しずつ変わる
    for (let i = 1; i <= 5; i++) {
      const t = i / 6;
      const { c, tx, ty } = frame(t);
      const deg = 0.18 + 0.5 * t;
      const rot = Math.atan2(tx, -ty);
      s += poly(ellipsePts(c[0], c[1], R, R * deg, rot, 0, Math.PI, 36), 'acc');
    }
    s += text(14, 40, '輪郭線は、表面を\n回り込むように引く', 'acc');
    s += text(196, 150, '楕円の開き具合は\n少しずつ変わる', 'lbl');
    s += text(300, 196, '両端は同じ大きさの球', 'lbl', 'end', 9.5);
    return s;
  };

  FIGS['free:head'] = (r) => {
    let s = title(10, '○ 頭を球と十字線で捉える', true);
    const heads = [[-40, 12, 0, 60], [0, -18, 0, 160], [45, 22, -10, 260]];
    for (const [yaw, pitch, roll, cx] of heads) {
      const h = G.head({ yaw, pitch, roll, persp: 0.25, cx, cy: 100, scale: 38 });
      s += poly(ellipsePts(h.outline.cx, h.outline.cy, h.outline.r, h.outline.r), 'ink');
      for (const l of h.lines) {
        if (l.kind === 'nose') continue;
        s += poly(l.points, l.hidden ? 'hid' : l.kind === 'eye' ? 'ok' : 'acc');
      }
    }
    s += text(160, 166, '縦の線＝顔の中心線、横の線＝目の高さ', 'lbl', 'middle');
    s += text(160, 184, '向きが変わると、2本の線の曲がり方が変わる', 'lbl', 'middle');
    return s;
  };

  FIGS['free:body'] = (r) => {
    let s = title(10, '○ 箱とソーセージ型で組む', true);
    const chest = boxGeo({ yaw: 25, pitch: 12, roll: -6, persp: 0.3, cx: 150, cy: 70, scale: 24, w: 1.3, h: 1.3, d: 0.75 });
    const hips = boxGeo({ yaw: -12, pitch: 12, roll: 8, persp: 0.3, cx: 156, cy: 118, scale: 20, w: 1.3, h: 0.8, d: 0.8 });
    /** ソーセージ型（a→b、太さ w） */
    const limb = (a, b, w) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      const nx = (-dy / L) * w, ny = (dx / L) * w;
      const ang = Math.atan2(ny, nx);
      return polygon([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]])
        + poly(hline(r, [a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny]), 'ink')
        + poly(hline(r, [a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny]), 'ink')
        + poly(ellipsePts(a[0], a[1], w, w, 0, ang, ang + Math.PI, 16), 'ink')
        + poly(ellipsePts(b[0], b[1], w, w, 0, ang + Math.PI, ang + TAU, 16), 'ink');
    };
    // 腕と脚（肩・ひじ・手首、股・ひざ・足首）
    s += limb([146, 130], [136, 158], 7) + limb([136, 158], [130, 190], 6);
    s += limb([168, 128], [182, 156], 7) + limb([182, 156], [190, 188], 6);
    s += limb([128, 58], [112, 86], 5.5) + limb([112, 86], [104, 114], 5);
    s += limb([172, 56], [194, 80], 5.5) + limb([194, 80], [212, 104], 5);
    s += drawBox(r, hips) + drawBox(r, chest);
    s += poly(hline(r, [150, 40], [148, 50]), 'ink');
    s += `<circle cx="150" cy="27" r="13" fill="#fff"/>` + poly(ellipsePts(150, 27, 13, 13), 'ink') + poly(ellipsePts(150, 27, 13, 13 * 0.3, 0, 0, Math.PI, 20), 'ok');
    s += text(226, 60, '胸は箱', 'lbl') + text(226, 120, '腰も箱\n（向きを変える）', 'lbl') + text(20, 110, '腕と脚は\nソーセージ型', 'lbl');
    return s;
  };

  // ---------- 見るところ ----------
  const NOTES = {
    'l1-superimposed': ['始点をそろえることに集中する。終わりは少しはみ出してよい', '線の速さは一定に。ゆっくり引くと揺れる'],
    'l1-ghosted-lines': ['点を打つ → 線の上で素振り → 一気に引く、の3つの手順を毎回くり返す', '点に届かなくても、まっすぐで迷いのない線を優先する'],
    'l1-ghosted-planes': ['4つの角に点を打ち、辺 → 対角線 → 交点を通る線の順に引く', '交点を通る線は、向かい合う辺と同じ消失点へ向かう'],
    'l1-ellipse-tables': ['楕円どうし、楕円と枠が接するように並べる', '2〜3周なぞるように回して、なめらかな形にする'],
    'l1-ellipses-in-planes': ['平面の4辺すべてに接する楕円を描く', 'ずれても描き直さず、次の平面で合わせる'],
    'l1-funnels': ['すべての楕円の短い軸を、中心線にそろえる', '中心線から離れるほど、楕円の開き具合を変える'],
    'l1-plotted': ['地平線と消失点を先に決め、すべての辺を消失点へ向ける', '隠れた辺も描いて、箱の形を確かめる'],
    'l1-rough': ['奥行きの辺は消失点へ向ける（横と縦の辺はまっすぐ水平・垂直）', '描いたあとで辺をのばし、消失点からのずれを確かめる'],
    'l1-rotated': ['隣どうしの箱は、少しだけ回した向きにする', '頭の中で立体を回す練習。正確さより、回っている感じを優先'],
    'l1-organic': ['大きさと向きを変えて、手前から奥へ流れるように置く', '重なりで前後関係をはっきりさせる'],
    'c250-boxes': ['描き終えたら、同じ向きの辺を色を変えてのばす', 'のばした線が遠くで集まっているかを見て、次の箱で直す'],
    'l2-arrows': ['奥へ行くほど細く、間隔も狭くする', 'ねじれや重なりで、空間の中の向きの変化を見せる'],
    'l2-sausage': ['両端は同じ大きさの球、途中の太さもそろえる', '輪郭線は中心線に直角な楕円。開き具合は少しずつ変える'],
    'free:head': ['まず球、次に顔の中心線と目の高さの線を入れる', '向きによって2本の線がどう曲がるかを見る（頭の角度ドリルで答え合わせできる）'],
    'free:body': ['胸と腰を箱で置き、向きを少し変えて体のひねりを出す', '腕と脚はソーセージ型で、関節の位置を決めてから服を着せる'],
  };

  const FREE_FIG = { '頭部の立体': 'free:head', '箱と円柱で人体を組む': 'free:body' };

  const has = (id) => !!FIGS[id];
  /** SVG（id ごとに乱数の種を決めているので、毎回同じ絵になる） */
  function svg(id, cls = 'ex-svg') {
    const fn = FIGS[id];
    if (!fn) return '';
    const body = fn(rng(seedOf(id)));
    return `<svg class="${cls}" viewBox="0 0 ${VW} ${VH}" xmlns="http://www.w3.org/2000/svg" role="img" font-family="inherit"><rect width="${VW}" height="${VH}" fill="#fffdf8"/>${body}</svg>`;
  }
  const notes = (id) => NOTES[id] || [];
  const forFree = (title) => FREE_FIG[title] || null;

  /** 乱数の種（id ごとに決まる） */
  function seedOf(id) {
    let seed = 7;
    for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    return seed;
  }
  // 動きで見る手順（demo.js）が、同じ形の計算を使う
  const lib = { rng, seedOf, hline, ellipsePts, handEllipse, intersect, homography, ellipseInQuad, boxGeo, STY, COLORS, VW, VH };

  return { has, svg, notes, forFree, ids: () => Object.keys(FIGS), homography, intersect, lib };
})();

if (typeof module !== 'undefined') module.exports = Examples;
