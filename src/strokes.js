'use strict';
// 課題の絵から、描いたものを数える。
//   blobs  … 離れて描かれた形（つながった線のかたまり）の数
//   lines  … 引いたまっすぐな線の数（交わっていても1本ずつ数える）
//   sets   … 重ね線の組の数（同じところを何度もなぞった線の束が1組。1回だけ引いた線は数えない）
//   planes … 描き上げた平面の数（4つの辺と、2本の対角線がある四角形。対角線がそろっていないものは数えない）
//   frames … 4つの辺がある四角形の数。対角線があってもなくても1枚（平面内の楕円の枠）
//   boxes  … 箱の数（角でつながった線のまとまりで、面が2つ以上あるもの）
// まっすぐな線は、インクの点からハフ変換でいちばん多く点が乗る直線を探し、
// その上で切れずに続いている部分を1本として取り出す、を繰り返して見つける。
// measureAll は、見つけた線を1本ずつたどって、まっすぐさ・重ね線の束の幅を測る（ほかの線と交わっていてもよい）。
// main.js・check.js とテストで使う（Ink は inkcheck.js）。

const Strokes = (() => {
  const NT = 180;
  const COS = new Float64Array(NT), SIN = new Float64Array(NT);
  for (let k = 0; k < NT; k++) { COS[k] = Math.cos(k * Math.PI / NT); SIN[k] = Math.sin(k * Math.PI / NT); }

  /** インクのかたまりを作る。→ { cc, keep（数える対象のかたまり）, sw（線の太さ）, minLen, inkAt（元の画素がインクか） }（長さは cc の格子の画素） */
  function prepare(img, Ink) {
    let thr = Ink.threshold(img);
    if (thr == null) return null;
    const W = img.width, H = img.height;
    const lum = (i) => 255 - (255 - 0.299 * img.data[i] - 0.587 * img.data[i + 1] - 0.114 * img.data[i + 2]) * img.data[i + 3] / 255;
    // 紙が真っ白（デジタルのキャンバス）なら、濃い線と一緒に描いた薄い線も拾えるよう、境目を紙の近くまで上げる
    let white = 0, seen = 0;
    for (let i = 0; i < W * H; i += 7) { seen++; if (lum(4 * i) >= 250) white++; }
    if (white >= 0.85 * seen) thr = Math.max(thr, 225);
    const inkAt = (x, y) => {
      x = Math.floor(x); y = Math.floor(y);
      return x >= 0 && y >= 0 && x < W && y < H && lum(4 * (y * W + x)) <= thr;
    };
    const cc = Ink.components(img, thr);
    const minSide = Math.max(12, 0.025 * Math.min(W, H));
    const { w, h, labels } = cc;
    // 紙全体の枠：紙と同じくらい大きく、インクのほとんどが外側のふちにある
    const isFrame = (c) => {
      if (!(c.box.w > 0.85 * W && c.box.h > 0.85 * H)) return false;
      const mx = 0.05 * (c.x1 - c.x0 + 1), my = 0.05 * (c.y1 - c.y0 + 1);
      let edgeInk = 0;
      for (let y = c.y0; y <= c.y1; y++) {
        for (let x = c.x0; x <= c.x1; x++) {
          if (labels[y * w + x] !== c.id) continue;
          if (x - c.x0 < mx || c.x1 - x < mx || y - c.y0 < my || c.y1 - y < my) edgeInk++;
        }
      }
      return edgeInk >= 0.7 * c.count;
    };
    const keep = cc.comps.filter((c) => Math.max(c.box.w, c.box.h) >= minSide && c.count * cc.f * cc.f >= 40)
      .filter((c) => !isFrame(c));
    // 線の太さ ≒ 面積 ÷ (ふちの長さ ÷ 2)
    const ink = (x, y) => x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] >= 0;
    let area = 0, edge = 0;
    for (const c of keep) {
      for (let y = c.y0; y <= c.y1; y++) {
        for (let x = c.x0; x <= c.x1; x++) {
          if (labels[y * w + x] !== c.id) continue;
          area++;
          if (!ink(x - 1, y) || !ink(x + 1, y) || !ink(x, y - 1) || !ink(x, y + 1)) edge++;
        }
      }
    }
    const sw = edge ? Math.max(1, (2 * area) / edge) : 1;
    return { cc, keep, sw, minLen: minSide / cc.f, inkAt };
  }

  /** かたまりの点（格子の座標） */
  function compPts(cc, c) {
    const xs = [], ys = [];
    for (let y = c.y0; y <= c.y1; y++) {
      for (let x = c.x0; x <= c.x1; x++) if (cc.labels[y * cc.w + x] === c.id) { xs.push(x + 0.5); ys.push(y + 0.5); }
    }
    return { xs, ys };
  }

  /** 点の並びの向き（主成分）。→ { cx, cy, dx, dy } */
  function fitDir(xs, ys, idx) {
    let mx = 0, my = 0;
    for (const i of idx) { mx += xs[i]; my += ys[i]; }
    mx /= idx.length; my /= idx.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const i of idx) {
      const x = xs[i] - mx, y = ys[i] - my;
      sxx += x * x; syy += y * y; sxy += x * y;
    }
    const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return { cx: mx, cy: my, dx: Math.cos(a), dy: Math.sin(a) };
  }

  /**
   * 点の集まりから、まっすぐな線を取り出す。
   * wide … 重ね線（何度もなぞった幅のある線を1本にまとめる）
   * → { segs: [{ x0, y0, x1, y1, len }], explained（まっすぐな線で説明できた点の割合） }
   */
  function segments(xs, ys, sw, minLen, wide = false) {
    const n = xs.length;
    if (n < minLen * 0.5) return { segs: [], explained: 0 };
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    let R = 1;
    for (let i = 0; i < n; i++) R = Math.max(R, Math.hypot(xs[i] - mx, ys[i] - my));
    R = Math.ceil(R) + 1;
    const NR = 2 * R + 1;
    const acc = new Int32Array(NT * NR);
    const vote = (i, s) => {
      const x = xs[i] - mx, y = ys[i] - my;
      for (let k = 0; k < NT; k++) acc[k * NR + Math.round(x * COS[k] + y * SIN[k]) + R] += s;
    };
    const alive = new Uint8Array(n).fill(1);
    for (let i = 0; i < n; i++) vote(i, 1);
    const band = Math.max(1.5, sw * 0.6 + 1) * (wide ? 1.6 : 1);
    const gap = Math.max(4, 3 * sw);
    const minVotes = Math.max(6, minLen * 0.6);
    const segs = [];
    let removed = 0;
    // 曲がっているか：真ん中の 1/3 と両端の 1/6 ずつで、線からのずれの平均が違う（弓なり）
    const bent = (Lx, run, t0, len) => {
      let mid = 0, nm = 0, out = 0, no = 0;
      for (const p of run) {
        const i = p[2], u = (p[0] - t0) / len;
        const d = (xs[i] - Lx.cx) * -Lx.dy + (ys[i] - Lx.cy) * Lx.dx;
        if (u > 1 / 3 && u < 2 / 3) { mid += d; nm++; } else if (u < 1 / 6 || u > 5 / 6) { out += d; no++; }
      }
      if (!nm || !no) return false;
      const sag = Math.abs(mid / nm - out / no) / 0.66; // 弓の高さ（放物線とみたとき）
      return sag > Math.max(band * 0.5, 0.03 * len);
    };
    // 直線のそばの点。all … 取り除いた点も入れる（交わる線を取り除いた跡で、線が切れないように）
    const near = (all, cx, cy, dx, dy, tol) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        if ((all || alive[i]) && Math.abs((xs[i] - cx) * -dy + (ys[i] - cy) * dx) <= tol) out.push(i);
      }
      return out;
    };
    for (let iter = 0; iter < 400; iter++) {
      let best = -1, bv = 0;
      for (let i = 0; i < acc.length; i++) if (acc[i] > bv) { bv = acc[i]; best = i; }
      if (bv < minVotes) break;
      const k = (best / NR) | 0, rho = (best % NR) - R;
      // ハフの直線（法線 (cos, sin)）→ 点を集めて向きを合わせ直す
      let idx = near(false, mx + rho * COS[k], my + rho * SIN[k], -SIN[k], COS[k], band);
      let accepted = false;
      if (idx.length >= 3) {
        const L = fitDir(xs, ys, idx);
        idx = near(true, L.cx, L.cy, L.dx, L.dy, band);
        const along = (Lx, i) => (xs[i] - Lx.cx) * Lx.dx + (ys[i] - Lx.cy) * Lx.dy;
        const sorted = (Lx, ids) => ids.map((i) => [along(Lx, i), alive[i], i]).sort((a, b) => a[0] - b[0]);
        /** t のところを含む、切れ目のない部分 */
        const runAt = (ps, t) => {
          let a = 0;
          for (let j = 1; j <= ps.length; j++) {
            if (j < ps.length && ps[j][0] - ps[j - 1][0] <= gap) continue;
            if (ps[a][0] - gap <= t && t <= ps[j - 1][0] + gap) return ps.slice(a, j);
            a = j;
          }
          return null;
        };
        const pts = sorted(L, idx);
        // 切れ目で分ける（まだ残っている点が少ない部分は、もう取り出した線の跡なので使わない）
        let s = 0;
        for (let j = 1; j <= pts.length; j++) {
          if (j < pts.length && pts[j][0] - pts[j - 1][0] <= gap) continue;
          let whole = pts.slice(s, j), run = whole.filter((p) => p[1]);
          s = j;
          if (!run.length) continue;
          const cnt = run.length, alen = run[run.length - 1][0] - run[0][0];
          if (alen < minLen || cnt < 0.5 * alen) continue;
          // 少し曲がった線も端まで取れるよう、この部分に合わせ直して、幅を少し広げて集め直す
          let Lr = L;
          for (let g = 0; g < 3; g++) {
            const ids = (run.length >= 3 ? run : whole).map((p) => p[2]);
            const L2 = fitDir(xs, ys, ids);
            const len0 = whole[whole.length - 1][0] - whole[0][0];
            const mid = (along(L2, ids[0]) + along(L2, ids[ids.length - 1])) / 2;
            const w2 = runAt(sorted(L2, near(true, L2.cx, L2.cy, L2.dx, L2.dy, Math.max(band, band * 0.5 + 0.012 * len0))), mid);
            if (!w2 || w2[w2.length - 1][0] - w2[0][0] <= len0 + 1) break;
            const r2 = w2.filter((p) => p[1]);
            if (r2.length < run.length) break;
            whole = w2; run = r2; Lr = L2;
          }
          // 端：まだ残っている点の端から、先に取り除いた線の跡（角に集まる線のまわり）の分だけ延ばす。
          // それより先へは延ばさない（ほぼ同じ向きに走る、別の線の跡をたどらないように）
          const ext = 2 * band + 4 * sw + 0.03 * (run[run.length - 1][0] - run[0][0]);
          const t0 = Math.max(whole[0][0], run[0][0] - ext), t1 = Math.min(whole[whole.length - 1][0], run[run.length - 1][0] + ext), len = t1 - t0;
          accepted = true;
          if (bent(Lr, run, t0, len)) {
            // 曲線（楕円など）の一部：線とは数えない。点は、もう探さないよう取り除く
            for (const p of run) { alive[p[2]] = 0; vote(p[2], -1); }
            continue;
          }
          segs.push({ x0: Lr.cx + Lr.dx * t0, y0: Lr.cy + Lr.dy * t0, x1: Lr.cx + Lr.dx * t1, y1: Lr.cy + Lr.dy * t1, len });
          // 線のまわりの点（なぞり直し・少しの曲がり）も、この線のものとして取り除く
          const tol = wide ? Math.max(band * 2, 0.06 * len) : Math.max(band * 1.5, 0.025 * len);
          for (let i = 0; i < n; i++) {
            if (!alive[i]) continue;
            const t = along(Lr, i);
            const d = Math.abs((xs[i] - Lr.cx) * -Lr.dy + (ys[i] - Lr.cy) * Lr.dx);
            if (t >= t0 - tol - 4 * sw && t <= t1 + tol + 4 * sw && d <= tol) { alive[i] = 0; vote(i, -1); removed++; }
          }
        }
      }
      if (!accepted) acc[best] = 0;
    }
    return { segs: merge(segs, band, gap, wide), explained: removed / n };
  }

  const angleOf = (s) => Math.atan2(s.y1 - s.y0, s.x1 - s.x0);
  function angDiff(a, b) {
    let d = Math.abs(a - b) % Math.PI;
    return Math.min(d, Math.PI - d);
  }

  /** ほぼ同じ直線の上で続いている線（途中で取り出し方が分かれたもの）を1本にする */
  function merge(segs, band, gap, wide) {
    const out = segs.slice();
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < out.length && !changed; i++) {
        for (let j = i + 1; j < out.length && !changed; j++) {
          const a = out[i], b = out[j];
          if (angDiff(angleOf(a), angleOf(b)) > 5 * Math.PI / 180) continue;
          const L = Math.max(a.len, b.len);
          const dx = (a.x1 - a.x0) / a.len, dy = (a.y1 - a.y0) / a.len;
          const perp = (x, y) => Math.abs((x - a.x0) * -dy + (y - a.y0) * dx);
          const ptol = Math.max(2 * band, (wide ? 0.06 : 0.03) * L);
          if (perp(b.x0, b.y0) > ptol || perp(b.x1, b.y1) > ptol) continue;
          const t = (x, y) => (x - a.x0) * dx + (y - a.y0) * dy;
          const tb0 = Math.min(t(b.x0, b.y0), t(b.x1, b.y1)), tb1 = Math.max(t(b.x0, b.y0), t(b.x1, b.y1));
          const between = Math.max(0, tb0 - a.len, -tb1);
          if (between > Math.max(2 * gap, (wide ? 0.08 : 0.04) * L)) continue;
          const t0 = Math.min(0, tb0), t1 = Math.max(a.len, tb1);
          out[i] = { x0: a.x0 + dx * t0, y0: a.y0 + dy * t0, x1: a.x0 + dx * t1, y1: a.y0 + dy * t1, len: t1 - t0 };
          out.splice(j, 1);
          changed = true;
        }
      }
    }
    return out;
  }

  /**
   * 線の端どうしが出会うところ（角）と、4本の線が角で順に出会って囲む四角形の候補を探す。
   * 四角形は凸で、ねじれていないものだけ。
   * frac … 線の端から、線の長さのどれだけまでを角とみるか
   * covered … (p, q) → 2点の間に、続いた線があるか（弓なりの対角線は、まっすぐな線としては見つからないことがある）
   * → { meets（端 = 線 × 2 + (0|1) → その端で出会う相手の端と、出会う点）, cands: [{ ps（4つの角）, ids（4本の線）, diag（対角線もある） }] }
   */
  function cornerCands(segs, sw, frac = 0.25, covered = null) {
    const m = segs.length;
    const endTol = (s) => Math.max(3 * sw, frac * s.len);
    const endPt = (i, e) => (e ? { x: segs[i].x1, y: segs[i].y1 } : { x: segs[i].x0, y: segs[i].y0 });
    // meets[端] … その端で出会う、ほかの線の端と出会うところ。端 = 線 × 2 + (0|1)
    const meets = Array.from({ length: 2 * m }, () => []);
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        const a = segs[i], b = segs[j];
        if (angDiff(angleOf(a), angleOf(b)) < 20 * Math.PI / 180) continue;
        const ax = a.x1 - a.x0, ay = a.y1 - a.y0, bx = b.x1 - b.x0, by = b.y1 - b.y0;
        const den = ax * by - ay * bx;
        if (Math.abs(den) < 1e-9) continue;
        const u = ((b.x0 - a.x0) * by - (b.y0 - a.y0) * bx) / den;
        const X = a.x0 + ax * u, Y = a.y0 + ay * u;
        const endNear = (s) => {
          const d0 = Math.hypot(X - s.x0, Y - s.y0), d1 = Math.hypot(X - s.x1, Y - s.y1);
          return Math.min(d0, d1) <= endTol(s) ? (d0 <= d1 ? 0 : 1) : -1;
        };
        const ea = endNear(a), eb = endNear(b);
        if (ea < 0 || eb < 0) continue;
        meets[2 * i + ea].push({ to: 2 * j + eb, x: X, y: Y });
        meets[2 * j + eb].push({ to: 2 * i + ea, x: X, y: Y });
      }
    }
    const minArea = 0.25 * Math.pow(Math.min(...segs.map((s) => s.len), Infinity), 2);
    const convex = (ps) => {
      let sign = 0, area = 0;
      for (let i = 0; i < 4; i++) {
        const p = ps[i], q = ps[(i + 1) % 4], r = ps[(i + 2) % 4];
        const cr = (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
        if (Math.abs(cr) < 1e-9) return false;
        if (sign && Math.sign(cr) !== sign) return false;
        sign = Math.sign(cr);
        area += p.x * q.y - q.x * p.y;
      }
      return Math.abs(area) / 2 >= minArea;
    };
    const other = (e) => e ^ 1;
    const seg = (e) => e >> 1;
    // 対角線：両端が、向かい合う角の近くにある線
    const hasDiag = (p, q, used) => segs.some((s, i) => {
      if (used.includes(i)) return false;
      const tol = Math.max(4 * sw, 0.1 * s.len);
      const a = endPt(i, 0), b = endPt(i, 1);
      const dd = (u, v) => Math.hypot(u.x - v.x, u.y - v.y);
      return (dd(a, p) <= tol && dd(b, q) <= tol) || (dd(a, q) <= tol && dd(b, p) <= tol);
    });
    const seen = new Set(), cands = [];
    for (let e0 = 0; e0 < 2 * m; e0++) {
      for (const m1 of meets[e0]) {           // 辺1 の端 e0 → 辺2
        const e1 = other(m1.to);
        for (const m2 of meets[e1]) {         // 辺2 → 辺3
          const e2 = other(m2.to);
          for (const m3 of meets[e2]) {       // 辺3 → 辺4
            const e3 = other(m3.to);
            const m4 = meets[e3].find((t) => t.to === other(e0)); // 辺4 → 辺1 の、もう一方の端
            if (!m4) continue;
            const ids = [seg(e0), seg(m1.to), seg(m2.to), seg(m3.to)];
            if (new Set(ids).size < 4) continue;
            const key = ids.slice().sort((p, q) => p - q).join(',');
            if (seen.has(key)) continue;
            const ps = [m1, m2, m3, m4].map((t) => ({ x: t.x, y: t.y }));
            if (!convex(ps)) continue;
            seen.add(key);
            const drawn = (p, q) => hasDiag(p, q, ids) || !!(covered && covered(p, q));
            const diag = drawn(ps[0], ps[2]) && drawn(ps[1], ps[3]);
            cands.push({ ps, diag, ids });
          }
        }
      }
    }
    return { meets, cands };
  }

  /**
   * 平面（四角形）を数える。対角線があっても、同じ4本の辺の四角形は1枚。→ [[{x, y} ×4], ...]
   * 重なった平面の辺どうしで、たまたまできた四角形を除く：
   * 対角線まで引いてある四角形を先に取り、もう使った辺を2本以上使う四角形は数えない
   */
  function quads(segs, sw) {
    return quadsFrom(cornerCands(segs, sw).cands).map((q) => q.ps);
  }
  /** 候補から、重ならない四角形を選ぶ → 候補の一部（{ ps, ids, diag }） */
  function quadsFrom(cands) {
    cands = cands.slice();
    cands.sort((p, q) => q.diag - p.diag);
    const usedSeg = new Set(), found = [];
    for (const q of cands) {
      if (q.ids.filter((i) => usedSeg.has(i)).length >= 2) continue;
      for (const i of q.ids) usedSeg.add(i);
      found.push(q);
    }
    return found;
  }

  /**
   * 箱を数える。箱の辺は角で出会ってつながっている（重なった別の箱とは、辺の途中で交わるだけ）。
   * 角でつながった線のまとまりのうち、線が6本以上あり、面（四角形）が2つ以上あるものを1つの箱とする。
   * → [{ ids（線の番号）, faces（面の数）, n（このまとまりの箱の数） }]
   */
  function boxes(segs, sw) {
    // 重なった箱の線どうしがたまたま端の近くで交わってもつながらないよう、角は線の端のすぐ近くだけ
    const { meets, cands } = cornerCands(segs, sw, 0.1);
    const parent = segs.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    meets.forEach((list, e) => {
      for (const t of list) {
        const a = find(e >> 1), b = find(t.to >> 1);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    });
    const groups = new Map();
    segs.forEach((_, i) => {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, { ids: [], faces: 0 });
      groups.get(r).ids.push(i);
    });
    for (const q of cands) groups.get(find(q.ids[0])).faces++;
    // 角どうしが重なった箱はつながってしまうので、線の数から箱の数を見積もる（箱1つは9〜12本）
    return [...groups.values()].filter((g) => g.ids.length >= 6 && g.faces >= 2)
      .map((g) => ({ ...g, n: Math.max(1, Math.round(g.ids.length / 11)) }));
  }

  const quantile = (a, q) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor((a.length - 1) * q)] : 0);

  /** 線を横に切ったときのインク。線に沿って少しずつずらして調べる → [切り口ごとの、インクの続きの長さ（画像の画素）] */
  function sections(s, f, inkAt) {
    const len = s.len * f, dx = (s.x1 - s.x0) / s.len, dy = (s.y1 - s.y0) / s.len;
    const w = Math.max(10, 0.06 * len), out = [];
    for (let q = 0.05; q <= 0.951; q += 0.02) {
      const cx = s.x0 * f + dx * len * q, cy = s.y0 * f + dy * len * q, runs = [];
      let r = 0;
      for (let o = -w; o <= w; o += 0.5) {
        if (inkAt(cx - dy * o, cy + dx * o)) r += 0.5;
        else if (r) { runs.push(r); r = 0; }
      }
      if (r) runs.push(r);
      out.push(runs);
    }
    return out;
  }

  /** a が、b の線の上（幅 frac × b の長さ まで）にのっているか */
  function onSeg(a, b, frac = 0.06, min = 0) {
    if (angDiff(angleOf(a), angleOf(b)) > 12 * Math.PI / 180) return false;
    const dx = (b.x1 - b.x0) / b.len, dy = (b.y1 - b.y0) / b.len, tol = Math.max(min, frac * b.len);
    return [[a.x0, a.y0], [a.x1, a.y1]].every(([x, y]) => {
      const t = (x - b.x0) * dx + (y - b.y0) * dy;
      return Math.abs((x - b.x0) * -dy + (y - b.y0) * dx) <= tol && t >= -0.15 * b.len && t <= 1.15 * b.len;
    });
  }

  /**
   * 重ね線の束を選ぶ。wide … 幅を広めにとって取り出した線（1本だけの線も、束も入っている）
   * 束は、横に切ったときのインクの厚みが、どこでもペン1本よりずっと太い。
   * 近くに並べて引いただけの線は、1つ1つの続きがペン1本分しかないので除く。
   */
  function bundles(wide, f, inkAt, side) {
    const cut = wide.map((s) => sections(s, f, inkAt));
    // ペンの太さ：細い方の続きの長さ。かすれた線で細く、束しか無い絵で太く見積もらないよう、範囲を決める
    const thin = quantile(cut.flat(2), 0.2), cap = 0.0016 * side;
    const pen = Math.min(cap, Math.max(0.00125 * side, thin));
    // どの線も太くて、1本も分かれて見えないなら、太いペンで1回ずつ引いた線。束なら、どこかで線が分かれて見える
    const splits = cut.some((c) => c.filter((r) => r.length > 1).length >= 0.1 * c.length);
    if (thin > cap && !splits && quantile(cut.flat(2), 0.9) < 2 * thin) return [];
    const found = wide.filter((_, i) => {
      const sum = cut[i].map((r) => r.reduce((x, y) => x + y, 0));
      const top = cut[i].map((r) => Math.max(0, ...r));
      return quantile(sum, 0.25) >= 2 * pen && quantile(sum, 0.5) >= 2.5 * pen && quantile(top, 0.6) >= 2.1 * pen;
    }).sort((a, b) => b.len - a.len);
    // 広がった束の端が別に取り出されたものは、もとの束に含める
    return found.filter((s, i) => !found.slice(0, i).some((b) => onSeg(s, b, 0.1)));
  }

  /** 点が、四角形の中（少し外まで）にあるか */
  function inQuad(ps, x, y, grow = 0.08) {
    const cx = (ps[0].x + ps[1].x + ps[2].x + ps[3].x) / 4, cy = (ps[0].y + ps[1].y + ps[2].y + ps[3].y) / 4;
    const g = ps.map((p) => ({ x: cx + (p.x - cx) * (1 + 2 * grow), y: cy + (p.y - cy) * (1 + 2 * grow) }));
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const p = g[i], q = g[(i + 1) % 4];
      const c = Math.sign((q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x));
      if (c && sign && c !== sign) return false;
      if (c) sign = c;
    }
    return true;
  }

  /**
   * 絵の中のものを、全部の数え方で数える。img … { width, height, data }（RGBA）
   * → { blobs, lines, sets, planes, frames, boxes（数）, segs（引いた線）, setSegs（重ね線の組）, quads（描き上げた平面）,
   *     openQuads（対角線がそろっていない四角形）, boxGroups（箱ごとの線）, blobBoxes（離れた形の囲み）,
   *     mixed（いくつかの演習を同じキャンバスに描いたときの、演習ごとの数。ほかの演習の線は入れない） }（座標は元の画像の画素）
   */
  function countAll(img, Ink) {
    const pr = prepare(img, Ink);
    if (!pr) {
      return { blobs: 0, lines: 0, sets: 0, planes: 0, frames: 0, boxes: 0, cornerLines: 0, segs: [], setSegs: [], quads: [], openQuads: [], boxGroups: [], blobBoxes: [],
        mixed: { blobs: 0, lines: 0, sets: 0, planes: 0, frames: 0, boxes: 0 } };
    }
    const { cc, keep, sw, minLen, inkAt } = pr;
    const f = cc.f;
    let lines = 0, curves = 0;
    const all = [], short = [], wide = [], blobBoxes = [];
    const segLen = 2 * minLen; // 引いた線として数える長さ（端の点・交わりの残りを数えないよう、形より長め）
    for (const c of keep) {
      const { xs, ys } = compPts(cc, c);
      // まっすぐな線が無いかたまり（曲線・楕円など）は、1つと数える
      const L = segments(xs, ys, sw, segLen, false);
      lines += Math.max(1, L.segs.length);
      all.push(...L.segs);
      if (L.explained < 0.5) curves++;
      wide.push(...segments(xs, ys, sw, segLen, true).segs);
      // 箱の奥へ向かう短い辺も取れるよう、短い線まで取り出す
      short.push(...segments(xs, ys, sw, minLen, false).segs);
      blobBoxes.push(c.box);
    }
    const setSegs = bundles(wide, f, inkAt, Math.max(img.width, img.height));
    // 2点の間に、続いた線があるか（弓なりでもよいよう、少し幅をとる）
    const covered = (p, q) => {
      const len = Math.hypot(q.x - p.x, q.y - p.y), dx = (q.x - p.x) / len, dy = (q.y - p.y) / len, w = 0.05 * len * f;
      let hit = 0, n = 0;
      for (let t = 0.1; t <= 0.901; t += 0.02) {
        const x = (p.x + dx * len * t) * f, y = (p.y + dy * len * t) * f;
        n++;
        for (let o = -w; o <= w; o += 1) if (inkAt(x - dy * o, y + dx * o)) { hit++; break; }
      }
      return hit >= 0.85 * n;
    };
    // 重ね線の束の線どうしで、たまたまできた四角形は見ない
    const single = all.filter((s) => !setSegs.some((b) => onSeg(s, b, 0.08)));
    const corners = cornerCands(single, sw, 0.25, covered);
    const found = quadsFrom(corners.cands);
    const qs = found.filter((q) => q.diag), open = found.filter((q) => !q.diag);
    // 両端が角になっている線（平面の辺や対角線。ぽつんと引いた線は入らない）
    const cornerLines = single.filter((_, i) => corners.meets[2 * i].length && corners.meets[2 * i + 1].length).length;
    const bx = boxes(short, sw);
    const boxN = bx.reduce((t, g) => t + g.n, 0);
    // 平面：描き上げた四角形の数か、両端が角になっている線の数 ÷ 6（辺4本＋対角線2本）の多い方。
    // たくさん重なった平面は角がまぎれて四角形として見つけにくいが、線の数は崩れにくい。
    // 対角線がそろっていない四角形の辺は、この見積もりから引く
    const planes = Math.max(qs.length, Math.floor((cornerLines - 4 * open.length) / 6));
    const frames = Math.max(found.length, Math.floor(cornerLines / 6));
    // ほかの演習の線（平面の中の線・箱の線）を除いた、1回だけ引いた線
    const boxSegs = bx.flatMap((g) => g.ids.map((i) => short[i]));
    const loose = single.filter((s) => !found.some((q) => inQuad(q.ps, s.x0, s.y0) && inQuad(q.ps, s.x1, s.y1))
      && !boxSegs.some((b) => onSeg(b, s, 0.03, 3 * sw)));
    const big = (p) => ({ x: p.x * f, y: p.y * f });
    const bigSeg = (s) => ({ x0: s.x0 * f, y0: s.y0 * f, x1: s.x1 * f, y1: s.y1 * f, len: s.len * f });
    return {
      // 箱：角でつながった箱の数か、離れた形の数の多い方（線が角で出会わない描き方でも、離れていれば数える）
      blobs: keep.length, lines, sets: setSegs.length, planes, frames, cornerLines,
      boxes: Math.max(boxN, keep.length),
      segs: all.map(bigSeg),
      setSegs: setSegs.map(bigSeg),
      quads: qs.map((q) => q.ps.map(big)),
      openQuads: open.map((q) => q.ps.map(big)),
      boxGroups: bx.map((g) => g.ids.map((i) => bigSeg(short[i]))),
      blobBoxes,
      mixed: { blobs: curves, lines: loose.length, sets: setSegs.length, planes, frames, boxes: boxN },
    };
  }

  // ---------- 1本ずつたどって測る ----------
  /**
   * 線を1本ずつたどって、まっすぐさを測る。ほかの線と交わっていてもよい（交わるところは飛ばす）。
   * 数えるときに見つけた線（segs）の真ん中から両方へ、線の中心を追いかける。
   * → [{ x1, y1, x2, y2, len, wob, bow, spread, cover, … }]（単位は inkcheck.js の measureLine と同じ）
   */
  function traceLines(img, inkAt, segs, setSegs, pen) {
    const { width: W, height: H, data } = img;
    const side = Math.max(W, H);
    const step = 2;
    const dark = (x, y) => {
      const i = Math.round(x), j = Math.round(y);
      if (i < 0 || j < 0 || i >= W || j >= H) return 0;
      const o = (j * W + i) * 4;
      return 255 - (data[o] + data[o + 1] + data[o + 2]) / 3;
    };
    /** (x, y) を通る、向き (dx, dy) の線を横に切って、いちばん近いインクの続きの中心と幅。無ければ null */
    const cut = (x, y, dx, dy, reach) => {
      let best = null, run = null;
      const end = () => { if (run && (!best || Math.abs(run.c) < Math.abs(best.c))) best = run; run = null; };
      let from = null;
      for (let o = -reach; o <= reach + 0.01; o += 0.5) {
        if (inkAt(x - dy * o, y + dx * o)) {
          if (from == null) from = o;
          run = { a: from, b: o, c: (from + o) / 2 };
        } else { end(); from = null; }
      }
      end();
      if (!best) return null;
      // 濃さで重みを付けて、画素より細かく中心を出す
      let s = 0, t = 0;
      for (let o = best.a - 1; o <= best.b + 1.01; o += 0.5) { const d = dark(x - dy * o, y + dx * o); s += d; t += d * o; }
      return { o: s ? t / s : best.c, w: best.b - best.a + 0.5 };
    };
    const reach = 3 * pen + 3;
    const walk = (x, y, dx, dy, dir, thick) => {
      const pts = [];
      pts.crossed = false; // ほかの線と交わったか
      let ux = dx * dir, uy = dy * dir, gap = 0, near = 0;
      for (let n = 0; n < side; n++) {
        x += ux * step; y += uy * step;
        const c = cut(x, y, ux, uy, reach);
        if (!c) { gap += step; if (gap > 3 * pen + 4) break; continue; }
        gap = 0;
        // 太いところは、ほかの線と交わっている：向きを変えずに通り抜ける
        if (c.w > thick) { near = 6; if (pts.length > 6) pts.crossed = true; continue; }
        if (Math.abs(c.o) > pen + 1) continue;
        // 交わったすぐあとは、となりの線と区別しにくいので、まだ向きに使わない
        if (near > 0) { near--; continue; }
        x -= uy * c.o; y += ux * c.o;
        pts.push([x, y, c.w]);
        // 向きは、少し前の点からゆっくり変える
        const b = pts[Math.max(0, pts.length - 24)];
        const l = Math.hypot(x - b[0], y - b[1]);
        if (l > 24) {
          ux = 0.8 * ux + 0.2 * (x - b[0]) / l; uy = 0.8 * uy + 0.2 * (y - b[1]) / l;
          const m = Math.hypot(ux, uy); ux /= m; uy /= m;
        }
        if (ux * dx * dir + uy * dy * dir < 0.91) break; // もとの向きから24度以上それたら、別の線に入った
      }
      return pts;
    };
    const out = [];
    const long = segs.filter((s) => !setSegs.some((b) => onSeg(s, b, 0.12))).sort((a, b) => b.len - a.len);
    for (const s of long) {
      const dx = (s.x1 - s.x0) / s.len, dy = (s.y1 - s.y0) / s.len;
      // 始める点：真ん中の近くで、1本だけになっているところ
      let at = null;
      for (let k = 0; k <= 16 && !at; k++) {
        const t = 0.5 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.04;
        const x = s.x0 + (s.x1 - s.x0) * t, y = s.y0 + (s.y1 - s.y0) * t;
        const c = cut(x, y, dx, dy, Math.max(reach, 0.05 * s.len));
        if (c && c.w <= 2 * pen + 1) at = [x - dy * c.o, y + dx * c.o, c.w];
      }
      if (!at) continue;
      const thick = 1.5 * at[2] + 1.5;
      const back = walk(at[0], at[1], dx, dy, -1, thick), fore = walk(at[0], at[1], dx, dy, 1, thick);
      const crossed = back.crossed || fore.crossed;
      const pts = [...back.reverse(), at, ...fore];
      if (pts.length < 12) continue;
      const m = fitTrace(pts);
      if (!m || m.len < 0.07 * side || m.cover < 0.6 || m.bow > 12 || m.wob > 4) continue;
      // 見つけた線と向きが違うもの・交わったあとに折れているものは、別の線に乗り移っている。
      // 交わっていない線は、どんなにふるえていても捨てない（下手な線だけ抜けると、値がよく見えてしまう）
      if (Math.abs((m.x2 - m.x1) * dy - (m.y2 - m.y1) * dx) > 0.07 * m.len || (crossed && m.kink > 1.2 + 0.6 * m.bow)) continue;
      if (setSegs.some((b) => onSeg({ ...s, x0: m.x1, y0: m.y1, x1: m.x2, y1: m.y2 }, b, 0.12))) continue;
      const near = (o) => {
        const d = (a, b, c, e) => Math.hypot(a - c, b - e), tol = 0.08 * Math.max(o.len, m.len) + 4;
        return (d(o.x1, o.y1, m.x1, m.y1) < tol && d(o.x2, o.y2, m.x2, m.y2) < tol) || (d(o.x1, o.y1, m.x2, m.y2) < tol && d(o.x2, o.y2, m.x1, m.y1) < tol);
      };
      if (!out.some(near)) out.push(m);
    }
    return out;
  }

  /** たどった点に、直線とゆるい弓なりを当てはめる。端の 3% は、点や払いが入るので使わない */
  function fitTrace(all) {
    const a = all[0], b = all[all.length - 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 20) return null;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    const rows = all.map((p) => [((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / L, (p[1] - a[1]) * ux - (p[0] - a[0]) * uy, p])
      .filter(([t]) => t >= 0.03 && t <= 0.97);
    if (rows.length < 10) return null;
    // s = c0 + c1 τ + c2 τ²（τ は -1〜1）
    const fit = (rs) => {
      const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], R = [0, 0, 0];
      for (const [t, s] of rs) {
        const v = [1, 2 * t - 1, (2 * t - 1) ** 2];
        for (let i = 0; i < 3; i++) { R[i] += v[i] * s; for (let j = 0; j < 3; j++) N[i][j] += v[i] * v[j]; }
      }
      return solve3(N, R);
    };
    const c = fit(rows);
    if (!c) return null;
    const res = rows.map(([t, s]) => s - (c[0] + c[1] * (2 * t - 1) + c[2] * (2 * t - 1) ** 2));
    const wobPx = Math.sqrt(res.reduce((x, r) => x + r * r, 0) / res.length);
    const bowPx = Math.abs(c[2]);
    const kink = (Math.max(...res.map(Math.abs)) / L) * 100;
    const spreadPx = quantile(rows.map((r) => r[2][2]), 0.5);
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    const box = { x: Math.min(...xs), y: Math.min(...ys) };
    box.w = Math.max(...xs) - box.x; box.h = Math.max(...ys) - box.y;
    return { kind: 'line', x1: a[0], y1: a[1], x2: b[0], y2: b[1], len: L, wobPx, bowPx, spreadPx, box, kink,
      wob: (wobPx / L) * 100, bow: (bowPx / L) * 100, spread: (spreadPx / L) * 100, cover: Math.min(1, (rows.length * 2) / (0.94 * L)) };
  }
  function solve3(N, R) {
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(N);
    if (Math.abs(D) < 1e-9) return null;
    return [0, 1, 2].map((k) => det(N.map((r, i) => r.map((v, j) => (j === k ? R[i] : v)))) / D);
  }

  /** 重ね線の束の幅：線に沿って横に切ったときの、いちばん外側の線どうしの間（長さに対する%） */
  function measureSet(s, inkAt) {
    const dx = (s.x1 - s.x0) / s.len, dy = (s.y1 - s.y0) / s.len, w = Math.max(10, 0.07 * s.len), out = [];
    for (let q = 0.05; q <= 0.951; q += 0.02) {
      const x = s.x0 + dx * s.len * q, y = s.y0 + dy * s.len * q;
      let a = null, b = null;
      for (let o = -w; o <= w; o += 0.5) if (inkAt(x - dy * o, y + dx * o)) { if (a == null) a = o; b = o; }
      if (a != null) out.push(b - a + 0.5);
    }
    const spreadPx = quantile(out, 0.5);
    const box = { x: Math.min(s.x0, s.x1), y: Math.min(s.y0, s.y1), w: Math.abs(s.x1 - s.x0), h: Math.abs(s.y1 - s.y0) };
    return { kind: 'line', set: 1, x1: s.x0, y1: s.y0, x2: s.x1, y2: s.y1, len: s.len, box, wob: 0, bow: 0, wobPx: 0, bowPx: 0, spreadPx, spread: (spreadPx / s.len) * 100, cover: out.length / 46 };
  }

  /**
   * 線の練習の絵から、1回ずつ引いた線（lines）と、重ね線の束（sets）を測る。
   * all … countAll の結果（あれば数え直さない）
   */
  function measureAll(img, Ink, all = countAll(img, Ink)) {
    const pr = prepare(img, Ink);
    if (!pr) return { lines: [], sets: [] };
    const pen = Math.max(1.5, Math.min(0.004 * Math.max(img.width, img.height), pr.sw * pr.cc.f));
    return { lines: traceLines(img, pr.inkAt, all.segs, all.setSegs, pen), sets: all.setSegs.map((s) => measureSet(s, pr.inkAt)) };
  }

  /** 数え方の名前 → 結果の数 */
  const pick = (all, by) => all[by] != null ? all[by] : all.blobs;
  const KINDS = ['blobs', 'lines', 'sets', 'planes', 'frames', 'boxes'];

  return { prepare, segments, merge, cornerCands, quads, boxes, countAll, measureAll, pick, KINDS };
})();

if (typeof module !== 'undefined') module.exports = Strokes;
