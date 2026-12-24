'use strict';
// 線・楕円のチェックの画面。
// 書き出した課題の画像を開き、楕円・直線をドラッグで囲むと、いちばん合う楕円・直線を重ねて、ずれを数字で出す。
// 計算は inkcheck.js。結果は記録ファイルの ink_checks（画像のパス → 測った値）に入れる。
// main.js の S・save・toast・esc・$・$$・G・showTab などを使う（main.js より先に読み込み、
// main.js の起動のときに Check.bind() で画面の操作をつなぐ）。

const Check = (() => {
  /** 計算に使う画像の長い辺の上限。大きい書き出しは縮めて測る（% の値は変わらない） */
  const MAX_SIDE = 3200;
  const KIND_LABEL = { ellipse: '楕円', line: '直線' };
  /** 赤い点を付けるずれの大きさ（楕円は半径の、直線は長さの %） */
  const DOT_LIMIT = { ellipse: 3, line: 1.5 };
  /** 楕円・直線の課題（今日の画面に「書き出した絵をチェック」を出す） */
  const LINE_EXERCISES = ['l1-superimposed', 'l1-ghosted-lines', 'l1-ghosted-planes', 'l1-ellipse-tables', 'l1-ellipses-in-planes', 'l1-funnels'];

  // path … 開いている画像（記録のキー）、W/H … 元の画像の大きさ、k … 計算に使う画像の縮め具合（1以下）
  // items … [{ kind, m, dots }]。m の座標は元の画像の画素。dots（ずれの点）はこの画面で測ったものだけ
  // z … 表示の倍率（元の画像の1画素が何px か）、fit … 全体を表示中
  const C = {
    path: null, name: '', date: '', W: 0, H: 0, k: 1, img: null, items: [],
    z: 1, fit: true, sel: -1, drag: null, busy: false, loadSeq: 0, clearArmed: false,
    show: '', counted: null, counting: false,
  };
  // show … 絵に重ねて見せる、数えたもの（strokes.js の数え方の名前。'' は重ねない）
  // counted … 開いている絵を数えた結果（Strokes.countAll。座標は計算に使った画像の画素）

  // ---------- 値 ----------
  const num = (v, d = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : 0);
  const pct = (v) => (v < 1 ? v.toFixed(2) : v.toFixed(1)) + '%';
  const avg = (a) => (a.length ? a.reduce((t, v) => t + v, 0) / a.length : NaN);
  const med = (a) => {
    if (!a.length) return NaN;
    const s = [...a].sort((x, y) => x - y);
    const h = Math.floor(s.length / 2);
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  };

  /** 測った結果を、元の画像の画素の単位にして記録の形にする（box は計算に使った画像の座標）。数字が壊れていれば null */
  function pack(r, box, auto, k = C.k) {
    const main = r.kind === 'ellipse' ? [r.err, r.spread, r.cx, r.cy, r.a, r.b] : [r.wob, r.bow, r.spread, r.x1, r.y1, r.x2, r.y2];
    if (!main.every(Number.isFinite)) return null;
    const s = 1 / k;
    const m = { auto: auto ? 1 : 0, bx: box.x * s, by: box.y * s, bw: box.w * s, bh: box.h * s, cover: r.cover };
    if (r.kind === 'ellipse') {
      Object.assign(m, {
        err: r.err, spread: r.spread, cx: r.cx * s, cy: r.cy * s, a: r.a * s, b: r.b * s, th: r.th,
        r: r.r * s, errPx: r.errPx * s, spreadPx: r.spreadPx * s,
      });
    } else {
      Object.assign(m, {
        wob: r.wob, bow: r.bow, spread: r.spread, x1: r.x1 * s, y1: r.y1 * s, x2: r.x2 * s, y2: r.y2 * s,
        len: r.len * s, wobPx: r.wobPx * s, bowPx: r.bowPx * s, spreadPx: r.spreadPx * s,
      });
    }
    for (const key of Object.keys(m)) m[key] = num(m[key]);
    return { kind: r.kind, m, dots: (r.dots || []).map(([x, y, d]) => [x * s, y * s, d]) };
  }

  const boxOf = (it) => ({ x: it.m.bx, y: it.m.by, w: it.m.bw, h: it.m.bh });
  function overlap(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (w <= 0 || h <= 0) return 0;
    const i = w * h;
    return i / (a.w * a.h + b.w * b.h - i);
  }

  /**
   * 2つの結果が同じ線（同じ楕円・同じ直線）を測ったものか。囲み方が違っても、当てはめた形が近ければ同じとみなす。
   * 囲んだ範囲だけで比べると、斜めに並んだ別の直線どうしも重なってしまうので、ほぼ同じ範囲のときだけ種類を問わず同じとする
   */
  function sameStroke(p, q) {
    if (overlap(boxOf(p), boxOf(q)) > 0.9) return true;
    if (p.kind !== q.kind) return false;
    const a = p.m, b = q.m;
    if (p.kind === 'line') {
      const L = Math.max(a.len, b.len);
      const d = (x1, y1, x2, y2) => Math.hypot(x1 - x2, y1 - y2);
      const tol = 0.06 * L + 4;
      return (d(a.x1, a.y1, b.x1, b.y1) < tol && d(a.x2, a.y2, b.x2, b.y2) < tol)
        || (d(a.x1, a.y1, b.x2, b.y2) < tol && d(a.x2, a.y2, b.x1, b.y1) < tol);
    }
    const r = Math.max(a.r, b.r);
    return Math.hypot(a.cx - b.cx, a.cy - b.cy) < 0.15 * r
      && Math.abs(a.a - b.a) < 0.15 * Math.max(a.a, b.a) + 3
      && Math.abs(a.b - b.b) < 0.2 * Math.max(a.b, b.b) + 3;
  }

  /** 1枚の画像の平均 */
  function stats(items) {
    const e = items.filter((i) => i.kind === 'ellipse').map((i) => i.m);
    const l = items.filter((i) => i.kind === 'line').map((i) => i.m);
    return {
      ellipse: { n: e.length, err: avg(e.map((m) => m.err)), spread: avg(e.map((m) => m.spread)) },
      line: { n: l.length, wob: avg(l.map((m) => m.wob)), bow: avg(l.map((m) => m.bow)), spread: avg(l.map((m) => m.spread)) },
    };
  }

  /** 記録した絵（新しい順） */
  function savedList() {
    return Object.entries(S.ink_checks || {})
      .map(([path, c]) => ({ path, ...c }))
      .filter((c) => c.items && c.items.length)
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.name.localeCompare(b.name, 'ja'));
  }

  function persist() {
    if (!C.path) return;
    if (C.items.length) {
      const old = S.ink_checks[C.path];
      S.ink_checks[C.path] = { date: C.date, name: C.name, ex: (old && old.ex) || '', items: C.items.map((i) => ({ kind: i.kind, m: { ...i.m } })) };
    } else {
      delete S.ink_checks[C.path];
    }
    save();
  }

  // ---------- 画像を開く ----------
  function setInfo(msg, warn = false) {
    const el = $('#ck-info');
    el.textContent = msg || '';
    el.classList.toggle('warn', warn);
  }

  /** src = { path, name, date, file }（file … ブラウザ版で選んだファイル） */
  async function open(src) {
    const seq = ++C.loadSeq;
    C.clearArmed = false;
    setInfo('読み込んでいます…');
    let bmp;
    try {
      const blob = src.file || new Blob([await Backend.readImage(src.img || src.path)]);
      bmp = await createImageBitmap(blob);
    } catch (e) {
      if (seq === C.loadSeq) setInfo(`画像を開けませんでした（${e && e.message ? e.message : e}）`, true);
      return;
    }
    if (seq !== C.loadSeq) { if (bmp.close) bmp.close(); return; }
    const W = bmp.width, H = bmp.height;
    const k = Math.min(1, MAX_SIDE / Math.max(W, H));
    const cv = $('#ck-canvas');
    cv.width = Math.max(1, Math.round(W * k));
    cv.height = Math.max(1, Math.round(H * k));
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    // 透明な背景は白い紙として扱う
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
    if (bmp.close) bmp.close();
    C.img = ctx.getImageData(0, 0, cv.width, cv.height);
    const saved = S.ink_checks[src.path];
    Object.assign(C, {
      path: src.path, name: src.name || Study.fileName(src.path), W, H, k, sel: -1, fit: true, drag: null,
      date: src.date || (saved && saved.date) || todayKey,
    });
    C.items = saved ? saved.items.map((i) => ({ kind: i.kind, m: { ...i.m }, dots: [] })) : [];
    C.counted = null;
    // 数える演習の絵なら、その数え方で数えたものを重ねる
    const by = countKindOf(src.path, C.date, saved);
    if (by) { C.show = by; $('#ck-show').value = by; }
    $('#ck-empty').hidden = true;
    $('#ck-stage').hidden = false;
    applyZoom();
    renderAll();
  }

  /** 作品の一覧（監視フォルダ）。まだ読んでいなければ読む */
  async function galleryItems() {
    if (!G.items.length && Backend.isTauri && S.settings.watch_dir) await loadGallery();
    return G.items;
  }

  // PSD の作品は、見本の画像（item.path）を読んで、記録はもとの PSD（item.source）に付ける
  const artSource = (item) => ({ path: item.source || item.path, img: item.path, name: Study.fileName(item.source || item.path), date: item.date });
  const artKey = (item) => item.source || item.path;

  /** 今日の課題の絵（項目ごとのキャンバスの「課題」）。無ければ、いちばん新しい作品 */
  async function openTodayDrill() {
    const seq = ++C.loadSeq;
    const items = await galleryItems();
    if (seq !== C.loadSeq) return;
    // 紙で撮った課題もある日は、SAI2 で描いたほうを先に
    const drills = items.filter((i) => i.date === todayKey && Study.kindFromName(i.rel) === 'drill');
    const drill = drills.find((i) => !Study.paperOf(i.rel)) || drills[0];
    if (drill) { await open(artSource(drill)); return; }
    await openLatest();
  }

  async function openLatest() {
    // 作品の一覧を読んでいる間に別の画像を開いたら、そちらを優先する
    const seq = ++C.loadSeq;
    const items = await galleryItems();
    if (seq !== C.loadSeq) return;
    if (!items.length) {
      toast(S.settings.watch_dir ? '作品のフォルダに画像がありません' : '作品の画面でフォルダを選ぶか、「画像を開く」で選んでください');
      return;
    }
    // 何日もかけて描く作品（ガイドの線が入っている）より、ふだんの絵を先に
    await open(artSource(items.find((i) => Study.kindFromName(i.rel) !== 'piece') || items[0]));
  }

  async function openFile() {
    if (!Backend.isTauri) { $('#ck-file').click(); return; }
    const seq = ++C.loadSeq;
    const path = await Backend.pickFile('チェックする画像', '画像', ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']);
    if (!path || seq !== C.loadSeq) return;
    const art = G.items.find((i) => i.path === path);
    await open(art ? artSource(art) : { path, name: Study.fileName(path), date: '' });
  }

  // ---------- 表示の大きさ ----------
  function fitScale() {
    const v = $('#ck-view');
    return Math.max(0.01, Math.min((v.clientWidth - 8) / C.W, (v.clientHeight - 8) / C.H));
  }
  function applyZoom() {
    if (!C.W) return;
    if (C.fit) C.z = fitScale();
    const w = Math.round(C.W * C.z), h = Math.round(C.H * C.z);
    const stage = $('#ck-stage');
    stage.style.width = `${w}px`;
    stage.style.height = `${h}px`;
    const cv = $('#ck-canvas');
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
    const svg = $('#ck-svg');
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    svg.setAttribute('viewBox', `0 0 ${C.W} ${C.H}`);
    renderOverlay();
  }
  /** 倍率を f 倍にする（cx, cy … 画面の座標。そこが動かないように） */
  function zoomBy(f, cx, cy) {
    if (!C.W) return;
    const v = $('#ck-view');
    const vr = v.getBoundingClientRect();
    if (cx == null) { cx = vr.left + v.clientWidth / 2; cy = vr.top + v.clientHeight / 2; }
    const sr = $('#ck-stage').getBoundingClientRect();
    const ox = (cx - sr.left) / C.z, oy = (cy - sr.top) / C.z;
    const fs = fitScale();
    C.z = Math.min(Math.max(C.z * f, Math.min(fs, 1) * 0.5), 8);
    C.fit = false;
    applyZoom();
    const sr2 = $('#ck-stage').getBoundingClientRect();
    v.scrollLeft += sr2.left + ox * C.z - cx;
    v.scrollTop += sr2.top + oy * C.z - cy;
  }

  // ---------- 測る ----------
  function measure(box) {
    const kind = $('#ck-kind').value;
    const k = C.k;
    const abox = { x: box.x * k, y: box.y * k, w: box.w * k, h: box.h * k };
    let r;
    try {
      r = Ink.measureBox(C.img, abox, kind);
    } catch (e) {
      toast(`測れませんでした（${e}）`);
      return;
    }
    if (!r) {
      toast(kind === 'auto'
        ? '囲んだ中に、測れる楕円・直線が見つかりませんでした'
        : `囲んだ中に、測れる${KIND_LABEL[kind]}が見つかりませんでした`);
      return;
    }
    const it = pack(r, abox, false);
    if (!it) { toast('うまく測れませんでした。囲み方を変えてみてください'); return; }
    // 同じ線を囲み直したら置き換える
    const same = C.items.findIndex((x) => sameStroke(x, it));
    if (same >= 0) {
      C.items[same] = it;
      C.sel = same;
    } else {
      C.items.push(it);
      C.sel = C.items.length - 1;
    }
    C.clearArmed = false;
    persist();
    renderAll();
  }

  // ---------- 数えたものを重ねる ----------
  const SHOW_LABEL = { lines: '引いた線', sets: '重ね線の組', planes: '平面', boxes: '箱', blobs: '離れた形' };
  const SHOW_UNIT = { lines: '本', sets: '組', planes: '枚', boxes: 'こ', blobs: 'こ' };

  /** この絵を数えるときの数え方：記録に付いた演習か、その日の課題・ウォームアップで数えた演習のもの（無ければ ''） */
  function countKindOf(path, date, saved) {
    // 四角形（frames）は、平面の表示に対角線のそろっていないものも出るので、そちらで見る
    const byOf = (id) => ((EX[id] && EX[id].goal && EX[id].goal.by) || '').replace('frames', 'planes');
    if (saved && saved.ex) return byOf(saved.ex);
    const kind = Study.kindFromName(path);
    if (kind === 'warmup') {
      const bys = ((S.days[date] && S.days[date].warmup_picks) || []).map(byOf).filter(Boolean);
      return bys.includes('sets') ? 'sets' : bys[0] || '';
    }
    if (kind !== 'drill') return '';
    const dc = (S.days[date] && S.days[date].drill_counts) || {};
    const ids = Object.keys(dc).filter(byOf);
    return ids.length ? byOf(ids[ids.length - 1]) : '';
  }

  /** 開いている絵を数える（まだなら） */
  async function ensureCounted() {
    if (!C.img || C.counted || C.counting) return;
    C.counting = true;
    const seq = C.loadSeq;
    renderCount();
    await new Promise((r) => setTimeout(r, 30)); // 表示を先に出す
    try {
      const res = Strokes.countAll(C.img, Ink);
      if (seq === C.loadSeq) C.counted = res;
    } catch (e) {
      toast(`数えられませんでした（${e}）`);
    }
    C.counting = false;
    renderOverlay();
    renderCount();
  }

  /** 数えたものの SVG（元の画像の画素の座標） */
  function countSvg() {
    const r = C.counted;
    if (!C.show || !r) return '';
    const k = C.k || 1, z = C.z || 1;
    const fs = 13 / z, halo = 3 / z;
    const P = (v) => num(v / k, 1);
    const col = (i) => `hsl(${(i * 137.5) % 360} 75% 42%)`;
    const label = (x, y, t, i) => `<text class="ck-cnt-num" x="${P(x)}" y="${P(y)}" font-size="${fs}" stroke-width="${halo}" style="fill:${col(i)}">${t}</text>`;
    const segLine = (s, i) => `<line class="ck-cnt-line" x1="${P(s.x0)}" y1="${P(s.y0)}" x2="${P(s.x1)}" y2="${P(s.y1)}" style="stroke:${col(i)}"/>`;
    // 番号は線の真ん中から少しずらす（対角線どうしの番号が、交わるところで重ならないように）
    const mid = (s, i) => { const t = 0.32 + (i % 3) * 0.18; return [s.x0 + (s.x1 - s.x0) * t, s.y0 + (s.y1 - s.y0) * t]; };
    let html = '';
    if (C.show === 'lines' || C.show === 'sets') {
      const segs = C.show === 'lines' ? r.segs : r.setSegs;
      html = segs.map((s, i) => segLine(s, i) + label(...mid(s, i), i + 1, i)).join('');
    } else if (C.show === 'planes') {
      const pts = (q) => q.map((p) => `${P(p.x)},${P(p.y)}`).join(' ');
      html = r.quads.map((q, i) => {
        const cx = q.reduce((t, p) => t + p.x, 0) / 4, cy = q.reduce((t, p) => t + p.y, 0) / 4;
        return `<polygon class="ck-cnt-area" points="${pts(q)}" style="stroke:${col(i)};fill:${col(i)}"/>` + label(cx, cy, i + 1, i);
      }).join('') + r.openQuads.map((q) => `<polygon class="ck-cnt-open" points="${pts(q)}"/>`).join('');
    } else if (C.show === 'boxes') {
      let no = 0;
      html = r.boxGroups.map((g, i) => {
        const xs = g.flatMap((s) => [s.x0, s.x1]), ys = g.flatMap((s) => [s.y0, s.y1]);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
        const n = Math.max(1, Math.round(g.length / 11));
        const t = n > 1 ? `${no + 1}〜${no + n}` : `${no + 1}`;
        no += n;
        return g.map((s) => segLine(s, i)).join('') + label(cx, cy, t, i);
      }).join('');
    } else if (C.show === 'blobs') {
      html = r.blobBoxes.map((b, i) => `<rect class="ck-cnt-box" x="${P(b.x)}" y="${P(b.y)}" width="${P(b.w)}" height="${P(b.h)}" style="stroke:${col(i)}"/>` + label(b.x, b.y - 4 * k / z, i + 1, i)).join('');
    }
    return `<g class="ck-cnt">${html}</g>`;
  }

  /** 横の欄：この絵で数えたもの */
  function renderCount() {
    const el = $('#ck-count');
    if (!el) return;
    if (!C.path || !C.show) { el.innerHTML = ''; return; }
    if (C.counting || !C.counted) { el.innerHTML = '<p class="muted">数えています…</p>'; return; }
    const r = C.counted;
    const parts = ['lines', 'sets', 'planes', 'boxes', 'blobs'].map((key) =>
      `<span class="${key === C.show ? 'on' : ''}">${SHOW_LABEL[key]} <b>${r[key]}</b>${SHOW_UNIT[key]}</span>`).join('');
    let note = '';
    const open = r.openQuads.length ? `点線の四角形 ${r.openQuads.length}枚は、対角線が2本そろっていないので、平面の数に入れていません（「平面内の楕円」では、枠として数えます）。` : '';
    if (C.show === 'planes' && r.planes <= r.quads.length) {
      note = open;
    } else if (C.show === 'planes') {
      note = `四角形として見つけたのは ${r.quads.length}枚です。重なって角が見分けにくいので、数は「両端が角になっている線 ${r.cornerLines}本 ÷ 6」で見積もりました。${open}`;
    } else if (C.show === 'boxes') {
      const inGroups = r.boxGroups.reduce((t, g) => t + Math.max(1, Math.round(g.length / 11)), 0);
      note = inGroups < r.boxes ? `線が角でつながった箱は ${inGroups}こ。離れた形が ${r.blobs}こあるので、そちらを数にしました。` : '色ごとに、角でつながった線のまとまりです。角どうしが触れた箱は、まとめて「1〜3」のように番号を付けます。';
    } else if (C.show === 'sets') {
      note = '何度もなぞった線の束を、1組として1本で表します。1回だけ引いた線は、重ね線に数えません。';
    }
    el.innerHTML = `<div class="ck-count-head">この絵で数えたもの</div><div class="ck-count-vals">${parts}</div>${note ? `<p class="muted">${note}</p>` : ''}
      <p class="muted">課題の進み具合は、この数から同じ日の前の演習の分を引いて数えます。ウォームアップの絵は、演習ごとに分けて数えます（平面や箱の線は、引いた線に入れません）。違っていたら、レッスンの画面の ± で直せます。</p>`;
  }

  async function autoFind() {
    if (!C.img || C.busy) return;
    C.busy = true;
    setInfo('ほかの線と離れている楕円・直線を探しています…');
    await new Promise((r) => setTimeout(r, 30)); // 表示を先に出す
    let res;
    try {
      res = Ink.autoMeasure(C.img, { kind: $('#ck-kind').value });
    } catch (e) {
      C.busy = false;
      setInfo(`探せませんでした（${e}）`, true);
      return;
    }
    C.busy = false;
    // 前に自動で探した結果のうち、今回探した種類のものは入れ替える。手で囲んだものと同じ線は足さない
    const kind = $('#ck-kind').value;
    const replaced = (i) => i.m.auto && (kind === 'auto' || i.kind === kind);
    const keep = C.items.filter((i) => !replaced(i));
    const found = res.items.map((r) => pack(r, r.box, true))
      .filter((it) => it && !keep.some((m) => sameStroke(m, it)));
    C.items = [...keep, ...found];
    C.sel = -1;
    C.clearArmed = false;
    persist();
    renderAll();
    toast(`${found.length}個を測りました。${res.skipped ? `ほかの線とつながっているなどで、測れなかったかたまりが${res.skipped}個あります（表の楕円は1つずつ囲んでください）` : ''}`);
  }

  /**
   * 課題の絵を保存したあと：ほかの線と離れている楕円・直線を自動で測って記録する（手で囲んだ結果は残す）。
   * src = { path（記録のキー）, name, date, ex }、img … 計算に使う画素、k … 元の画像からの縮め具合。
   * → { found, skipped, now: stats, prev: { line, ellipse }（それぞれ、その形を測った前の絵の stats の値か null） }
   */
  function autoRecord(src, img, k) {
    const res = Ink.autoMeasure(img);
    const old = S.ink_checks[src.path];
    const keep = old ? old.items.filter((i) => !(i.m && i.m.auto)) : [];
    const found = res.items.map((r) => pack(r, r.box, true, k))
      .filter((it) => it && !keep.some((m) => sameStroke(m, it)));
    const items = [...keep, ...found.map((i) => ({ kind: i.kind, m: i.m }))];
    const before = savedList().filter((c) => c.path !== src.path && (c.date || '') <= src.date).map((c) => stats(c.items));
    const prevOf = (kind) => before.find((st) => st[kind].n) || null;
    const prev = { line: (prevOf('line') || {}).line || null, ellipse: (prevOf('ellipse') || {}).ellipse || null };
    if (items.length) S.ink_checks[src.path] = { date: src.date, name: src.name, ex: src.ex || '', items };
    else delete S.ink_checks[src.path];
    save();
    // チェックの画面でこの絵を開いていたら、測り直した結果にする
    if (C.path === src.path) {
      C.items = items.map((i) => ({ kind: i.kind, m: { ...i.m }, dots: [] }));
      C.sel = -1;
    }
    if ($('#page-check').classList.contains('active')) renderAll(); else renderTrend();
    return { found: found.length, skipped: res.skipped, now: stats(items), prev };
  }

  /** autoRecord の結果を、短い文にする */
  function autoText(r) {
    if (!r.found) return '離れている楕円・直線が見つからなかったので、うまさは測れませんでした（表や平面の中の楕円は「チェック」の画面で1つずつ囲むと測れます）。';
    const cmp = (v, p) => (p && Number.isFinite(p) ? `（前の絵 ${pct(p)}）` : '');
    const parts = [];
    const n = r.now, p = r.prev;
    if (n.line.n) parts.push(`直線${n.line.n}本 ぶれ ${pct(n.line.wob)}${cmp(n.line.wob, p.line && p.line.wob)}`);
    if (n.ellipse.n) parts.push(`楕円${n.ellipse.n}個 形のずれ ${pct(n.ellipse.err)}${cmp(n.ellipse.err, p.ellipse && p.ellipse.err)}`);
    return `線のうまさを自動で測りました：${parts.join('、')}。小さいほどよい値です。`;
  }

  function removeItem(i) {
    if (i < 0 || i >= C.items.length) return;
    C.items.splice(i, 1);
    C.sel = -1;
    persist();
    renderAll();
  }

  // ---------- 描く ----------
  function renderOverlay() {
    const svg = $('#ck-svg');
    if (!C.W) { svg.innerHTML = ''; return; }
    const z = C.z || 1;
    const rr = 3.5 / z, fs = 14 / z, halo = 3 / z;
    let html = countSvg() + C.items.map((it, i) => {
      const m = it.m;
      let g = it.kind === 'ellipse'
        ? `<ellipse class="ck-fit" cx="${m.cx}" cy="${m.cy}" rx="${m.a}" ry="${m.b}" transform="rotate(${m.th} ${m.cx} ${m.cy})"/>`
        : `<line class="ck-fit" x1="${m.x1}" y1="${m.y1}" x2="${m.x2}" y2="${m.y2}"/>`;
      for (const [x, y, d] of it.dots) {
        if (Math.abs(d) >= DOT_LIMIT[it.kind]) g += `<circle class="ck-bad" cx="${x}" cy="${y}" r="${rr}"/>`;
      }
      const lx = m.bx, ly = Math.max(fs, m.by - 2 / z);
      g += `<text class="ck-num" x="${lx}" y="${ly}" font-size="${fs}" stroke-width="${halo}">${i + 1}</text>`;
      return `<g class="ck-item${i === C.sel ? ' sel' : ''}">${g}</g>`;
    }).join('');
    if (C.drag) {
      const d = C.drag;
      html += `<rect class="ck-drag" x="${Math.min(d.x0, d.x1)}" y="${Math.min(d.y0, d.y1)}" width="${Math.abs(d.x1 - d.x0)}" height="${Math.abs(d.y1 - d.y0)}"/>`;
    }
    svg.innerHTML = html;
  }

  function itemLine(it) {
    const m = it.m;
    if (it.kind === 'ellipse') {
      const cover = m.cover < 0.9 ? `<span class="ck-warn">一周の${Math.round(m.cover * 100)}%だけ</span>` : '';
      return `<span>形のずれ <b>${pct(m.err)}</b></span><span>重ねの幅 ${pct(m.spread)}</span>${cover}`;
    }
    return `<span>ぶれ <b>${pct(m.wob)}</b></span><span>曲がり ${pct(m.bow)}</span><span>重ねの幅 ${pct(m.spread)}</span>`;
  }

  function renderList() {
    const el = $('#ck-list');
    if (!C.path) { el.innerHTML = ''; return; }
    if (!C.items.length) {
      el.innerHTML = '<p class="muted">楕円や直線を1つずつドラッグで囲むと、ここに結果が出ます。</p>';
      return;
    }
    el.innerHTML = C.items.map((it, i) => `
      <div class="ck-row${i === C.sel ? ' sel' : ''}" data-action="ck-sel" data-i="${i}">
        <span class="ck-row-num">${i + 1}</span>
        <span class="ck-row-kind">${KIND_LABEL[it.kind]}${it.m.auto ? '<small>自動</small>' : ''}</span>
        <span class="ck-row-vals">${itemLine(it)}</span>
        <button class="small ghost ck-del" data-action="ck-del" data-i="${i}" title="この結果を消す">×</button>
      </div>`).join('');
  }

  /** この絵の平均と、前にチェックした絵との比べ */
  function renderSummary() {
    const el = $('#ck-summary');
    if (!C.path || !C.items.length) { el.innerHTML = ''; return; }
    const cur = stats(C.items);
    const prev = savedList().filter((c) => c.path !== C.path && (c.date || '') <= C.date);
    const prevOf = (kind) => {
      const p = prev.find((c) => c.items.some((i) => i.kind === kind));
      return p ? { date: p.date, s: stats(p.items)[kind] } : null;
    };
    const cmp = (v, p) => {
      if (!p || !Number.isFinite(p)) return '';
      const d = v - p;
      if (Math.abs(d) < 0.05) return '<span class="ck-same">前回と同じくらい</span>';
      return d < 0 ? `<span class="ck-better">前回 ${pct(p)} から小さく</span>` : `<span class="ck-worse">前回 ${pct(p)}</span>`;
    };
    let html = '<div class="ck-sum-head">この絵の平均</div>';
    if (cur.ellipse.n) {
      const p = prevOf('ellipse');
      html += `<div class="ck-sum"><b>楕円</b> ${cur.ellipse.n}個
        <div>形のずれ <b>${pct(cur.ellipse.err)}</b> ${cmp(cur.ellipse.err, p && p.s.err)}</div>
        <div>重ねの幅 ${pct(cur.ellipse.spread)} ${cmp(cur.ellipse.spread, p && p.s.spread)}</div></div>`;
    }
    if (cur.line.n) {
      const p = prevOf('line');
      html += `<div class="ck-sum"><b>直線</b> ${cur.line.n}本
        <div>ぶれ <b>${pct(cur.line.wob)}</b> ${cmp(cur.line.wob, p && p.s.wob)}</div>
        <div>曲がり ${pct(cur.line.bow)} ${cmp(cur.line.bow, p && p.s.bow)}</div>
        <div>重ねの幅 ${pct(cur.line.spread)} ${cmp(cur.line.spread, p && p.s.spread)}</div></div>`;
    }
    const p = prev[0];
    if (p) html += `<p class="note">前回＝その種類を測った、この絵より前の絵（いちばん近いのは ${esc(jpDate(p.date).replace(/^\d+年/, ''))}「${esc(p.name)}」）</p>`;
    el.innerHTML = html;
  }

  function renderRecent() {
    const el = $('#ck-recent');
    if (!Backend.isTauri || !G.items.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<span class="muted">最近の作品：</span>${G.items.slice(0, 10).map((it) => `
      <button class="ck-thumb${artKey(it) === C.path ? ' on' : ''}" data-action="ck-recent" data-rel="${esc(it.rel)}" title="${esc(`${it.rel}（${jpDate(it.date)}）`)}">
        <img src="${esc(artSrc(it))}" alt="" loading="lazy">
      </button>`).join('')}`;
  }

  function renderHistoryList() {
    const el = $('#ck-history');
    const list = savedList();
    if (!list.length) {
      el.innerHTML = '<p class="muted">まだありません。</p>';
      return;
    }
    el.innerHTML = list.slice(0, 20).map((c) => {
      const s = stats(c.items);
      const parts = [];
      if (s.ellipse.n) parts.push(`楕円${s.ellipse.n}個 形のずれ ${pct(s.ellipse.err)}`);
      if (s.line.n) parts.push(`直線${s.line.n}本 ぶれ ${pct(s.line.wob)}`);
      return `<div class="srow${c.path === C.path ? ' due' : ''}">
        <span class="srow-main"><b>${esc(c.name)}</b><span class="muted">${esc(jpDate(c.date).replace(/^\d+年/, ''))}　${esc(parts.join('・'))}</span></span>
        <button class="small" data-action="ck-open-saved" data-path="${esc(c.path)}">開く</button>
      </div>`;
    }).join('') + (list.length > 20 ? `<p class="muted small-note">ほか${list.length - 20}枚</p>` : '');
  }

  // ---------- 変化のグラフ ----------
  const METRICS = [
    { key: 'wob', kind: 'line', f: 'wob', label: '直線のぶれ', unit: '本' },
    { key: 'bow', kind: 'line', f: 'bow', label: '直線の曲がり', unit: '本' },
    { key: 'err', kind: 'ellipse', f: 'err', label: '楕円の形のずれ', unit: '個' },
    { key: 'es', kind: 'ellipse', f: 'spread', label: '楕円の重ねの幅', unit: '個' },
  ];
  /** 絵ごとの値（その絵で測ったものの中央値）。古い順。key は METRICS の key */
  function series(key, list = savedList()) {
    const mt = METRICS.find((m) => m.key === key);
    return list.slice().reverse().map((c) => {
      const v = c.items.filter((i) => i.kind === mt.kind).map((i) => i.m[mt.f]).filter(Number.isFinite);
      return v.length ? { date: c.date || '', name: c.name, v: med(v), n: v.length } : null;
    }).filter(Boolean);
  }
  const NICE = [0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 100];
  const niceMax = (v) => NICE.find((n) => n >= v * 1.1) || Math.ceil(v * 1.1);
  const mdOf = (k) => (/^\d{4}-\d{2}-\d{2}$/.test(k) ? `${Number(k.slice(5, 7))}/${Number(k.slice(8))}` : '');
  const CHART_MAX = 30;

  /** 1つの値の、絵ごとの変化のグラフ（直近 30 枚）。点＝1枚の絵、線＝直近5枚の中央値の流れ。データが無ければ '' */
  function chartHtml(key, list) {
    const mt = METRICS.find((m) => m.key === key);
    const all = series(key, list);
    if (!all.length) return '';
    const pts = all.slice(-CHART_MAX);
    const W = 320, H = 132, L = 42, R = 12, T = 10, B = 22;
    const top = niceMax(Math.max(...pts.map((p) => p.v)));
    const n = pts.length;
    const x = (i) => (n === 1 ? (L + W - R) / 2 : L + ((W - L - R) * i) / (n - 1));
    const y = (v) => T + (H - T - B) * (1 - Math.min(v, top) / top);
    let g = '';
    for (const v of [0, top / 2, top]) {
      g += `<line class="wk-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
      g += `<text class="mc-axis" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v === 0 ? '0' : pct(v)}</text>`;
    }
    if (n >= 3) {
      const tr = pts.map((_, i) => med(pts.slice(Math.max(0, i - 4), i + 1).map((p) => p.v)));
      g += `<path class="ckc-trend" d="${tr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>`;
    }
    pts.forEach((p, i) => {
      const tip = `${jpDate(p.date)}　${p.name}\n${mt.label} ${pct(p.v)}（${p.n}${mt.unit}の中央値）`;
      g += `<g class="ckc-pt"><title>${esc(tip)}</title><circle class="mc-hit" cx="${x(i)}" cy="${y(p.v)}" r="10"/><circle class="ckc-dot" cx="${x(i)}" cy="${y(p.v)}" r="4"/></g>`;
    });
    g += `<text class="mc-axis" x="${x(0)}" y="${H - 5}" text-anchor="${n === 1 ? 'middle' : 'start'}">${mdOf(pts[0].date)}</text>`;
    if (n > 1) g += `<text class="mc-axis" x="${x(n - 1)}" y="${H - 5}" text-anchor="end">${mdOf(pts[n - 1].date)}</text>`;
    let head = `<span class="muted">${all.length}枚</span>`;
    if (all.length >= 4) {
      const k = Math.min(3, Math.floor(all.length / 2));
      const a = med(all.slice(0, k).map((p) => p.v)), b = med(all.slice(-k).map((p) => p.v));
      const ch = a > 0 ? (b - a) / a : 0;
      const word = ch <= -0.05 ? `<span class="ckc-good">${Math.round(-ch * 100)}% 小さく（よく）なっています</span>`
        : ch >= 0.05 ? `<span class="muted">${Math.round(ch * 100)}% 大きくなっています</span>` : '<span class="muted">ほぼ同じ</span>';
      head = `<span class="muted">はじめの${k}枚 ${pct(a)} → 最近の${k}枚 ${pct(b)}</span>${word}`;
    }
    return `<div class="ckc"><div class="ckc-head"><b>${mt.label}</b>${head}</div>
      <svg class="ckc-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${mt.label}の絵ごとの変化">${g}</svg></div>`;
  }

  /** 絵ごとのグラフ ＋ 月ごとの中央値の表（小さいほどよい）。チェックの画面と記録の画面の [data-ck-trend] に出す */
  function trendHtml() {
    const months = new Map();
    for (const c of Object.values(S.ink_checks || {})) {
      const key = String(c.date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(key)) continue;
      const mo = months.get(key) || { err: [], es: [], wob: [], bow: [] };
      for (const it of c.items || []) {
        if (it.kind === 'ellipse') { mo.err.push(it.m.err); mo.es.push(it.m.spread); }
        if (it.kind === 'line') { mo.wob.push(it.m.wob); mo.bow.push(it.m.bow); }
      }
      months.set(key, mo);
    }
    const rows = [...months].filter(([, m]) => m.err.length || m.wob.length).sort((a, b) => a[0].localeCompare(b[0])).slice(-6);
    if (!rows.length) {
      return '<p class="muted">まだ測った絵がありません。線・楕円の課題（レッスン1）は、課題の時間が終わって絵が保存されると自動で測ります。「チェック」の画面で手で囲んで測ることもできます。</p>';
    }
    const cols = [
      { key: 'err', label: '楕円の形のずれ', unit: '個' },
      { key: 'es', label: '楕円の重ねの幅', unit: '個' },
      { key: 'wob', label: '直線のぶれ', unit: '本' },
      { key: 'bow', label: '直線の曲がり', unit: '本' },
    ];
    const vals = rows.map(([, m]) => cols.map((c) => med(m[c.key])));
    const max = cols.map((_, j) => Math.max(...vals.map((v) => (Number.isFinite(v[j]) ? v[j] : 0))) || 1);
    const head = `<tr><th>月</th>${cols.map((c) => `<th>${c.label}</th>`).join('')}</tr>`;
    const body = rows.map(([key, m], i) => `<tr><th>${Number(key.slice(0, 4))}年${Number(key.slice(5))}月</th>${cols.map((c, j) => {
      const v = vals[i][j];
      if (!Number.isFinite(v)) return '<td class="muted">—</td>';
      return `<td><span class="ck-tbar"><span style="width:${(v / max[j]) * 100}%"></span></span><b>${pct(v)}</b> <small class="muted">${m[c.key].length}${c.unit}</small></td>`;
    }).join('')}</tr>`).join('');
    const list = savedList();
    const charts = METRICS.map((m) => chartHtml(m.key, list)).filter(Boolean).join('');
    return `<div class="ckc-grid">${charts}</div>
      <p class="note">点は1枚の絵（その絵で測ったものの中央値）、青い線は直近5枚の中央値の流れ。どれも小さいほどよい値です。点にマウスを置くと、日付と値が出ます。ペンの太さや描く大きさで変わるので、同じ条件で描いたもの同士で比べてください。</p>
      <details class="ckc-month"><summary>月ごとの表</summary>
        <table class="ck-trend-table">${head}${body}</table>
        <p class="note">その月に測ったものの中央値。</p>
      </details>`;
  }

  function renderTrend() {
    const html = trendHtml();
    for (const el of $$('[data-ck-trend]')) el.innerHTML = html;
  }

  function renderAll() {
    renderOverlay();
    renderCount();
    if (C.show && C.img && !C.counted) ensureCounted();
    renderList();
    renderSummary();
    renderRecent();
    renderHistoryList();
    renderTrend();
    if (C.path) {
      setInfo(`${C.name}（${jpDate(C.date).replace(/^\d+年/, '')}${C.k < 1 ? `、${Math.round(C.W * C.k)}×${Math.round(C.H * C.k)} に縮めて測定` : ''}）`);
    }
    const clear = $('[data-action="ck-clear"]');
    clear.textContent = C.clearArmed ? 'もう一度押すと消えます' : 'この絵の結果を消す';
    clear.disabled = !C.items.length;
    $('[data-action="ck-auto"]').disabled = !C.img;
  }

  /** 「チェック」の画面を開いたとき */
  function onShow() {
    if (Backend.isTauri && S.settings.watch_dir && !G.items.length) loadGallery().then(renderRecent, () => {});
    renderAll();
    requestAnimationFrame(applyZoom);
  }

  // ---------- 操作 ----------
  function bind() {
    const stage = $('#ck-stage');
    const toImg = (ev) => {
      const r = stage.getBoundingClientRect();
      return {
        x: Math.min(C.W, Math.max(0, (ev.clientX - r.left) / C.z)),
        y: Math.min(C.H, Math.max(0, (ev.clientY - r.top) / C.z)),
      };
    };
    stage.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || !C.img || C.busy) return;
      ev.preventDefault();
      try { stage.setPointerCapture(ev.pointerId); } catch (_) { /* 取れなくても枠は描ける */ }
      const p = toImg(ev);
      C.drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      renderOverlay();
    });
    stage.addEventListener('pointermove', (ev) => {
      if (!C.drag) return;
      const p = toImg(ev);
      C.drag.x1 = p.x;
      C.drag.y1 = p.y;
      renderOverlay();
    });
    stage.addEventListener('pointerup', (ev) => {
      const d = C.drag;
      if (!d) return;
      C.drag = null;
      const box = { x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) };
      if (box.w * C.z < 8 && box.h * C.z < 8) {
        // クリック：その場所の結果を選ぶ（いちばん小さい枠）
        const p = toImg(ev);
        let best = -1, area = Infinity;
        C.items.forEach((it, i) => {
          const b = boxOf(it);
          if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && b.w * b.h < area) { best = i; area = b.w * b.h; }
        });
        C.sel = best;
        renderOverlay();
        renderList();
        return;
      }
      measure(box);
    });
    stage.addEventListener('pointercancel', () => { C.drag = null; renderOverlay(); });

    $('#ck-view').addEventListener('wheel', (ev) => {
      if (!ev.ctrlKey || !C.W) return;
      ev.preventDefault();
      zoomBy(ev.deltaY < 0 ? 1.2 : 1 / 1.2, ev.clientX, ev.clientY);
    }, { passive: false });

    window.addEventListener('resize', () => { if (C.fit && $('#page-check').classList.contains('active')) applyZoom(); });

    $('#ck-show').addEventListener('change', (ev) => {
      C.show = ev.target.value;
      renderAll();
    });
    $('#ck-file').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (f) open({ path: `file:${f.name}`, name: f.name, date: '', file: f });
    });

    document.addEventListener('keydown', (ev) => {
      if (!$('#page-check').classList.contains('active')) return;
      if (ev.target.closest && ev.target.closest('input, textarea, select')) return;
      if ((ev.key === 'Delete' || ev.key === 'Backspace') && C.sel >= 0) {
        ev.preventDefault();
        removeItem(C.sel);
      } else if (ev.key === 'Escape') {
        C.drag = null;
        C.sel = -1;
        renderOverlay();
        renderList();
      }
    });

    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-action^="ck-"]');
      if (!btn) return;
      const i = Number(btn.dataset.i);
      switch (btn.dataset.action) {
        case 'ck-open-file': openFile().catch((e) => toast(String(e))); break;
        case 'ck-open-latest': openLatest().catch((e) => toast(String(e))); break;
        case 'ck-open-today':
          showTab('check');
          openTodayDrill().catch((e) => toast(String(e)));
          break;
        case 'ck-open-art': {
          const item = G.modalItem;
          if (!item) break;
          closeModal();
          showTab('check');
          open(artSource(item));
          break;
        }
        case 'ck-recent': {
          const item = G.items.find((x) => x.rel === btn.dataset.rel);
          if (item) open(artSource(item));
          break;
        }
        case 'ck-open-saved': {
          const path = btn.dataset.path;
          const c = S.ink_checks[path];
          if (!c) break;
          if (path.startsWith('file:')) { toast('ブラウザで開いた画像は、もう一度「画像を開く」で選んでください'); break; }
          const art = G.items.find((x) => artKey(x) === path);
          open(art ? artSource(art) : { path, name: c.name, date: c.date });
          break;
        }
        case 'ck-auto': autoFind(); break;
        case 'ck-clear':
          if (!C.items.length) break;
          if (!C.clearArmed) { C.clearArmed = true; renderAll(); break; }
          C.items = [];
          C.sel = -1;
          C.clearArmed = false;
          persist();
          renderAll();
          break;
        case 'ck-zoom':
          if (btn.dataset.z === 'fit') { C.fit = true; applyZoom(); } else zoomBy(btn.dataset.z === 'in' ? 1.25 : 0.8);
          break;
        case 'ck-sel':
          if (ev.target.closest('[data-action="ck-del"]')) break;
          C.sel = C.sel === i ? -1 : i;
          renderOverlay();
          renderList();
          break;
        case 'ck-del': ev.stopPropagation(); removeItem(i); break;
      }
    });
  }

  /** 作品フォルダを引っ越した：開いている絵の記録も、新しい場所に付ける */
  function moved(move) {
    if (C.path) C.path = Relocate.target(C.path, move) || C.path;
  }

  return { bind, onShow, moved, renderTrend, LINE_EXERCISES, MAX_SIDE, stats, autoRecord, autoText, series, chartHtml };
})();
