'use strict';
// 書き出した課題の画像から、楕円と直線のずれを測る（画面とテストの両方で使う）。
//
// 画素の並び（RGBA）からインクの点を集め、いちばん合う楕円・直線を当てはめて、
// 線がそこからどれだけ離れているかを、楕円の大きさ・線の長さに対する割合（%）で出す。
// 割合にしているので、書き出す大きさが違っても比べられる（同じペンの太さで比べるのがよい）。
//
// 楕円
//   err    … 形のずれ。楕円を72の向きに分け、それぞれの線の真ん中が理想の楕円からどれだけ離れているか（平均の大きさ、半径に対する%）
//   spread … 重ねの幅。2〜3周なぞった線の幅（ペンの太さも入る、半径に対する%）
//   cover  … 一周のうち線がある割合（0〜1）
// 直線
//   wob    … ぶれ。線のがたつき（ゆるい弓なりを除いた残り、長さに対する%）
//   bow    … 曲がり。弓なりの量（真ん中のふくらみ、長さに対する%）
//   spread … 重ねの幅。重ね線の束の幅（1本ならペンの太さ、長さに対する%）

const Ink = (() => {
  // ---- 小さな道具 ----

  /** 決まった並びの乱数（同じ画像なら毎回同じ結果になるように） */
  function rng(seed = 12345) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function quantile(sorted, q) {
    if (!sorted.length) return 0;
    const i = Math.min(sorted.length - 1, Math.max(0, (sorted.length - 1) * q));
    const lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }
  const sortNum = (a) => Float64Array.from(a).sort();
  const median = (a) => quantile(sortNum(a), 0.5);

  /** 連立一次方程式（部分ピボット付きのガウスの消去法）。解けなければ null */
  function solve(M, b) {
    const n = b.length;
    const A = M.map((r, i) => [...r, b[i]]);
    let scale = 0;
    for (const r of M) for (const v of r) scale = Math.max(scale, Math.abs(v));
    const eps = 1e-12 * (scale || 1);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      if (Math.abs(A[p][c]) < eps) return null;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = c + 1; r < n; r++) {
        const f = A[r][c] / A[c][c];
        if (f) for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
      }
    }
    const x = new Array(n);
    for (let r = n - 1; r >= 0; r--) {
      let s = A[r][n];
      for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
      x[r] = s / A[r][r];
    }
    return x.every(Number.isFinite) ? x : null;
  }

  /** 0..n-1 から、多くても max 個を等間隔に選ぶ */
  function sampleIdx(n, max) {
    const step = Math.max(1, n / max);
    const out = [];
    for (let i = 0; i < n && out.length < max; i += step) out.push(Math.floor(i));
    return out;
  }

  function bbox(xs, ys) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < xs.length; i++) {
      if (xs[i] < x0) x0 = xs[i];
      if (xs[i] > x1) x1 = xs[i];
      if (ys[i] < y0) y0 = ys[i];
      if (ys[i] > y1) y1 = ys[i];
    }
    return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  /** 主成分（点の集まりの向き）。l1 ≧ l2、(ux, uy) は長い方の向き */
  function pca(xs, ys, idx) {
    const ids = idx || xs.map((_, i) => i);
    const n = ids.length;
    let cx = 0, cy = 0;
    for (const i of ids) { cx += xs[i]; cy += ys[i]; }
    cx /= n; cy /= n;
    let sxx = 0, syy = 0, sxy = 0;
    for (const i of ids) {
      const dx = xs[i] - cx, dy = ys[i] - cy;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    sxx /= n; syy /= n; sxy /= n;
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const m = (sxx + syy) / 2, d = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
    return { cx, cy, ux: Math.cos(th), uy: Math.sin(th), l1: m + d, l2: Math.max(0, m - d) };
  }

  // ---- インクの点 ----

  /** 白い紙に重ねたときの明るさ（0〜255）。透明な部分は紙 */
  function lumAt(d, i) {
    const a = d[i + 3] / 255;
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return 255 - (255 - l) * a;
  }

  /** 大津の方法で、インクと紙の境目を決める（これ以下の明るさをインクとする） */
  function otsu(hist, total) {
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = -1, t = 127;
    for (let i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += i * hist[i];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) ** 2;
      if (between > best) { best = between; t = i; }
    }
    return t;
  }

  function clampBox(img, box) {
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    const x2 = Math.min(img.width, Math.ceil(box.x + box.w)), y2 = Math.min(img.height, Math.ceil(box.y + box.h));
    return { x, y, w: Math.max(0, x2 - x), h: Math.max(0, y2 - y) };
  }

  /**
   * 範囲の中のインクの明るさの境目。ほとんど同じ明るさ（何も描いていない）なら null。
   * step … 大きい範囲は間引いて数える
   */
  function threshold(img, box) {
    const b = clampBox(img, box || { x: 0, y: 0, w: img.width, h: img.height });
    if (!b.w || !b.h) return null;
    const step = Math.max(1, Math.floor(Math.sqrt((b.w * b.h) / 2e6)));
    const hist = new Float64Array(256);
    let total = 0, lo = 255, hi = 0;
    for (let y = b.y; y < b.y + b.h; y += step) {
      for (let x = b.x; x < b.x + b.w; x += step) {
        const v = Math.round(lumAt(img.data, (y * img.width + x) * 4));
        hist[v]++;
        total++;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (hi - lo < 40) return null;
    return Math.min(215, Math.max(50, otsu(hist, total)));
  }

  /** 範囲の中のインクの点（画素の中心の座標）。thr を渡さなければ範囲の中で決める */
  function inkPoints(img, box, thr) {
    const b = clampBox(img, box);
    const t = thr == null ? threshold(img, b) : thr;
    const xs = [], ys = [];
    if (t == null) return { xs, ys, thr: null };
    for (let y = b.y; y < b.y + b.h; y++) {
      for (let x = b.x; x < b.x + b.w; x++) {
        if (lumAt(img.data, (y * img.width + x) * 4) <= t) { xs.push(x + 0.5); ys.push(y + 0.5); }
      }
    }
    return { xs, ys, thr: t };
  }

  // ---- 直線 ----

  /** 直線を当てはめて測る。合わなければ null */
  function measureLine(xs, ys, opts = {}) {
    const n = xs.length;
    if (n < 15) return null;
    const rnd = rng(opts.seed || 7);
    const bb = bbox(xs, ys);
    const diag = Math.hypot(bb.w, bb.h);
    const tol = Math.max(1.5, 0.015 * diag);
    // 枠やほかの線が少し入っていても、いちばん多くの点が乗る直線を探す（RANSAC）
    const sub = sampleIdx(n, 1500);
    let best = null, bestCount = -1;
    for (let it = 0; it < 160; it++) {
      const i = sub[Math.floor(rnd() * sub.length)], j = sub[Math.floor(rnd() * sub.length)];
      const dx = xs[j] - xs[i], dy = ys[j] - ys[i];
      const len = Math.hypot(dx, dy);
      if (len < diag * 0.25) continue;
      const nx = -dy / len, ny = dx / len;
      let count = 0;
      for (const k of sub) if (Math.abs((xs[k] - xs[i]) * nx + (ys[k] - ys[i]) * ny) < tol) count++;
      if (count > bestCount) { bestCount = count; best = { x0: xs[i], y0: ys[i], nx, ny }; }
    }
    if (!best) {
      const p = pca(xs, ys);
      best = { x0: p.cx, y0: p.cy, nx: -p.uy, ny: p.ux };
    }
    // 線の束（重ね線）も入るよう、広めに取って向きを決め直す
    const band = 4 * tol;
    let mem = [];
    for (let k = 0; k < n; k++) if (Math.abs((xs[k] - best.x0) * best.nx + (ys[k] - best.y0) * best.ny) < band) mem.push(k);
    let p = null;
    for (let r = 0; r < 2 && mem.length >= 15; r++) {
      p = pca(xs, ys, mem);
      const nx = -p.uy, ny = p.ux;
      mem = [];
      for (let k = 0; k < n; k++) if (Math.abs((xs[k] - p.cx) * nx + (ys[k] - p.cy) * ny) < band) mem.push(k);
    }
    if (mem.length < 15) return null;
    p = pca(xs, ys, mem);
    const ux = p.ux, uy = p.uy, nx = -uy, ny = ux;
    const ts = mem.map((k) => (xs[k] - p.cx) * ux + (ys[k] - p.cy) * uy);
    const ss = mem.map((k) => (xs[k] - p.cx) * nx + (ys[k] - p.cy) * ny);
    const tsorted = sortNum(ts);
    const tmin = quantile(tsorted, 0.005), tmax = quantile(tsorted, 0.995);
    const L = tmax - tmin;
    if (L < 12) return null;
    // 線を長さの方向に区切り、それぞれの区切りで線の真ん中と幅を取る（ペンの太さに左右されない）
    const nb = Math.max(6, Math.min(60, Math.floor(L / 5)));
    const bins = Array.from({ length: nb }, () => []);
    ts.forEach((t, i) => {
      if (t < tmin || t > tmax) return;
      bins[Math.min(nb - 1, Math.floor(((t - tmin) / L) * nb))].push(ss[i]);
    });
    const tau = [], mid = [], widths = [];
    bins.forEach((b, k) => {
      if (b.length < 2) return;
      const s = sortNum(b);
      tau.push(((k + 0.5) / nb) * 2 - 1);
      mid.push(quantile(s, 0.5));
      widths.push(quantile(s, 0.9) - quantile(s, 0.1) + 1);
    });
    if (tau.length < 4) return null;
    // 弓なり（2次式）を当てはめる：s = c0 + c1 τ + c2 τ²（τ は -1〜1）。真ん中のふくらみ＝|c2|
    const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], R = [0, 0, 0];
    tau.forEach((t, i) => {
      const v = [1, t, t * t];
      for (let a = 0; a < 3; a++) { R[a] += v[a] * mid[i]; for (let b = 0; b < 3; b++) N[a][b] += v[a] * v[b]; }
    });
    const c = solve(N, R) || [median(mid), 0, 0];
    let sq = 0;
    tau.forEach((t, i) => { sq += (mid[i] - (c[0] + c[1] * t + c[2] * t * t)) ** 2; });
    const wobPx = Math.sqrt(sq / tau.length);
    const bowPx = Math.abs(c[2]);
    const spreadPx = median(widths);
    const dots = tau.map((t, i) => {
      const tt = tmin + ((t + 1) / 2) * L;
      return [p.cx + ux * tt + nx * mid[i], p.cy + uy * tt + ny * mid[i], (mid[i] / L) * 100];
    });
    return {
      kind: 'line',
      x1: p.cx + ux * tmin, y1: p.cy + uy * tmin, x2: p.cx + ux * tmax, y2: p.cy + uy * tmax,
      len: L,
      wob: (wobPx / L) * 100, bow: (bowPx / L) * 100, spread: (spreadPx / L) * 100,
      wobPx, bowPx, spreadPx,
      cover: tau.length / nb,
      n: mem.length,
      inl: mem.length / n,
      dots,
    };
  }

  /**
   * 囲んだ範囲を端から端まで横切る直線（表や平面の枠）の点を取り除いた、残りの点の番号。
   * 楕円のどこかが平らでも、囲んだ範囲を横切るほど長くまっすぐにはならないので、楕円は残る
   */
  function stripFrames(xs, ys, box, opts = {}) {
    const rnd = rng(opts.seed || 5);
    let keep = xs.map((_, i) => i);
    const minSide = Math.min(box.w, box.h);
    for (let round = 0; round < 8 && keep.length > 50; round++) {
      const sub = sampleIdx(keep.length, 1500).map((j) => keep[j]);
      let best = null, bestCount = 0;
      for (let it = 0; it < 250; it++) {
        const i = sub[Math.floor(rnd() * sub.length)], j = sub[Math.floor(rnd() * sub.length)];
        const dx = xs[j] - xs[i], dy = ys[j] - ys[i];
        const len = Math.hypot(dx, dy);
        if (len < 0.3 * minSide) continue;
        const ux = dx / len, uy = dy / len;
        // 直線が囲んだ範囲の中を通る部分（t の範囲）
        let ta = -Infinity, tb = Infinity;
        const clip = (p0, u, lo, hi) => {
          if (Math.abs(u) < 1e-9) return p0 >= lo && p0 <= hi;
          let t1 = (lo - p0) / u, t2 = (hi - p0) / u;
          if (t1 > t2) [t1, t2] = [t2, t1];
          ta = Math.max(ta, t1); tb = Math.min(tb, t2);
          return true;
        };
        if (!clip(xs[i], ux, box.x, box.x + box.w) || !clip(ys[i], uy, box.y, box.y + box.h)) continue;
        const clipLen = tb - ta;
        if (!(clipLen > 20)) continue;
        // 横切る部分の 90% 以上に線があるか（20に区切って18以上）
        const filled = new Uint8Array(20);
        let count = 0;
        for (const k of sub) {
          const ox = xs[k] - xs[i], oy = ys[k] - ys[i];
          if (Math.abs(ox * -uy + oy * ux) >= 2) continue;
          count++;
          const t = ox * ux + oy * uy;
          if (t >= ta && t <= tb) filled[Math.min(19, Math.floor(((t - ta) / clipLen) * 20))] = 1;
        }
        if (filled.reduce((a, v) => a + v, 0) < 18) continue;
        if (count > bestCount) { bestCount = count; best = { x0: xs[i], y0: ys[i], ux, uy, clipLen, count }; }
      }
      if (!best) break;
      // 線の太さに合わせて取り除く幅を決める
      const d = (k) => Math.abs((xs[k] - best.x0) * -best.uy + (ys[k] - best.y0) * best.ux);
      const close = sortNum(keep.map(d).filter((v) => v < 6));
      const band = Math.max(2.5, 1.5 * quantile(close, 0.9));
      if (opts.found) opts.found.push({ x0: best.x0, y0: best.y0, ux: best.ux, uy: best.uy, band });
      keep = keep.filter((k) => d(k) >= band);
    }
    return keep;
  }

  // ---- 楕円 ----
  // 円錐曲線 A x² + B xy + C y² + D x + E y + F = 0 を、A + C = 1 として当てはめる
  // （A + C は回転・平行移動で変わらないので、向きや位置で結果が変わらない）

  /** 最小二乗で当てはめる（w … 点ごとの重み。省くと全部1）→ [A, B, C, D, E, F] か null */
  function fitConic(X, Y, idx, w) {
    const N = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
    const R = [0, 0, 0, 0, 0];
    idx.forEach((i, j) => {
      const wt = w ? w[j] : 1;
      if (!wt) return;
      const x = X[i], y = Y[i];
      const v = [x * x - y * y, x * y, x, y, 1];
      const rhs = -y * y;
      for (let a = 0; a < 5; a++) {
        R[a] += wt * v[a] * rhs;
        for (let b = a; b < 5; b++) N[a][b] += wt * v[a] * v[b];
      }
    });
    for (let a = 0; a < 5; a++) for (let b = 0; b < a; b++) N[a][b] = N[b][a];
    const s = solve(N, R);
    return s ? [s[0], s[1], 1 - s[0], s[2], s[3], s[4]] : null;
  }

  /** 5つの点をちょうど通る曲線 */
  function conic5(X, Y, ids) {
    const M = ids.map((i) => [X[i] * X[i] - Y[i] * Y[i], X[i] * Y[i], X[i], Y[i], 1]);
    const s = solve(M, ids.map((i) => -Y[i] * Y[i]));
    return s ? [s[0], s[1], 1 - s[0], s[2], s[3], s[4]] : null;
  }

  /** 曲線が楕円なら、中心・半径・向き。a は角度 th の向きの半径、b はそれと直角の向き */
  function conicParams(cn) {
    const [A, B, C, D, E, F] = cn;
    const disc = B * B - 4 * A * C;
    if (!(disc < 0)) return null;
    const cx = (2 * C * D - B * E) / disc, cy = (2 * A * E - B * D) / disc;
    const fc = A * cx * cx + B * cx * cy + C * cy * cy + D * cx + E * cy + F;
    const th = 0.5 * Math.atan2(B, A - C);
    const co = Math.cos(th), si = Math.sin(th);
    const la = A * co * co + B * si * co + C * si * si;
    const lb = A * si * si - B * si * co + C * co * co;
    const a2 = -fc / la, b2 = -fc / lb;
    if (!(a2 > 0 && b2 > 0)) return null;
    return { cx, cy, a: Math.sqrt(a2), b: Math.sqrt(b2), th };
  }

  /** 曲線からの近似の距離（外側が正） */
  function sampson(cn, x, y) {
    const [A, B, C, D, E, F] = cn;
    const q = A * x * x + B * x * y + C * y * y + D * x + E * y + F;
    const gx = 2 * A * x + B * y + D, gy = B * x + 2 * C * y + E;
    const g = Math.hypot(gx, gy);
    return g > 1e-12 ? q / g : Infinity;
  }

  /** 楕円を当てはめて測る。合わなければ null */
  function measureEllipse(xs, ys, opts = {}) {
    const n = xs.length;
    if (n < 25) return null;
    const rnd = rng(opts.seed || 11);
    const bb = bbox(xs, ys);
    const size = Math.max(bb.w, bb.h);
    if (size < 12) return null;
    // 計算を安定させるため、点を中心 0・大きさ 1 ほどにそろえる
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    let ss = 0;
    for (let i = 0; i < n; i++) ss += (xs[i] - mx) ** 2 + (ys[i] - my) ** 2;
    const s = Math.sqrt(ss / n) || 1;
    const X = xs.map((x) => (x - mx) / s), Y = ys.map((y) => (y - my) / s);
    const tolN = Math.max(1.5, 0.025 * size) / s;
    const bx0 = (bb.x0 - mx) / s, bx1 = (bb.x1 - mx) / s, by0 = (bb.y0 - my) / s, by1 = (bb.y1 - my) / s;
    const okShape = (p) => p
      && Math.max(p.a, p.b) * s <= 0.8 * size
      && Math.min(p.a, p.b) * s >= 0.015 * size
      && p.cx >= bx0 && p.cx <= bx1 && p.cy >= by0 && p.cy <= by1;

    // 枠の線などが入っていても、いちばん多くの点が乗る楕円を探す（RANSAC）
    const sub = sampleIdx(n, 1200);
    let best = null, bestCount = -1;
    for (let it = 0; it < 400; it++) {
      const ids = new Set();
      while (ids.size < 5) ids.add(sub[Math.floor(rnd() * sub.length)]);
      const cn = conic5(X, Y, [...ids]);
      if (!cn || !okShape(conicParams(cn))) continue;
      let count = 0;
      for (const k of sub) if (Math.abs(sampson(cn, X[k], Y[k])) < tolN) count++;
      if (count > bestCount) { bestCount = count; best = cn; }
    }
    let cn = best || fitConic(X, Y, X.map((_, i) => i));
    if (!cn) return null;
    // 当てはめ直す。楕円から離れた点ほど軽く扱う（Tukey の重み）ので、近くにある枠の線に引っぱられにくい。
    // 重みを付ける幅 cut は、線の束（2〜3周なぞった線）のばらつきに合わせて決める
    let cut = 2 * tolN;
    const near = (c, lim) => {
      const ids = [], ds = [];
      for (let k = 0; k < n; k++) {
        const d = sampson(c, X[k], Y[k]);
        if (Math.abs(d) < lim) { ids.push(k); ds.push(d); }
      }
      return { ids, ds };
    };
    for (let r = 0; r < 6; r++) {
      const { ds } = near(cn, 3 * tolN);
      if (ds.length < 20) break;
      const sigma = 1.4826 * median(ds.map(Math.abs));
      cut = Math.min(3 * tolN, Math.max(tolN, 4.685 * sigma));
      const m = near(cn, cut);
      if (m.ids.length < 20) break;
      const w = m.ds.map((d) => (1 - (d / cut) ** 2) ** 2);
      const c2 = fitConic(X, Y, m.ids, w);
      if (!c2 || !okShape(conicParams(c2))) break;
      cn = c2;
    }
    const pn = conicParams(cn);
    if (!okShape(pn)) return null;
    const mem = near(cn, cut).ids;
    if (mem.length < 20) return null;
    // 画素の単位に戻す
    const cx = pn.cx * s + mx, cy = pn.cy * s + my, a = pn.a * s, b = pn.b * s, th = pn.th;
    const co = Math.cos(th), si = Math.sin(th);
    // 楕円をぐるりと72の向きに分け、それぞれで線の真ん中（理想からの距離）と幅を取る
    const NB = 72;
    const bins = Array.from({ length: NB }, () => []);
    for (const k of mem) {
      const dx = xs[k] - cx, dy = ys[k] - cy;
      const u = dx * co + dy * si, v = -dx * si + dy * co;
      const phi = Math.atan2(v / b, u / a);
      const bin = Math.min(NB - 1, Math.floor(((phi + Math.PI) / (2 * Math.PI)) * NB));
      bins[bin].push(sampson(cn, X[k], Y[k]) * s);
    }
    const r = (a + b) / 2;
    const centers = [], widths = [], dots = [];
    bins.forEach((bin, k) => {
      if (bin.length < 2) return;
      const sorted = sortNum(bin);
      const c = quantile(sorted, 0.5);
      centers.push(c);
      widths.push(quantile(sorted, 0.9) - quantile(sorted, 0.1) + 1);
      const phi = -Math.PI + ((k + 0.5) / NB) * 2 * Math.PI;
      const lx = a * Math.cos(phi), ly = b * Math.sin(phi);
      let gx = Math.cos(phi) / a, gy = Math.sin(phi) / b;
      const g = Math.hypot(gx, gy);
      gx /= g; gy /= g;
      const px = cx + lx * co - ly * si + (gx * co - gy * si) * c;
      const py = cy + lx * si + ly * co + (gx * si + gy * co) * c;
      dots.push([px, py, (c / r) * 100]);
    });
    if (centers.length < 12) return null;
    // 取り除いた枠の線の下に隠れている向きは、線が無くても欠けとして数えない
    let hidden = 0;
    if (opts.hidden && opts.hidden.length) {
      bins.forEach((bin, k) => {
        if (bin.length >= 2) return;
        const phi = -Math.PI + ((k + 0.5) / NB) * 2 * Math.PI;
        const lx = a * Math.cos(phi), ly = b * Math.sin(phi);
        const px = cx + lx * co - ly * si, py = cy + lx * si + ly * co;
        if (opts.hidden.some((h) => Math.abs((px - h.x0) * -h.uy + (py - h.y0) * h.ux) < h.band + 1.5)) hidden++;
      });
    }
    const errPx = Math.sqrt(centers.reduce((t, c) => t + c * c, 0) / centers.length);
    const spreadPx = median(widths);
    // 長い方を a にする
    const big = a >= b;
    return {
      kind: 'ellipse',
      cx, cy,
      a: big ? a : b, b: big ? b : a,
      th: ((big ? th : th + Math.PI / 2) * 180) / Math.PI,
      r,
      err: (errPx / r) * 100, spread: (spreadPx / r) * 100,
      errPx, spreadPx,
      cover: centers.length / (NB - hidden),
      n: mem.length,
      inl: mem.length / n,
      dots,
    };
  }

  /** 当てはめた楕円の外形が、インクのかたまりの外形とほぼ同じか（くっついた楕円をまとめて1つにしていないか） */
  function fillsBox(m, box) {
    const t = (m.th * Math.PI) / 180;
    const w = 2 * Math.hypot(m.a * Math.cos(t), m.b * Math.sin(t));
    const h = 2 * Math.hypot(m.a * Math.sin(t), m.b * Math.cos(t));
    const near = (p, q, size) => Math.abs(p - q) <= 0.12 * size + 6;
    return near(w, box.w, box.w) && near(h, box.h, box.h)
      && near(m.cx, box.x + box.w / 2, box.w) && near(m.cy, box.y + box.h / 2, box.h);
  }

  /** 楕円（測った結果の cx, cy, a, b, th［度］）からの近似の距離（外側が正） */
  function ellipseDist(m, x, y) {
    const t = (m.th * Math.PI) / 180;
    const dx = x - m.cx, dy = y - m.cy;
    const u = dx * Math.cos(t) + dy * Math.sin(t), v = -dx * Math.sin(t) + dy * Math.cos(t);
    const f = (u * u) / (m.a * m.a) + (v * v) / (m.b * m.b) - 1;
    const g = Math.hypot((2 * u) / (m.a * m.a), (2 * v) / (m.b * m.b));
    return g > 1e-12 ? f / g : Infinity;
  }

  /** 細長ければ直線、そうでなければ楕円 */
  function classify(xs, ys) {
    if (xs.length < 3) return 'line';
    const p = pca(xs, ys);
    return Math.sqrt(p.l2 / Math.max(1e-9, p.l1)) < 0.1 ? 'line' : 'ellipse';
  }

  function measurePoints(xs, ys, kind, opts) {
    const k = kind === 'line' || kind === 'ellipse' ? kind : classify(xs, ys);
    return k === 'line' ? measureLine(xs, ys, opts) : measureEllipse(xs, ys, opts);
  }

  /** 囲んだ範囲の線を測る。kind = 'auto' | 'ellipse' | 'line'。楕円は、範囲を横切る枠の線を除いてから測る */
  function measureBox(img, box, kind = 'auto', opts = {}) {
    const { xs, ys } = inkPoints(img, box);
    const k = kind === 'line' || kind === 'ellipse' ? kind : classify(xs, ys);
    if (k === 'line') return measureLine(xs, ys, opts);
    const cb = clampBox(img, box);
    const plain = measureEllipse(xs, ys, opts);
    const fr = frames(xs, ys, cb, plain, opts);
    const ell = fr
      ? measureEllipse(fr.keep.map((i) => xs[i]), fr.keep.map((i) => ys[i]), { ...opts, hidden: fr.found }) || plain
      : plain;
    if (kind === 'ellipse' || (ell && ell.cover >= 0.8)) return ell;
    // 斜めの直線を囲むと、となりの線も入って楕円に見えることがある。
    // 楕円が一周そろわず、囲んだ範囲を横切る直線がはっきり取れるなら直線にする
    const ln = measureLine(xs, ys, opts);
    if (ln && ln.cover >= 0.7 && ln.len >= 0.6 * Math.max(cb.w, cb.h)) return ln;
    return ell || ln;
  }

  /**
   * 囲んだ範囲を横切る枠の線があれば { keep: 残す点の番号, found: 枠の線 }、無ければ null。
   * 取り除く点の多くが、そのまま当てはめた楕円の上にあるなら、それは枠ではなく楕円の一部（細い楕円の平らなところ）
   */
  function frames(xs, ys, box, plain, opts = {}) {
    const found = [];
    const keep = stripFrames(xs, ys, box, { ...opts, found });
    if (keep.length === xs.length) return null;
    if (plain) {
      const kept = new Set(keep);
      const removed = xs.map((_, i) => i).filter((i) => !kept.has(i));
      const band = Math.max(3, plain.spreadPx);
      const onEllipse = removed.filter((i) => Math.abs(ellipseDist(plain, xs[i], ys[i])) < band).length / removed.length;
      if (onEllipse > 0.6) return null;
    }
    return { keep, found };
  }

  // ---- 画像全体から、離れている線を探して全部測る ----

  /**
   * つながっているインクのかたまり（8方向）。大きい画像は縮めて数える（細い線が切れないよう、濃い方を残す）。
   * → { f, w, h, labels, comps: [{ id, count, box }] }（box は元の画像の座標）
   */
  function components(img, thr) {
    const W = img.width, H = img.height;
    const f = Math.max(1, Math.ceil(Math.max(W, H) / 1200));
    const w = Math.ceil(W / f), h = Math.ceil(H / f);
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < H; y++) {
      const row = Math.floor(y / f) * w;
      for (let x = 0; x < W; x++) {
        if (lumAt(img.data, (y * W + x) * 4) <= thr) mask[row + Math.floor(x / f)] = 1;
      }
    }
    const parent = new Int32Array(w * h).fill(-1);
    const find = (i) => {
      while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
      return i;
    };
    const union = (a, b) => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!mask[i]) continue;
        parent[i] = i;
        if (x > 0 && mask[i - 1]) union(i, i - 1);
        if (y > 0) {
          if (mask[i - w]) union(i, i - w);
          if (x > 0 && mask[i - w - 1]) union(i, i - w - 1);
          if (x < w - 1 && mask[i - w + 1]) union(i, i - w + 1);
        }
      }
    }
    const labels = new Int32Array(w * h).fill(-1);
    const byRoot = new Map();
    const comps = [];
    for (let i = 0; i < w * h; i++) {
      if (!mask[i]) continue;
      const r = find(i);
      let c = byRoot.get(r);
      if (!c) {
        c = { id: comps.length, count: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
        byRoot.set(r, c);
        comps.push(c);
      }
      labels[i] = c.id;
      c.count++;
      const x = i % w, y = (i - x) / w;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
    }
    for (const c of comps) {
      c.box = { x: c.x0 * f, y: c.y0 * f, w: Math.min(W, (c.x1 + 1) * f) - c.x0 * f, h: Math.min(H, (c.y1 + 1) * f) - c.y0 * f };
    }
    return { f, w, h, labels, comps };
  }

  /** かたまりに入るインクの点（元の画像の細かさで） */
  function compPoints(img, cc, comp, thr) {
    const xs = [], ys = [];
    const b = comp.box;
    for (let y = b.y; y < b.y + b.h; y++) {
      const row = Math.floor(y / cc.f) * cc.w;
      for (let x = b.x; x < b.x + b.w; x++) {
        if (cc.labels[row + Math.floor(x / cc.f)] !== comp.id) continue;
        if (lumAt(img.data, (y * img.width + x) * 4) <= thr) { xs.push(x + 0.5); ys.push(y + 0.5); }
      }
    }
    return { xs, ys };
  }

  /** 自動で探したかたまりが、1つの楕円・直線として信じてよいものか（インクの大部分がそれに乗っている） */
  function plausible(m) {
    if (!m) return false;
    if (m.kind === 'ellipse') return m.cover >= 0.7 && m.err < 10 && m.inl >= 0.8;
    return m.len >= 30 && m.cover >= 0.7 && m.bow < 15 && m.inl >= 0.85;
  }

  /**
   * 画像全体から、ほかの線と離れている楕円・直線を探して測る。
   * → { items: [{ box, ...測った結果 }], skipped }（skipped … 測れなかったかたまりの数。表の枠とつながった楕円など）
   */
  function autoMeasure(img, opts = {}) {
    const thr = threshold(img);
    if (thr == null) return { items: [], skipped: 0 };
    const cc = components(img, thr);
    const W = img.width, H = img.height;
    const minSide = Math.max(15, 0.015 * Math.min(W, H));
    const max = opts.max || 300;
    const cands = cc.comps
      .filter((c) => Math.max(c.box.w, c.box.h) >= minSide && c.count * cc.f * cc.f >= 30)
      .filter((c) => !(c.box.w > 0.85 * W && c.box.h > 0.85 * H)) // 紙全体の枠
      .sort((p, q) => (p.box.y - q.box.y) || (p.box.x - q.box.x));
    const items = [];
    let skipped = 0;
    for (const c of cands.slice(0, max)) {
      const { xs, ys } = compPoints(img, cc, c, thr);
      const m = measurePoints(xs, ys, opts.kind || 'auto', opts);
      // 枠とつながった楕円（表・平面の中）や、くっついた楕円どうしは、どこまでが1つの楕円か分からないので自動では測らない
      const ok = plausible(m) && (m.kind !== 'ellipse' || (fillsBox(m, c.box) && !frames(xs, ys, c.box, m, opts)));
      if (ok) items.push({ box: c.box, ...m });
      else skipped++;
    }
    return { items, skipped: skipped + Math.max(0, cands.length - max) };
  }

  return {
    rng, quantile, median, solve,
    threshold, inkPoints, pca, classify,
    measureLine, measureEllipse, measurePoints, measureBox,
    fitConic, conicParams, sampson,
    components, autoMeasure, plausible, stripFrames, ellipseDist, fillsBox,
  };
})();

if (typeof module !== 'undefined') module.exports = Ink;
