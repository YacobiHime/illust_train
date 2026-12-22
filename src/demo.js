'use strict';
// 動きで見る手順。お手本の図（examples.js）を、描く順番どおりにアニメーションで見せる。
// ペンの動き（素振り＝紙に付けずに動かす、一気に引く、ゆっくり引くと揺れる）も見える。
// どれもこのアプリで描いた説明用の図で、Drawabox の作例を写したものではない。
//
// Demo.has(id) / Demo.script(id) … 手順のデータ（テストで使う）
// Demo.player(el, id, { loop }) … el の中で再生する（画面のみ）

const Demo = (() => {
  const Ex = typeof Examples !== 'undefined' ? Examples : require('./examples.js');
  const G = typeof Guide !== 'undefined' ? Guide : require('./guide.js');
  const { rng, seedOf, hline, ellipsePts, handEllipse, intersect, ellipseInQuad, boxGeo } = Ex.lib;
  const TAU = Math.PI * 2;
  const GAP = 140; // 動きと動きのあいだ（ミリ秒）
  const STEP_PAUSE = 1100; // 手順と手順のあいだ
  const END_HOLD = 2600; // 最後の手順のあと、くり返す前に止めておく時間

  // ---------- 動きの部品 ----------
  const lenOf = (pts) => {
    let s = 0;
    for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return s;
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  /** 線を引く。speed … 'fast'（迷わず一気に）・'slow'（ゆっくり＝失敗例）・数（ミリ秒） */
  const line = (pts, sty = 'ink', speed = 'fast') => {
    const L = lenOf(pts);
    const ms = typeof speed === 'number' ? speed : speed === 'slow' ? clamp(L * 16, 1400, 2800) : clamp(L * 2.6, 160, 1100);
    return { t: 'line', pts, sty, ms };
  };
  /** 線の上で素振り（紙には付けない）。reps … 往復の回数。loop … 楕円のように同じ向きに回す */
  const ghost = (pts, reps = 2, loop = false) => {
    const pass = clamp(lenOf(pts) * 3, 260, 1000);
    return { t: 'ghost', pts, reps, loop, ms: Math.round(pass * (loop ? reps : reps * 2)) };
  };
  const dot = (p, c = '#2b2b2b', r = 2.4) => ({ t: 'dot', p, c, r, ms: 240 });
  /** 文字（\n で改行）。c … lbl / ok / bad / acc */
  const label = (x, y, s, c = 'lbl', { anchor = 'start', size = 10.5, bold = false } = {}) => ({ t: 'label', x, y, s, c, anchor, size, bold, ms: 300 });
  const head = (x, s, good) => label(x, 15, s, good ? 'ok' : 'bad', { size: 11.5, bold: true });
  /** 白く塗る（箱の面。後ろの線を隠す） */
  const fill = (pts) => ({ t: 'fill', pts, ms: 0 });
  const divider = () => line([[160, 6], [160, 194]], 'div', 0);
  const edges = (q, sty = 'ink', r = null, ms = 'fast') => q.map((p, i) => line(r ? hline(r, p, q[(i + 1) % q.length], { noise: 0.35 }) : [p, q[(i + 1) % q.length]], sty, ms));
  /** 素振りしてから一気に引く */
  const ghosted = (r, a, b, sty = 'ink', reps = 1) => [ghost([a, b], reps), line(hline(r, a, b, { noise: 0.3 }), sty)];
  /** 箱の辺（見える辺 → 隠れた辺の順）。ms … 1本の時間 */
  const boxOps = (r, g, { hidden = true, ms = 110, sty = 'ink', paint = false } = {}) => {
    const out = paint ? g.faces.map(fill) : [];
    for (const e of g.edges.filter((x) => !x.hidden)) out.push(line(hline(r, e.p[0], e.p[1], { noise: 0.4 }), sty, ms));
    if (hidden) for (const e of g.edges.filter((x) => x.hidden)) out.push(line(hline(r, e.p[0], e.p[1], { noise: 0.4 }), 'hid', ms));
    return out;
  };

  // ---------- 図ごとの手順 ----------
  const S = {};

  S['l1-superimposed'] = (r) => {
    const A = [22, 160], B = [140, 62];
    const L = Math.hypot(B[0] - A[0], B[1] - A[1]), ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L;
    const more = [];
    for (let i = 0; i < 7; i++) {
      const a = [A[0] + (r() - 0.5) * 1.2, A[1] + (r() - 0.5) * 1.2];
      const ext = r() * 12, side = (r() - 0.5) * 7;
      more.push(line(hline(r, a, [B[0] + ux * ext - uy * side, B[1] + uy * ext + ux * side], { noise: 0.3 }), 'soft'));
    }
    const bad = [];
    for (let i = 0; i < 4; i++) {
      const a = [182 + (r() - 0.5) * 14, 160 + (r() - 0.5) * 14];
      const b = [300 + (r() - 0.5) * 14, 62 + (r() - 0.5) * 14];
      bad.push(line(hline(r, a, b, { noise: 2.2, bow: (r() - 0.5) * 6, n: 40 }), 'soft', i ? 900 : 'slow'));
    }
    return [
      { cap: '① 始点を決めて、1本目を一定の速さで引く', ops: [divider(), head(10, '○ よい例', true), dot(A, '#2f7d4f', 2.6), line(hline(r, A, B, { noise: 0.3 }), 'soft')] },
      { cap: '② 同じ始点から、同じ線を何度も重ねる（8回ほど）', ops: [...more, label(24, 178, '始点はそろえる', 'ok'), label(26, 52, '終わりは少し\nはみ出してよい')] },
      { cap: '× 失敗例：ゆっくり引くと揺れて、始点もばらける', ops: [head(170, '× 失敗例', false), ...bad, label(182, 182, '始点がばらける・\nゆっくり引いて揺れる', 'bad')] },
    ];
  };

  S['l1-ghosted-lines'] = (r) => {
    const A = [24, 150], B = [138, 78];
    return [
      { cap: '① 線の両端に、点を2つ打つ', ops: [divider(), head(10, '○ 手順', true), dot(A), dot(B), label(14, 168, '① 点を2つ打つ')] },
      { cap: '② ペンを紙から浮かせたまま、線の上で何度か素振りする', ops: [ghost([A, B], 3), label(34, 76, '② 浮かせて\n素振り', 'acc')] },
      { cap: '③ 迷わず一気に引く（点に届かなくてもよい）', ops: [line(hline(r, A, [B[0] + 4, B[1] - 2.5], { noise: 0.25 })), label(70, 140, '③ 一気に引く')] },
      { cap: '× 点に合わせようとゆっくり引くと、線が揺れる', ops: [head(170, '比べる', true), dot([180, 100]), dot([300, 52]), line(hline(r, [180, 100], [300, 52], { noise: 2.6, n: 40 }), 'bad', 'slow'), label(196, 112, '× 合わせようとして\nゆっくり → 揺れる', 'bad')] },
      { cap: '○ 少し外れても、まっすぐで迷いのない線ならよい', ops: [dot([180, 170]), dot([300, 128]), ghost([[180, 170], [300, 128]], 1), line(hline(r, [180, 170], [297, 136], { noise: 0.25 }), 'ok'), label(184, 188, '○ 外れてもまっすぐならよい', 'ok')] },
    ];
  };

  S['l1-ghosted-planes'] = (r) => {
    const q = [[62, 52], [246, 36], [286, 150], [40, 172]];
    const c = intersect(q[0], q[2], q[1], q[3]);
    const vp1 = intersect(q[0], q[1], q[3], q[2]);
    const vp2 = intersect(q[0], q[3], q[1], q[2]);
    const through = (vp, e1, e2) => {
      const dir = vp ? vp : [c[0] + (e1[1][0] - e1[0][0]), c[1] + (e1[1][1] - e1[0][1])];
      return [intersect(c, dir, e1[0], e1[1]), intersect(c, dir, e2[0], e2[1])];
    };
    const [a1, b1] = through(vp1, [q[0], q[3]], [q[1], q[2]]);
    const [a2, b2] = through(vp2, [q[0], q[1]], [q[3], q[2]]);
    const side = [];
    for (let i = 0; i < 4; i++) side.push(...ghosted(r, q[i], q[(i + 1) % 4], 'ink', i ? 1 : 2));
    return [
      { cap: '① 平面の4つの角に点を打つ', ops: [head(10, '○ 手順', true), ...q.map((p) => dot(p)), label(312, 26, '① 4つの角に点', 'lbl', { anchor: 'end' })] },
      { cap: '② 辺を1本ずつ、素振りしてから一気に引く', ops: [...side, label(250, 170, '② 辺を引く')] },
      { cap: '③ 対角線も同じように引く', ops: [...ghosted(r, q[0], q[2], 'acc'), ...ghosted(r, q[1], q[3], 'acc'), dot(c, '#2f5f9e'), label(190, 156, '③ 対角線', 'acc')] },
      { cap: '④ 交点を通る線で4つに分ける（向かい合う辺と同じ向きへ）', ops: [...ghosted(r, a1, b1, 'ok'), ...ghosted(r, a2, b2, 'ok'), label(70, 118, '④ 交点を通る線で\n4つに分ける', 'ok')] },
    ];
  };

  /** 楕円の表の1列（よい例は隣と枠に接する。失敗例はすき間とゆがみ） */
  function tableRow(r, x0, x1, y0, y1, bad) {
    const out = [];
    const ry = (y1 - y0) / 2 - 1.5;
    let x = x0 + 1.5, i = 0;
    while (x < x1 - 14) {
      const rx = Math.min((x1 - 1.5 - x) / 2, ry * (0.45 + ((i * 37) % 10) / 14));
      if (rx < 6) break;
      const gap = bad ? 3 + r() * 6 : 0;
      const cx = x + rx + gap;
      if (cx + rx > x1 - 1) break;
      const cy = bad ? (y0 + y1) / 2 + (r() - 0.5) * 6 : (y0 + y1) / 2;
      out.push({ cx, cy, rx: rx * (bad ? 0.88 : 1), ry: ry * (bad ? 0.82 : 1), rot: bad ? (r() - 0.5) * 0.3 : 0, turns: bad ? 1.1 : 2.2, lumpy: bad ? 0.14 : 0 });
      x = cx + rx;
      i++;
    }
    return out;
  }
  const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

  S['l1-ellipse-tables'] = (r) => {
    const rows = [[28, 78], [82, 126], [130, 164]];
    const good = rows.map(([a, b]) => tableRow(r, 10, 150, a, b, false));
    const bad = rows.map(([a, b]) => tableRow(r, 170, 310, a, b, true));
    const el = (e, ms) => line(handEllipse(r, e.cx, e.cy, e.rx, e.ry, e.rot, { turns: e.turns, lumpy: e.lumpy, jit: 0.04 }), 'soft', ms);
    const first = good[0][0];
    return [
      { cap: '① 枠を描いて、横に区切る', ops: [divider(), head(10, '○ よい例', true), ...rows.flatMap(([a, b]) => edges(rect(10, a, 150, b), 'thin', null, 260))] },
      { cap: '② 腕全体で空中で回してから（素振り）、2〜3周なぞるように描く', ops: [ghost(ellipsePts(first.cx, first.cy, first.rx, first.ry), 2, true), el(first, 1100)] },
      { cap: '③ 隣の楕円と枠に接するように並べていく', ops: [...good.flat().slice(1).map((e) => el(e, 520)), label(12, 184, '枠と隣の楕円に接する・2〜3周', 'ok')] },
      { cap: '× 失敗例：すき間がある・形がゆがむ・1周だけ', ops: [head(170, '× 失敗例', false), ...rows.flatMap(([a, b]) => edges(rect(170, a, 310, b), 'thin', null, 0)), ...bad.flat().map((e) => el(e, 420)), label(172, 184, 'すき間がある・形がゆがむ', 'bad')] },
    ];
  };

  S['l1-ellipses-in-planes'] = (r) => {
    const q1 = [[22, 44], [128, 34], [148, 104], [14, 116]];
    const q2 = [[40, 128], [140, 136], [124, 184], [30, 178]];
    const q3 = [[182, 44], [288, 34], [308, 104], [174, 116]];
    const inQ = (q) => [ghost(ellipseInQuad(r, q, { turns: 1 }), 2, true), line(ellipseInQuad(r, q), 'soft', 1100)];
    return [
      { cap: '① 平面を描く（ゴースティング平面と同じ手順）', ops: [divider(), head(10, '○ よい例', true), ...edges(q1, 'ink', r)] },
      { cap: '② 4辺すべてに接するように、素振りしてから楕円を描く', ops: [...inQ(q1)] },
      { cap: '③ 形や向きの違う平面でも、くり返す', ops: [...edges(q2, 'ink', r), ...inQ(q2), label(152, 196, '4辺すべてに接する', 'ok', { anchor: 'end' })] },
      { cap: '× 失敗例：辺から離れている・平面の遠近と向きが合わない', ops: [head(170, '× 失敗例', false), ...edges(q3, 'ink', r, 0), line(handEllipse(r, 240, 76, 40, 20, -0.05, { turns: 1.1, lumpy: 0.12 }), 'bad', 900), label(182, 140, '辺から離れている・\n遠近と合わない向き', 'bad')] },
    ];
  };

  S['l1-funnels'] = (r) => {
    const A = [70, 176], B = [262, 34];
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy);
    const ux = dx / L, uy = dy / L;
    const rot = Math.atan2(uy, ux) + Math.PI / 2;
    const els = [], ends = [[], []], axes = [];
    for (let i = 0; i < 5; i++) {
      const t = 0.08 + i * 0.21;
      const c = [A[0] + dx * t, A[1] + dy * t];
      const R = 16 + i * 9, deg = 0.22 + i * 0.07;
      els.push(line(handEllipse(r, c[0], c[1], R, R * deg, rot, { turns: 2, jit: 0.03 }), 'soft', 700));
      axes.push([[c[0] - ux * R * deg, c[1] - uy * R * deg], [c[0] + ux * R * deg, c[1] + uy * R * deg]]);
      ends[0].push([c[0] + Math.cos(rot) * R, c[1] + Math.sin(rot) * R]);
      ends[1].push([c[0] - Math.cos(rot) * R, c[1] - Math.sin(rot) * R]);
    }
    return [
      { cap: '① 中心線を1本引く', ops: [head(10, '○ よい例', true), ...ghosted(r, [A[0] - ux * 10, A[1] - uy * 10], [B[0] + ux * 10, B[1] + uy * 10], 'ghost')] },
      { cap: '② 楕円の短い軸を中心線に重ねて、楕円を並べる', ops: [...els.flatMap((e, i) => [e, line(axes[i], 'acc', 160)]), label(20, 40, '楕円の短い軸を、\n中心線（点線）にそろえる', 'acc')] },
      { cap: '③ 楕円の端をつないで、漏斗の形にする', ops: [line(ends[0], 'ink', 700), line(ends[1], 'ink', 700), label(200, 150, '奥へ行くほど\n楕円の開きが変わる')] },
    ];
  };

  S['l1-plotted'] = (r) => {
    const hy = 52, VL = [12, hy], VR = [308, hy];
    const Ft = [156, 102], Fb = [156, 176];
    const at = (p, vp, x) => intersect(p, vp, [x, 0], [x, 1]);
    const Lt = at(Ft, VL, 92), Lb = at(Fb, VL, 92), Rt = at(Ft, VR, 232), Rb = at(Fb, VR, 232);
    const Bt = intersect(Lt, VR, Rt, VL), Bb = intersect(Lb, VR, Rb, VL);
    const E = (a, b, sty = 'ink') => line(hline(r, a, b, { noise: 0.3 }), sty);
    const guide = (a, vp) => line([a, vp], 'thin', 320);
    return [
      { cap: '① 地平線（目の高さ）と、左右の消失点を決める', ops: [head(10, '○ 手順の見本', true), line([[4, hy], [316, hy]], 'thin', 500), dot(VL, '#2f5f9e', 2.6), dot(VR, '#2f5f9e', 2.6), label(16, hy - 8, '消失点', 'acc'), label(304, hy - 8, '消失点', 'acc', { anchor: 'end' }), label(160, hy - 6, '地平線（目の高さ）', 'lbl', { anchor: 'middle' })] },
      { cap: '② いちばん手前の縦の辺を引く', ops: [E(Ft, Fb)] },
      { cap: '③ その両端から、左右の消失点へ補助線を引く', ops: [guide(Ft, VL), guide(Fb, VL), guide(Ft, VR), guide(Fb, VR)] },
      { cap: '④ 左右の縦の辺を決めて、上と下の辺を補助線に沿って引く', ops: [E(Lt, Lb), E(Rt, Rb), E(Ft, Lt), E(Fb, Lb), E(Ft, Rt), E(Fb, Rb), label(20, 120, '辺はすべて\n消失点へ向かう', 'acc')] },
      { cap: '⑤ 奥の角も補助線の交点で決める。隠れた辺は点線で描く', ops: [guide(Lt, VR), guide(Rt, VL), guide(Lb, VR), guide(Rb, VL), E(Lt, Bt), E(Rt, Bt), E(Bt, Bb, 'hid'), E(Lb, Bb, 'hid'), E(Rb, Bb, 'hid'), label(250, 150, '隠れた辺も\n点線で描く')] },
    ];
  };

  S['l1-rough'] = (r) => {
    const hy = 46, VP = [160, hy];
    const boxes = [[22, 104, 70, 46, 0.22], [128, 136, 66, 46, 0.25], [228, 92, 72, 52, 0.2]].map(([x, y, w, h, k]) => {
      const front = rect(x, y, x + w, y + h);
      const back = front.map((p) => {
        const e = (r() - 0.5) * 0.14;
        const vx = VP[0] - p[0], vy = VP[1] - p[1];
        return [p[0] + (vx * Math.cos(e) - vy * Math.sin(e)) * k, p[1] + (vx * Math.sin(e) + vy * Math.cos(e)) * k];
      });
      const ext = [];
      for (let i = 0; i < 4; i++) {
        const p = front[i], b = back[i];
        const t = (hy - p[1]) / (b[1] - p[1]);
        if (t > 1 && t < 12) ext.push(line([b, [p[0] + (b[0] - p[0]) * t, hy]], 'badthin', 380));
      }
      const H = (a, b, sty = 'ink', ms = 'fast') => line(hline(r, a, b, { noise: 0.3 }), sty, ms);
      return {
        front: front.map((p, i) => H(p, front[(i + 1) % 4])),
        depth: front.map((p, i) => H(p, back[i])),
        back: back.map((p, i) => H(p, back[(i + 1) % 4], 'soft')),
        ext,
      };
    });
    const quick = (b) => [...b.front, ...b.depth, ...b.back].map((o) => ({ ...o, ms: 150 }));
    return [
      { cap: '① 地平線と、消失点を1つ決める', ops: [head(10, '○ 確かめ方', true), line([[4, hy], [316, hy]], 'thin', 500), dot(VP, '#2f5f9e', 2.8), label(166, hy - 6, '消失点', 'acc')] },
      { cap: '② 手前の面（横と縦の辺は、まっすぐ水平・垂直）', ops: [...boxes[0].front] },
      { cap: '③ 奥行きの辺を、消失点へ向けて引く', ops: [...boxes[0].depth] },
      { cap: '④ 奥の面を引いて箱にする。ほかの箱も同じように', ops: [...boxes[0].back, ...quick(boxes[1]), ...quick(boxes[2])] },
      { cap: '⑤ 確かめ：奥行きの辺をのばして（赤い点線）、消失点からのずれを見る', ops: [...boxes.flatMap((b) => b.ext), label(12, 196, '奥行きの辺をのばして（赤い点線）、消失点からどれだけずれたかを見る', 'bad', { size: 9.5 })] },
    ];
  };

  S['l1-rotated'] = (r) => {
    const yaws = [-50, -25, 0, 25, 50];
    const row = (pitch, cy, ms) => yaws.map((yaw, i) => boxOps(r, boxGeo({ yaw, pitch, persp: 0.35, cx: 36 + i * 58, cy, scale: 22 }), { ms }));
    const top = row(24, 70, 130), bottom = row(-18, 148, 80);
    return [
      { cap: '① 1つ目の箱を描く（隠れた辺も点線で）', ops: [head(10, '○ 少しずつ回す', true), ...top[0], label(316, 30, '上から見た箱', 'lbl', { anchor: 'end' })] },
      { cap: '② 隣には、少しだけ回した箱を描く', ops: [...top.slice(1).flat()] },
      { cap: '③ 下から見た箱でも、同じように回していく', ops: [...bottom.flat(), label(316, 110, '下から見た箱', 'lbl', { anchor: 'end' })] },
      { cap: '隣どうしの差は小さく。頭の中で箱を回す練習', ops: [line([[40, 190], [280, 190]], 'acc', 500), line([[274.3, 186.7], [280, 190], [274.3, 193.3]], 'acc', 120), label(160, 186, '隣どうしの差は小さく', 'acc', { anchor: 'middle' })] },
    ];
  };

  S['l1-organic'] = (r) => {
    const specs = [
      [286, 40, 15, 30, -20, 10], [246, 60, 21, -40, 25, -15], [198, 82, 28, 15, -10, 20],
      [138, 108, 36, 50, 30, 5], [70, 140, 44, -25, 15, -10], [178, 150, 26, 65, -25, 25],
    ];
    const box = ([cx, cy, sc, yaw, pitch, roll]) =>
      boxOps(r, boxGeo({ yaw, pitch, roll, persp: 0.4, cx, cy, scale: sc, w: 1.2, h: 0.8, d: 1 }), { hidden: false, paint: true, ms: 150 });
    return [
      { cap: '① 流れを決めて、奥の小さな箱から置いていく', ops: [head(10, '○ よい例', true), ...specs.slice(0, 3).flatMap(box)] },
      { cap: '② 手前ほど大きく。向きも少しずつ変える', ops: [...specs.slice(3).flatMap(box)] },
      { cap: '③ 重なりで、どれが手前かをはっきりさせる', ops: [label(214, 146, '手前は大きく、\n奥は小さく。\n重なりで前後を\nはっきりさせる')] },
    ];
  };

  S['c250-boxes'] = (r) => {
    const g = boxGeo({ yaw: 38, pitch: 24, roll: 0, persp: 0.75, cx: 96, cy: 104, scale: 40 });
    const sty = ['c1', 'c2', 'c3'];
    const ext = [[], [], []];
    for (let axis = 0; axis < 3; axis++) {
      for (const e of g.edges.filter((x) => x.axis === axis)) {
        const others = g.edges.filter((x) => x.axis === axis && x !== e);
        const vp = intersect(e.p[0], e.p[1], others[0].p[0], others[0].p[1]);
        if (!vp) continue;
        const near = Math.hypot(vp[0] - e.p[0][0], vp[1] - e.p[0][1]) < Math.hypot(vp[0] - e.p[1][0], vp[1] - e.p[1][1]) ? e.p[0] : e.p[1];
        const far = near === e.p[0] ? e.p[1] : e.p[0];
        const dx = vp[0] - near[0], dy = vp[1] - near[1], L = Math.hypot(dx, dy);
        const len = Math.min(L, 110);
        ext[axis].push(line([far, [near[0] + (dx / L) * len, near[1] + (dy / L) * len]], sty[axis], 420));
      }
    }
    return [
      { cap: '① 箱を1つ描く（隠れた辺も点線で）', ops: [head(10, '○ 確かめ方', true), ...boxOps(r, g, { ms: 200 })] },
      { cap: '② 描き終えたら、同じ向きの辺を色を変えてのばす（まず横の4本）', ops: [...ext[0]] },
      { cap: '③ 縦の4本', ops: [...ext[1]] },
      { cap: '④ 奥行きの4本。遠くで1点に集まっていけばよい', ops: [...ext[2], label(214, 36, '同じ向きの4本の辺を\nのばすと、遠くで\n1点に集まっていく')] },
      { cap: '集まらずに開いたり交差したりしていたら、次の箱で直す', ops: [label(12, 176, '集まらずに開いたり、交差したりしていたら、次の箱で直す', 'bad', { size: 9.5 })] },
    ];
  };

  S['l2-arrows'] = () => {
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
      const tw = Math.max(-1, Math.min(1, (0.56 - t) / 0.07));
      const k = w * (Math.abs(tw) < 1 ? Math.sin((tw * Math.PI) / 2) : Math.sign(tw));
      e1.push([c[0] - (dy / L) * k, c[1] + (dx / L) * k]);
      e2.push([c[0] + (dy / L) * k, c[1] - (dx / L) * k]);
      mid.push(c);
    }
    const tip = bez(1), base = bez(0.93), b2 = bez(0.925);
    const dx = base[0] - b2[0], dy = base[1] - b2[1], L = Math.hypot(dx, dy) || 1;
    const hw = 15 * (1 - 0.72 * 0.93) * 1.9;
    const arrow = [[base[0] - (dy / L) * hw, base[1] + (dx / L) * hw], tip, [base[0] + (dy / L) * hw, base[1] - (dx / L) * hw]];
    return [
      { cap: '① 空間を流れる線を1本、素振りしてから一気に引く', ops: [head(10, '○ よい例', true), ghost(mid, 1), line(mid, 'ghost', 900)] },
      { cap: '② 両側の線を引く。手前は太く、奥へ行くほど細く', ops: [line(e1, 'ink', 1100), line(e2, 'ink', 1100), label(12, 112, '手前は太く'), label(316, 118, '奥へ行くほど細く', 'lbl', { anchor: 'end' })] },
      { cap: '③ ねじれて裏返るところで、向きの変化を見せる。最後に矢じり', ops: [line(arrow, 'ink', 400), label(156, 136, 'ねじれて裏返るところで\n向きの変化を見せる', 'acc')] },
    ];
  };

  S['l2-sausage'] = () => {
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
    const cap = (t, dir) => {
      const { c, tx, ty } = frame(t);
      const a = Math.atan2(tx * dir, -ty * dir);
      return ellipsePts(c[0], c[1], R, R, 0, a, a + Math.PI, 40);
    };
    const c0 = bez(0), c1 = bez(1);
    const rings = [];
    for (let i = 1; i <= 5; i++) {
      const t = i / 6;
      const { c, tx, ty } = frame(t);
      rings.push(line(ellipsePts(c[0], c[1], R, R * (0.18 + 0.5 * t), Math.atan2(tx, -ty), 0, Math.PI, 36), 'acc', 360));
    }
    return [
      { cap: '① 中心線を引く', ops: [head(10, '○ よい例', true), ghost(center, 1), line(center, 'ghost', 800)] },
      { cap: '② 両端に、同じ大きさの球を置く', ops: [line(ellipsePts(c0[0], c0[1], R, R), 'thin', 500), line(ellipsePts(c1[0], c1[1], R, R), 'thin', 500)] },
      { cap: '③ 球どうしを、太さを変えずに側面の線でつなぐ', ops: [line(side[0], 'ink', 900), line(side[1], 'ink', 900), line(cap(0, 1), 'ink', 300), line(cap(1, -1), 'ink', 300), label(300, 196, '両端は同じ大きさの球', 'lbl', { anchor: 'end', size: 9.5 })] },
      { cap: '④ 輪郭線（中心線に直角な楕円）を、開き具合を少しずつ変えて入れる', ops: [...rings, label(14, 40, '輪郭線は、表面を\n回り込むように引く', 'acc'), label(196, 150, '楕円の開き具合は\n少しずつ変わる')] },
    ];
  };

  S['free:head'] = () => {
    const heads = [[-40, 12, 0, 60], [0, -18, 0, 160], [45, 22, -10, 260]].map(([yaw, pitch, roll, cx]) => {
      const h = G.head({ yaw, pitch, roll, persp: 0.25, cx, cy: 100, scale: 38 });
      const ln = (kind, ms) => h.lines.filter((l) => l.kind === kind).map((l) => line(l.points, l.hidden ? 'hid' : kind === 'eye' ? 'ok' : 'acc', ms));
      return { ball: line(ellipsePts(h.outline.cx, h.outline.cy, h.outline.r, h.outline.r), 'ink', 700), center: ln('center', 420), eye: ln('eye', 420) };
    });
    const quick = (h) => [{ ...h.ball, ms: 450 }, ...h.center.map((o) => ({ ...o, ms: 260 })), ...h.eye.map((o) => ({ ...o, ms: 260 }))];
    return [
      { cap: '① まず球（円）を描く', ops: [head(10, '○ 頭を球と十字線で捉える', true), heads[0].ball] },
      { cap: '② 顔の中心線（縦）を、顔の向きに合わせて曲げて引く', ops: [...heads[0].center] },
      { cap: '③ 目の高さの線（横）を引く', ops: [...heads[0].eye, label(160, 166, '縦の線＝顔の中心線、横の線＝目の高さ', 'lbl', { anchor: 'middle' })] },
      { cap: '④ 向きを変えてくり返す。2本の線の曲がり方が変わる', ops: [...quick(heads[1]), ...quick(heads[2]), label(160, 184, '向きが変わると、2本の線の曲がり方が変わる', 'lbl', { anchor: 'middle' })] },
    ];
  };

  S['free:body'] = (r) => {
    const chest = boxGeo({ yaw: 25, pitch: 12, roll: -6, persp: 0.3, cx: 150, cy: 70, scale: 24, w: 1.3, h: 1.3, d: 0.75 });
    const hips = boxGeo({ yaw: -12, pitch: 12, roll: 8, persp: 0.3, cx: 156, cy: 118, scale: 20, w: 1.3, h: 0.8, d: 0.8 });
    const limb = (a, b, w) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      const nx = (-dy / L) * w, ny = (dx / L) * w;
      const ang = Math.atan2(ny, nx);
      return [
        line(ellipsePts(a[0], a[1], w, w, 0, ang, ang + Math.PI, 16), 'ink', 120),
        line(hline(r, [a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny]), 'ink', 200),
        line(ellipsePts(b[0], b[1], w, w, 0, ang + Math.PI, ang + TAU, 16), 'ink', 120),
        line(hline(r, [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]), 'ink', 200),
      ];
    };
    const joints = [[[146, 130], [136, 158], [130, 190]], [[168, 128], [182, 156], [190, 188]], [[128, 58], [112, 86], [104, 114]], [[172, 56], [194, 80], [212, 104]]];
    return [
      { cap: '① 胸を箱で置く', ops: [head(10, '○ 箱とソーセージ型で組む', true), ...boxOps(r, chest, { hidden: false, paint: true, ms: 170 }), label(226, 60, '胸は箱')] },
      { cap: '② 腰も箱。胸と向きを少し変えて、体のひねりを出す', ops: [...boxOps(r, hips, { hidden: false, paint: true, ms: 170 }), label(226, 120, '腰も箱\n（向きを変える）')] },
      { cap: '③ 首と頭（頭は球）', ops: [line(hline(r, [150, 40], [148, 50]), 'ink', 150), fill(ellipsePts(150, 27, 13, 13, 0, 0, TAU, 24)), line(ellipsePts(150, 27, 13, 13), 'ink', 450), line(ellipsePts(150, 27, 13, 13 * 0.3, 0, 0, Math.PI, 20), 'ok', 250)] },
      { cap: '④ 関節（肩・ひじ・手首、股・ひざ・足首）を決め、腕と脚をソーセージ型でつなぐ', ops: [...joints.flatMap((j) => j.map((p) => dot(p, '#2f5f9e', 2.2))), ...joints.flatMap(([a, b, c], i) => [...limb(a, b, i < 2 ? 7 : 5.5), ...limb(b, c, i < 2 ? 6 : 5)]), label(20, 110, '腕と脚は\nソーセージ型')] },
    ];
  };

  // ---------- データ ----------
  const cache = {};
  /** 手順のデータ。{ steps: [{ cap, ops: [{ t, ms, start, ... }], dur }] }（start … 手順の中で始まる時刻） */
  function script(id) {
    if (cache[id]) return cache[id];
    const fn = S[id];
    if (!fn) return null;
    const steps = fn(rng(seedOf(id) + 1)).map((st) => {
      let t = 0;
      const ops = st.ops.map((o) => {
        const op = { ...o, start: t };
        t += o.ms + (o.ms ? GAP : 0);
        return op;
      });
      return { cap: st.cap, ops, dur: t + STEP_PAUSE };
    });
    cache[id] = { id, steps };
    return cache[id];
  }
  const has = (id) => !!S[id];
  const total = (sc) => sc.steps.reduce((a, s) => a + s.dur, 0);

  // ---------- 画面で再生する ----------
  const NS = 'http://www.w3.org/2000/svg';
  const STY = Object.assign({ div: 'stroke="#e2ddd2" stroke-width="1"' }, Ex.lib.STY);
  const COLORS = Ex.lib.COLORS;
  const f = (v) => (Math.round(v * 10) / 10).toString();
  const ptsAttr = (pts) => pts.map((p) => `${f(p[0])},${f(p[1])}`).join(' ');
  const escT = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /** 点列の長さの累積（途中の点を求めるため） */
  function measure(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return cum;
  }
  /** 長さの割合 u のところまでの点列と、その先端 */
  function partial(pts, cum, u) {
    const L = cum[cum.length - 1];
    if (u >= 1 || L === 0) return { pts, tip: pts[pts.length - 1] };
    const d = Math.max(0, u) * L;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1] || 1;
    const k = (d - cum[i - 1]) / seg;
    const tip = [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k];
    return { pts: [...pts.slice(0, i), tip], tip };
  }
  const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * u);
  /** ゆっくり引く線（失敗例）か。長さのわりに時間がかかっているもの */
  const isSlow = (op) => op.t === 'line' && op.ms > 900 && op.ms / Math.max(1, lenOf(op.pts)) > 5;
  /** 線の進み方：一気に引く線はすぐ速くなって最後だけ少しゆるむ。ゆっくりの線は、ためらって進んだり止まりかけたりする */
  const pace = (op, u) => (u <= 0 ? 0 : u >= 1 ? 1 : isSlow(op) ? u + 0.022 * Math.sin(u * TAU * 3) : 0.35 * ease(u) + 0.65 * (1 - (1 - u) ** 1.7));

  /**
   * 筆圧のある線の形（塗りつぶす輪郭）。入りと抜きが細く、途中は太い。u … 引いたところまでの割合
   * slow … ためらいながら引く線：抜きが無く、太さもむらになる
   */
  function strokeShape(pts, cum, u, w, slow = false) {
    const L = cum[cum.length - 1];
    if (L === 0 || u <= 0) return [];
    const part = partial(pts, cum, u).pts;
    const tin = Math.min(16, L * 0.16), tout = Math.min(26, L * 0.24);
    const depth = clamp(L / 110, 0.3, 1); // 短い線は、入り抜きを弱くする（太った木の葉の形にならないように）
    const press = (s) => {
      if (slow) return 0.92 + 0.2 * Math.sin(s * 0.33) * Math.sin(s * 0.13 + 1);
      const a = Math.min(1, s / tin), b = Math.min(1, (L - s) / tout);
      return 1 + depth * ((0.45 + 0.7 * Math.sin((a * Math.PI) / 2)) * (0.32 + 0.68 * Math.sin((b * Math.PI) / 2)) - 1);
    };
    // 長い直線にも途中の点を入れて、太さの変化が出るようにする
    const P = [];
    let s = 0;
    for (let i = 0; i < part.length; i++) {
      if (i) {
        const a = part[i - 1], b = part[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (d < 1e-6) continue;
        const n = Math.max(1, Math.ceil(d / 5));
        for (let j = 1; j <= n; j++) P.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n, s + (d * j) / n]);
        s += d;
      } else P.push([part[0][0], part[0][1], 0]);
    }
    if (P.length < 2) return [];
    const left = [], right = [];
    for (let i = 0; i < P.length; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const h = (w * press(P[i][2])) / 2;
      const nx = (-(b[1] - a[1]) / d) * h, ny = ((b[0] - a[0]) / d) * h;
      left.push([P[i][0] + nx, P[i][1] + ny]);
      right.push([P[i][0] - nx, P[i][1] - ny]);
    }
    return left.concat(right.reverse());
  }

  const FULL = [0, 0, 320, 200];
  /** 動き1つが図の中で占める範囲 [左, 上, 右, 下]（無ければ null） */
  function boundsOf(op) {
    if (op.sty === 'div') return null; // 左右を分ける線
    if (op.pts) return [Math.min(...op.pts.map((p) => p[0])), Math.min(...op.pts.map((p) => p[1])), Math.max(...op.pts.map((p) => p[0])), Math.max(...op.pts.map((p) => p[1]))];
    if (op.t === 'dot') return [op.p[0] - op.r, op.p[1] - op.r, op.p[0] + op.r, op.p[1] + op.r];
    if (op.t !== 'label') return null;
    const rows = String(op.s).split('\n');
    const wide = Math.max(...rows.map((r) => [...r].reduce((n, c) => n + (c.charCodeAt(0) < 256 ? 0.6 : 1), 0))) * op.size;
    const left = op.anchor === 'middle' ? op.x - wide / 2 : op.anchor === 'end' ? op.x - wide : op.x;
    return [left, op.y - op.size, left + wide, op.y + (rows.length - 1) * op.size * 1.25 + 3];
  }
  /**
   * 手順 n で描くところが大きく見える範囲 [x, y, 幅, 高さ]（縦横の比は図と同じ）。
   * 前の手順までに描いた文字や図が途中で切れるなら、それも入るまで広げる。あまり寄れないなら全体を返す
   */
  function focusOf(sc, n) {
    const now = sc.steps[n].ops.map(boundsOf).filter(Boolean);
    const past = sc.steps.slice(0, n).flatMap((s) => s.ops).map(boundsOf).filter(Boolean);
    if (!now.length) return FULL;
    const join = (p, q) => [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[2], q[2]), Math.max(p[3], q[3])];
    const pad = 10;
    let box = now.reduce(join);
    for (;;) {
      const x0 = Math.max(0, box[0] - pad), y0 = Math.max(0, box[1] - pad), x1 = Math.min(320, box[2] + pad), y1 = Math.min(200, box[3] + pad);
      const w = Math.max(x1 - x0, (y1 - y0) * 1.6, 176);
      if (w > 285) return FULL;
      const h = w / 1.6;
      const v = [clamp((x0 + x1) / 2 - w / 2, 0, 320 - w), clamp((y0 + y1) / 2 - h / 2, 0, 200 - h), w, h];
      const cut = past.filter((q) => q[2] > v[0] && q[0] < v[0] + w && q[3] > v[1] && q[1] < v[1] + h
        && (q[0] < v[0] - 1 || q[2] > v[0] + w + 1 || q[1] < v[1] - 1 || q[3] > v[1] + h + 1));
      const next = cut.reduce(join, box);
      if (next.every((c, i) => c === box[i])) return v; // 図の外へ伸びる線は、もう広げようがない
      box = next;
    }
  }

  /** 素振りのときのペン先（往復、または同じ向きに回る） */
  function ghostTip(op, cum, u) {
    const passes = op.loop ? op.reps : op.reps * 2;
    const x = Math.min(passes - 1e-9, Math.max(0, u * passes));
    const i = Math.floor(x);
    const local = op.loop ? x - i : ease(x - i);
    const v = op.loop || i % 2 === 0 ? local : 1 - local;
    return partial(op.pts, cum, v).tip;
  }
  const opStart = (op) => (op.t === 'line' || op.t === 'ghost' ? op.pts[0] : op.t === 'dot' ? op.p : null);
  const opEnd = (op) => (op.t === 'line' ? op.pts[op.pts.length - 1] : op.t === 'ghost' ? (op.loop ? op.pts[op.pts.length - 1] : op.pts[0]) : op.t === 'dot' ? op.p : null);
  const styOf = (sty) => Object.fromEntries([...STY[sty].matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const TRAIL = 12; // 素振りの残像の数

  /**
   * el の中に再生する部品を作る。戻り値 { play, pause, restart, go(k), destroy }
   * loop … 最後まで行ったら初めから（既定 true）。el が画面から外れたら自動で止まる
   */
  function player(el, id, { loop = true } = {}) {
    const sc = script(id);
    if (!sc) { el.innerHTML = ''; return null; }
    el.innerHTML = `<div class="demo">
      <div class="demo-stage">
        <svg class="demo-svg" viewBox="0 0 320 200" xmlns="${NS}" role="img" font-family="inherit">
          <rect width="320" height="200" fill="#fffdf8"/><g class="d-ink"></g><g class="d-ghost"></g>
          <g class="d-trail">${`<line stroke="#2f5f9e" stroke-linecap="round" opacity="0"/>`.repeat(TRAIL)}</g>
          <g class="d-pen" opacity="0">
            <ellipse class="d-shadow" rx="5" ry="2" fill="#2f5f9e"/>
            <g class="d-body">
              <path d="M0 0 L2.2 -6.4 L5.9 -4.1 Z" fill="#33363d"/>
              <path d="M2.2 -6.4 L5.9 -4.1 L20.6 -27.4 Q19.6 -31.4 16.4 -30.2 Z" fill="#4a5160"/>
              <path d="M2.2 -6.4 L3.6 -5.5 L18 -28.8 L16.4 -30.2 Z" fill="#7d8797"/>
              <path d="M9.2 -17.4 L12.9 -15 L14.6 -17.7 L10.9 -20.1 Z" fill="#2f5f9e"/>
            </g>
            <text class="d-float" x="20" y="-8" font-size="8.5" font-weight="bold" fill="#2f5f9e" stroke="#fffdf8" stroke-width="2.4" paint-order="stroke"></text>
          </g>
        </svg>
        <div class="demo-cap" aria-live="polite"></div>
      </div>
      <div class="demo-track" title="押したところから見る。なぞると前後に動かせる">${sc.steps.map((s, i) => `<div class="demo-seg" data-demo-seg="${i}" style="flex:${Math.round(s.dur)} 1 0" title="${escT(s.cap)}"><i></i></div>`).join('')}</div>
      <div class="demo-bar">
        <button class="small" data-demo="prev" title="前の手順">◀</button>
        <button class="small demo-play" data-demo="play">一時停止</button>
        <button class="small" data-demo="next" title="次の手順">▶</button>
        <button class="small" data-demo="restart">最初から</button>
        <label class="demo-slow"><input type="checkbox" data-demo="slow"> ゆっくり</label>
        <label class="demo-slow" title="今の手順だけをくり返して見る"><input type="checkbox" data-demo="again"> 手順をくり返す</label>
      </div>
      <ol class="demo-steps">${sc.steps.map((s, i) => `<li data-demo-step="${i}">${escT(s.cap)}</li>`).join('')}</ol>
    </div>`;
    const svg = el.querySelector('.demo-svg');
    const ink = svg.querySelector('.d-ink'), ghostG = svg.querySelector('.d-ghost');
    const trail = [...svg.querySelectorAll('.d-trail line')];
    const pen = svg.querySelector('.d-pen'), body = svg.querySelector('.d-body'), shadow = svg.querySelector('.d-shadow'), floatT = svg.querySelector('.d-float');
    const capEl = el.querySelector('.demo-cap'), playBtn = el.querySelector('.demo-play'), track = el.querySelector('.demo-track');
    const segs = [...el.querySelectorAll('.demo-seg i')];
    const lis = [...el.querySelectorAll('.demo-steps li')];
    const focus = sc.steps.map((_, i) => focusOf(sc, i));

    let k = 0, t = 0, playing = true, speed = 1, raf = 0, last = 0, holding = 0, dead = false, again = false;
    let made = []; // この手順で作った要素（op ごと）
    let full = []; // 描き終えた要素（もう作り直さない）
    let view = FULL.slice(), lift = 0, lean = 0, prevTip = null;
    const meas = new Map();
    const cumOf = (op) => {
      if (!meas.has(op)) meas.set(op, measure(op.pts));
      return meas.get(op);
    };

    function make(op) {
      let node = null;
      if (op.t === 'line') {
        const a = styOf(op.sty);
        // 点線と区切りの線はそのまま、ペンで引く線は筆圧のある形にする
        const plain = !!a['stroke-dasharray'] || op.sty === 'div' || !op.ms;
        node = document.createElementNS(NS, plain ? 'polyline' : 'path');
        if (plain) {
          node.setAttribute('fill', 'none');
          node.setAttribute('stroke-linecap', 'round');
          node.setAttribute('stroke-linejoin', 'round');
          for (const [n, v] of Object.entries(a)) node.setAttribute(n, v);
        } else {
          node.setAttribute('fill', a.stroke);
          if (a['stroke-opacity']) node.setAttribute('fill-opacity', a['stroke-opacity']);
          node._w = Number(a['stroke-width']);
        }
        ink.appendChild(node);
      } else if (op.t === 'ghost') {
        node = document.createElementNS(NS, 'polyline');
        node.setAttribute('fill', 'none');
        node.setAttribute('stroke', '#2f5f9e');
        node.setAttribute('stroke-width', '1');
        node.setAttribute('stroke-dasharray', '2 4');
        node.setAttribute('points', ptsAttr(op.pts));
        ghostG.appendChild(node);
      } else if (op.t === 'dot') {
        node = document.createElementNS(NS, 'circle');
        node.setAttribute('cx', f(op.p[0]));
        node.setAttribute('cy', f(op.p[1]));
        node.setAttribute('fill', op.c);
        ink.appendChild(node);
      } else if (op.t === 'label') {
        node = document.createElementNS(NS, 'text');
        node.setAttribute('x', f(op.x));
        node.setAttribute('y', f(op.y));
        node.setAttribute('fill', COLORS[op.c]);
        node.setAttribute('font-size', op.size);
        node.setAttribute('text-anchor', op.anchor);
        if (op.bold) node.setAttribute('font-weight', 'bold');
        node.innerHTML = String(op.s).split('\n').map((l, i) => `<tspan x="${f(op.x)}" dy="${i ? '1.25em' : 0}">${escT(l)}</tspan>`).join('');
        ink.appendChild(node);
      } else if (op.t === 'fill') {
        node = document.createElementNS(NS, 'polygon');
        node.setAttribute('fill', '#fffdf8');
        node.setAttribute('points', ptsAttr(op.pts));
        ink.appendChild(node);
      }
      return node;
    }
    /** op を u（0〜1）まで進めた形にする。ペン先を返す（ペンを使わない op は null） */
    function draw(op, node, u) {
      if (op.t === 'line') {
        const v = op.ms ? pace(op, u) : 1;
        const p = partial(op.pts, cumOf(op), v);
        if (node._w) {
          const shape = strokeShape(op.pts, cumOf(op), v, node._w, isSlow(op));
          node.setAttribute('d', shape.length ? `M${shape.map((q) => `${q[0].toFixed(2)} ${q[1].toFixed(2)}`).join('L')}Z` : '');
        } else node.setAttribute('points', ptsAttr(p.pts));
        return op.ms ? p.tip : null;
      }
      if (op.t === 'ghost') {
        node.setAttribute('opacity', u >= 1 ? '0' : f(0.55 * Math.min(1, u * 8)));
        return ghostTip(op, cumOf(op), u);
      }
      if (op.t === 'dot') {
        // 打った瞬間に少し大きくなって、落ち着く
        node.setAttribute('r', (op.r * (u >= 1 ? 1 : Math.min(1, u * 2.2) * (1 + 0.6 * Math.sin(Math.PI * u)))).toFixed(2));
        return op.p;
      }
      if (op.t === 'label') {
        const v = ease(Math.min(1, u));
        node.setAttribute('opacity', v.toFixed(2));
        node.setAttribute('transform', v >= 1 ? '' : `translate(0,${(5 * (1 - v)).toFixed(2)})`);
      }
      return null;
    }
    /** 手順 n までをすべて描いた状態にする（手順 n は描かない） */
    function setStep(n) {
      ink.textContent = '';
      ghostG.textContent = '';
      for (let i = 0; i < n; i++) for (const op of sc.steps[i].ops) { const node = make(op); if (node) draw(op, node, 1); }
      ghostG.textContent = '';
      k = n;
      t = 0;
      made = sc.steps[n].ops.map(() => null);
      full = sc.steps[n].ops.map(() => false);
      capEl.textContent = sc.steps[n].cap;
      lis.forEach((li, i) => { li.classList.toggle('current', i === n); li.classList.toggle('done', i < n); });
      segs.forEach((s, i) => { s.style.width = i < n ? '100%' : '0'; });
    }
    /** 描いているところへ、画面をなめらかに寄せる */
    function moveView(dt) {
      const to = holding > 0 ? FULL : focus[k];
      const a = 1 - Math.exp(-dt / 230);
      if (view.every((v, i) => Math.abs(v - to[i]) < 0.15)) view = to.slice();
      else view = view.map((v, i) => v + (to[i] - v) * a);
      const s = view.map((v) => v.toFixed(2)).join(' ');
      if (svg.getAttribute('viewBox') !== s) svg.setAttribute('viewBox', s);
    }
    function penAt(pos, high, dt, text, color) {
      if (!pos) { pen.setAttribute('opacity', '0'); prevTip = null; return; }
      const a = 1 - Math.exp(-dt / 70);
      lift += (high - lift) * a;
      if (Math.abs(high - lift) < 0.05) lift = high;
      // 動く向きへ、少しだけ傾く
      const vx = prevTip && dt > 0 ? (pos[0] - prevTip[0]) / dt : 0;
      lean += (clamp(vx * 18, -9, 9) - lean) * (1 - Math.exp(-dt / 120));
      prevTip = pos;
      const z = Math.max(0.85, view[2] / 320); // 寄っても、ペンは大きくしすぎない
      pen.setAttribute('opacity', '1');
      pen.setAttribute('transform', `translate(${f(pos[0])},${f(pos[1])}) scale(${z.toFixed(3)})`);
      body.setAttribute('transform', `translate(${(lift * 0.3).toFixed(2)},${(-lift).toFixed(2)}) rotate(${lean.toFixed(1)})`);
      shadow.setAttribute('opacity', (lift > 0.5 ? 0.12 + 0.2 * Math.min(1, lift / 10) : 0).toFixed(2));
      shadow.setAttribute('rx', (2.5 + lift * 0.28).toFixed(2));
      shadow.setAttribute('ry', (1 + lift * 0.11).toFixed(2));
      if (floatT.textContent !== text) floatT.textContent = text;
      floatT.setAttribute('fill', color);
      // 右の端では、文字を左に出す
      const right = pos[0] > view[0] + view[2] * 0.66;
      floatT.setAttribute('text-anchor', right ? 'end' : 'start');
      floatT.setAttribute('x', right ? '-8' : '20');
    }
    /** 素振りの残像：少し前のペン先をつないで、だんだん薄くする */
    function drawTrail(op, at) {
      let prev = null;
      trail.forEach((ln, i) => {
        if (!op) { ln.setAttribute('opacity', '0'); return; }
        const pt = (j) => ghostTip(op, cumOf(op), Math.max(0, (at - j * 16) / op.ms));
        const a = prev || pt(i), b = pt(i + 1);
        prev = b;
        const v = 1 - i / TRAIL;
        ln.setAttribute('x1', f(a[0])); ln.setAttribute('y1', f(a[1])); ln.setAttribute('x2', f(b[0])); ln.setAttribute('y2', f(b[1]));
        ln.setAttribute('stroke-width', (2.6 * v).toFixed(2));
        ln.setAttribute('opacity', (0.42 * v * v).toFixed(2));
      });
    }
    function frame(dt) {
      const ops = sc.steps[k].ops;
      let tip = null, high = 0, prevEnd = null, nextOp = null, prevT = 0, now = null, text = '', color = COLORS.acc;
      ops.forEach((op, i) => {
        if (t < op.start) {
          if (!nextOp && op.ms && opStart(op)) nextOp = op;
          return;
        }
        const u = op.ms ? (t - op.start) / op.ms : 1;
        if (!full[i]) {
          if (!made[i]) made[i] = make(op) || true;
          const p = made[i] === true ? null : draw(op, made[i], Math.min(1, u));
          full[i] = u >= 1;
          if (u < 1 && p) { tip = p; now = op; }
        }
        if (u >= 1 && op.ms && opEnd(op)) { prevEnd = opEnd(op); prevT = op.start + op.ms; }
      });
      if (now && now.t === 'ghost') {
        high = 11;
        const pass = Math.floor(((t - now.start) / now.ms) * now.reps + 1e-6) + 1;
        text = `浮かせて素振り ${Math.min(now.reps, pass)}回目`;
      } else if (now && now.t === 'line') {
        if (isSlow(now)) { text = 'ゆっくり…'; color = COLORS.bad; } else {
          const i = ops.indexOf(now);
          if (i > 0 && ops[i - 1].t === 'ghost') text = '一気に';
        }
      }
      drawTrail(now && now.t === 'ghost' ? now : null, now ? t - now.start : 0);
      if (!tip && prevEnd) {
        // 次の線の始まりへ、ペンを浮かせて移す
        if (nextOp) {
          const a = Math.min(1, (t - prevT) / Math.max(1, nextOp.start - prevT));
          const to = opStart(nextOp);
          tip = [prevEnd[0] + (to[0] - prevEnd[0]) * ease(a), prevEnd[1] + (to[1] - prevEnd[1]) * ease(a)];
          high = Math.hypot(to[0] - prevEnd[0], to[1] - prevEnd[1]) > 3 ? 8 : nextOp.t === 'ghost' ? 6 : 0;
        } else { tip = prevEnd; high = 8; }
      }
      penAt(tip, high, dt, text, color);
      segs[k].style.width = `${Math.min(100, (t / sc.steps[k].dur) * 100).toFixed(1)}%`;
    }
    function tick(now) {
      if (dead) return;
      if (!el.isConnected) { destroy(); return; }
      // 見えていない間（練習の後・ミニ表示）は止めておく
      if (!el.offsetParent) { last = 0; raf = requestAnimationFrame(tick); return; }
      const dt = last ? Math.min(100, now - last) : 0;
      last = now;
      if (playing) {
        if (holding > 0) {
          holding -= dt * speed;
          if (holding <= 0) { holding = 0; setStep(0); }
        } else {
          t += dt * speed;
          if (t >= sc.steps[k].dur) {
            if (again) setStep(k);
            else if (k < sc.steps.length - 1) setStep(k + 1);
            else if (loop) { t = sc.steps[k].dur; holding = END_HOLD; }
            else { playing = false; playBtn.textContent = '再生'; }
          }
        }
      }
      moveView(dt);
      frame(dt);
      raf = requestAnimationFrame(tick);
    }
    function play() { playing = true; playBtn.textContent = '一時停止'; }
    function pause() { playing = false; playBtn.textContent = '再生'; }
    function go(n) {
      holding = 0;
      setStep(Math.max(0, Math.min(sc.steps.length - 1, n)));
      play();
    }
    /** 手順 n の、割合 u のところを出す（進み具合の棒をなぞったとき） */
    function seek(n, u) {
      holding = 0;
      setStep(n);
      t = clamp(u, 0, 1) * sc.steps[n].dur;
    }
    /** 最後の手順まで描き終えた形で止める */
    function end() {
      seek(sc.steps.length - 1, 1);
      pause();
    }
    function destroy() {
      dead = true;
      cancelAnimationFrame(raf);
    }
    const root = el.querySelector('.demo');
    root.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-demo], [data-demo-step]');
      if (!b) return;
      ev.stopPropagation();
      if (b.dataset.demoStep !== undefined) { go(Number(b.dataset.demoStep)); return; }
      const a = b.dataset.demo;
      if (a === 'play') { if (playing) pause(); else { if (!loop && k === sc.steps.length - 1 && t >= sc.steps[k].dur) go(0); else play(); } }
      else if (a === 'prev') go(holding > 0 ? k : t < 600 ? k - 1 : k);
      else if (a === 'next') go(k + 1);
      else if (a === 'restart') go(0);
      else if (a === 'slow') speed = b.checked ? 0.4 : 1;
      else if (a === 'again') { again = b.checked; if (again && holding > 0) go(k); }
    });
    // 進み具合の棒：押す・なぞる（なぞっている間は止めて、離したら元の状態に戻す）
    let dragWas = null;
    const seekAt = (x) => {
      const list = [...track.children];
      for (let i = 0; i < list.length; i++) {
        const r = list[i].getBoundingClientRect();
        if (x <= r.right || i === list.length - 1) { seek(i, (x - r.left) / Math.max(1, r.width)); return; }
      }
    };
    track.addEventListener('pointerdown', (ev) => {
      if (ev.button) return;
      ev.preventDefault();
      dragWas = playing;
      pause();
      track.setPointerCapture(ev.pointerId);
      seekAt(ev.clientX);
    });
    track.addEventListener('pointermove', (ev) => { if (dragWas !== null) seekAt(ev.clientX); });
    const drop = () => { if (dragWas) play(); dragWas = null; };
    track.addEventListener('pointerup', drop);
    track.addEventListener('pointercancel', drop);
    setStep(0);
    view = focus[0].slice();
    raf = requestAnimationFrame(tick);
    return { play, pause, restart: () => go(0), go, seek, end, destroy, step: () => k };
  }

  return { has, script, total, player, strokeShape, measure, focusOf, ids: () => Object.keys(S) };
})();

if (typeof module !== 'undefined') module.exports = Demo;
