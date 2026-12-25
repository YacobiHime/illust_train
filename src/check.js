'use strict';
// 線の上達の画面。
// ウォームアップと線・楕円の課題の絵を自動で測り、前よりきれいに引けているかを見せる。どの絵を測るか・言葉での説明は skill.js。
// 絵を開くと、描いた線にいちばん合う直線・楕円を重ねて、でき具合を色で出す。ドラッグで囲んで、手で測ることもできる。
// 計算は strokes.js（線を1本ずつ）と inkcheck.js（楕円・囲んだところ）。結果は記録ファイルの ink_checks（画像のパス → 測った値）に入れる。
// 測ったが何も見つからなかった絵・結果を消した絵も、items が空の記録を残す（何度も測り直さないように）。
// main.js の S・save・toast・esc・$・$$・G・showTab などを使う（main.js より先に読み込み、
// main.js の起動のときに Check.bind() で画面の操作をつなぐ）。

const Check = (() => {
  /** 計算に使う画像の長い辺の上限。大きい書き出しは縮めて測る（% の値は変わらない） */
  const MAX_SIDE = 3200;
  const KIND_LABEL = { ellipse: '楕円', line: '直線' };
  /** 赤い点を付けるずれの大きさ（楕円は半径の、直線は長さの %） */
  const DOT_LIMIT = { ellipse: 3, line: 1.5 };
  /** 楕円・直線の課題（今日の画面に「線の上達を見る」を出す） */
  const LINE_EXERCISES = Skill.LINE_EXERCISES;

  // path … 開いている画像（記録のキー）、W/H … 元の画像の大きさ、k … 計算に使う画像の縮め具合（1以下）
  // items … [{ kind, m, dots }]。m の座標は元の画像の画素。dots（ずれの点）はこの画面で測ったものだけ
  // z … 表示の倍率（元の画像の1画素が何px か）、fit … 全体を表示中
  const C = {
    path: null, name: '', date: '', W: 0, H: 0, k: 1, img: null, items: [],
    z: 1, fit: true, sel: -1, drag: null, busy: false, loadSeq: 0, clearArmed: false,
    show: '', counted: null, counting: false, want: null,
  };
  // show … 絵に重ねて見せる、数えたもの（strokes.js の数え方の名前。'' は重ねない）
  // want … 開いている絵で測るもの（skill.js の practice の want。null は全部）
  // counted … 開いている絵を数えた結果（Strokes.countAll。座標は計算に使った画像の画素）

  // ---------- 値 ----------
  const num = (v, d = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : 0);
  const pct = (v) => (v < 1 ? v.toFixed(2) : v.toFixed(1)) + '%';
  const { med } = Skill;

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
      if (r.set) m.set = 1; // 重ね線の束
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

  /** 記録した絵（新しい順）。自由描き・作品の絵の記録（前の版で測ったもの）は入れない */
  function savedList() {
    const other = ['free', 'copy', 'piece'];
    // 種類を自分で付けた絵は、その種類で決める
    const own = new Map(Object.entries(S.artworks || {}).filter(([, a]) => a && a.kind).map(([rel, a]) => [rel.replace(/\\/g, '/'), a.kind]));
    const kindAt = (path) => {
      const q = path.replace(/\\/g, '/');
      for (const [rel, kind] of own) if (q === rel || q.endsWith(`/${rel}`)) return kind;
      return Study.kindFromName(path);
    };
    return Object.entries(S.ink_checks || {})
      .map(([path, c]) => ({ path, ...c }))
      .filter((c) => c.items && c.items.length && !other.includes(kindAt(c.path)))
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.name.localeCompare(b.name, 'ja'));
  }

  /** 線の練習の絵なら、練習した演習と測るもの（Skill.practice）。違えば null */
  function practiceOf(item) {
    const own = (S.artworks[item.rel] || {}).kind;
    const named = Study.kindFromName(item.rel);
    // 紙のスキャンは、その日に PC で練習した演習とは限らないので、演習を決めずに全部測る
    if (Study.paperOf(item.rel)) return Skill.practice(own || named, null, { manual: true });
    const saved = S.ink_checks[artKey(item)];
    return Skill.practice(own || named, S.days[item.date], { ex: (saved && saved.ex) || '', manual: !!own && own !== named });
  }

  // ---------- 絵を丸ごと測る ----------
  /** 絵の中の、測るもの（want）を全部測る → 記録の形の配列。k … 元の画像からの縮め具合 */
  function measureImage(img, want, k) {
    const has = (w) => !want || want.includes(w);
    const ell = has('ellipses') ? Ink.autoMeasure(img).items.filter((r) => r.kind === 'ellipse') : [];
    const st = has('lines') || has('sets') ? Strokes.measureAll(img, Ink) : { lines: [], sets: [] };
    // 楕円の平らなところを、線として測らない
    const inEllipse = (l) => ell.some((e) => l.box.x > e.box.x - 4 && l.box.y > e.box.y - 4 && l.box.x + l.box.w < e.box.x + e.box.w + 4 && l.box.y + l.box.h < e.box.y + e.box.h + 4);
    const found = [...(has('sets') ? st.sets : []), ...(has('lines') ? st.lines.filter((l) => !inEllipse(l)) : []), ...ell];
    return found.map((r) => pack(r, r.box, true, k)).filter(Boolean);
  }

  // 測ったときの更新日時（今日の絵は、描き足したら測り直す）。アプリを閉じるまで覚えておく
  const measuredAt = new Map();
  let measuring = null;
  /**
   * まだ測っていない練習の絵を、まとめて測る（起動のあと・ウォームアップを保存したあと・この画面を開いたとき）。
   * → 新しく測れた枚数
   */
  function measureNew(files = G.items) {
    if (measuring) return measuring;
    measuring = (async () => {
      const from = Habit.addDaysKey(todayKey, -60);
      const dir = S.settings.watch_dir;
      // 測っている間に作品フォルダを変えた・引っ越したら、前の場所の名前で記録しない
      const moving = () => dir !== S.settings.watch_dir || RelocateView.busy();
      let n = 0;
      for (const item of files) {
        if (moving()) break;
        if (Study.paperOf(item.rel)) continue; // SAI2 の線と混ざらないよう、紙は自分で開いたときだけ測る
        const key = artKey(item);
        if (item.date < from || (S.ink_checks[key] && (item.date !== todayKey || measuredAt.get(key) === item.mtime))) continue;
        const pr = practiceOf(item);
        if (!pr) continue;
        try {
          const { img, k } = await loadPixelsScaled(item.path, MAX_SIDE);
          await new Promise((r) => setTimeout(r, 30)); // 1枚ずつ間をあけて、画面を止めない
          if (moving()) break;
          measuredAt.set(key, item.mtime);
          if (autoRecord({ path: key, name: Study.fileName(key), date: item.date, ex: pr.exs[pr.exs.length - 1] || '', want: pr.want }, img, k).found) n++;
        } catch (_) { /* 読めない絵は飛ばす */ }
      }
      return n;
    })().finally(() => { measuring = null; });
    return measuring;
  }

  function persist() {
    if (!C.path) return;
    const old = S.ink_checks[C.path];
    S.ink_checks[C.path] = { date: C.date, name: C.name, ex: (old && old.ex) || '', items: C.items.map((i) => ({ kind: i.kind, m: { ...i.m } })) };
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
    C.want = src.want || null;
    C.counted = null;
    // 前の絵で選んだ「数えたもの」を、次の絵に持ちこまない
    C.show = '';
    $('#ck-show').value = '';
    $('#ck-empty').hidden = true;
    $('#ck-stage').hidden = false;
    applyZoom();
    renderAll();
    if (!saved) autoFind();
  }

  /** 作品の一覧（監視フォルダ）。まだ読んでいなければ読む */
  async function galleryItems() {
    if (!G.items.length && Backend.isTauri && S.settings.watch_dir) await loadGallery();
    return G.items;
  }

  // PSD の作品は、見本の画像（item.path）を読んで、記録はもとの PSD（item.source）に付ける
  const artSource = (item) => ({ path: item.source || item.path, img: item.path, name: Study.fileName(item.source || item.path), date: item.date });
  const artKey = (item) => item.source || item.path;

  /** 練習の絵を開く */
  const openPractice = (item) => open({ ...artSource(item), want: (practiceOf(item) || {}).want });
  /** 作品の一覧のうち、練習の絵（新しい順）。紙は、作品の画面から開いたときだけ測る */
  const practices = () => G.items.filter((i) => !Study.paperOf(i.rel) && practiceOf(i));

  /** いちばん新しい練習の絵（part … 'drill' なら、今日の課題を先に） */
  async function openNewest(part = '') {
    // 作品の一覧を読んでいる間に別の画像を開いたら、そちらを優先する
    const seq = ++C.loadSeq;
    await galleryItems();
    if (seq !== C.loadSeq) return;
    const list = practices();
    const item = (part && list.find((i) => i.date === todayKey && kindOf(i) === part)) || list[0];
    if (item) await openPractice(item);
  }

  async function openFile() {
    if (!Backend.isTauri) { $('#ck-file').click(); return; }
    const seq = ++C.loadSeq;
    const path = await Backend.pickFile('線の練習の画像', '画像', ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']);
    if (!path || seq !== C.loadSeq) return;
    const art = G.items.find((i) => i.path === path);
    if (art && practiceOf(art)) { await openPractice(art); return; }
    const kind = art ? kindOf(art) : Study.kindFromName(path);
    if (['free', 'copy', 'piece'].includes(kind)) {
      toast(`「${kindLabel(kind)}」の絵は測りません（線の練習の絵だけを測る画面です）。練習の絵なら、作品の画面で絵を開いて、種類を「Drawabox課題」に変えてください`);
      return;
    }
    await open(art ? artSource(art) : { path, name: Study.fileName(path), date: '' });
  }

  // ---------- 表示の大きさ ----------
  function fitScale() {
    const v = $('#ck-view');
    return Math.max(0.01, Math.min((v.clientWidth - 8) / C.W, (v.clientHeight - 8) / C.H));
  }
  function applyZoom() {
    $('#ck-view').classList.toggle('empty', !C.img);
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

  /** 開いている絵を測り直す。手で囲んだ結果は残す */
  async function autoFind() {
    if (!C.img || C.busy) return;
    C.busy = true;
    const seq = C.loadSeq;
    setInfo('線を測っています…');
    await new Promise((r) => setTimeout(r, 30)); // 表示を先に出す
    let found;
    try {
      found = measureImage(C.img, C.want, C.k);
    } catch (e) {
      C.busy = false;
      setInfo(`測れませんでした（${e}）`, true);
      return;
    }
    C.busy = false;
    if (seq !== C.loadSeq) return;
    const keep = C.items.filter((i) => !i.m.auto);
    C.items = [...keep, ...found.filter((it) => !keep.some((m) => sameStroke(m, it)))];
    C.sel = -1;
    C.clearArmed = false;
    persist();
    renderAll();
  }

  /**
   * 練習の絵を保存したあと：線・楕円を自動で測って記録する（手で囲んだ結果は残す）。
   * src = { path（記録のキー）, name, date, ex, want }、img … 計算に使う画素、k … 元の画像からの縮め具合。
   * → { found, now: Skill.summary, prev: 前の絵のいつもの値（値の名前 → { v, n } か null） }
   */
  function autoRecord(src, img, k) {
    const old = S.ink_checks[src.path];
    const keep = old ? old.items.filter((i) => !(i.m && i.m.auto)) : [];
    const found = measureImage(img, src.want || (Skill.WANT[src.ex] ? [Skill.WANT[src.ex]] : null), k)
      .filter((it) => !keep.some((m) => sameStroke(m, it)));
    const items = [...keep, ...found.map((i) => ({ kind: i.kind, m: i.m }))];
    S.ink_checks[src.path] = { date: src.date, name: src.name, ex: src.ex || '', items };
    save();
    // この画面でその絵を開いていたら、測り直した結果にする
    if (C.path === src.path) {
      C.items = items.map((i) => ({ kind: i.kind, m: { ...i.m }, dots: [] }));
      C.sel = -1;
    }
    if ($('#page-check').classList.contains('active')) renderAll(); else renderTrend();
    const before = savedList().filter((c) => c.path !== src.path && (c.date || '') < src.date);
    const prev = {};
    for (const mt of Skill.METRICS) prev[mt.key] = Skill.usual(before, mt.key);
    return { found: found.length, now: Skill.summary(items), prev };
  }

  /** 値のまとめを、短い文にする */
  const sumText = (sum, prev = {}) => Skill.METRICS.filter((m) => sum[m.key] && m.key !== 'es').map((m) => {
    const p = prev[m.key];
    return `${m.label}（${m.sub}）${pct(sum[m.key].v)}${p ? `［いつもは ${pct(p.v)}］` : ''}`;
  }).join('、');
  /** autoRecord の結果を、短い文にする */
  function autoText(r) {
    if (!r.found) return '測れる線・楕円が見つからなかったので、うまさは測れませんでした（表や平面の中の楕円は「線の上達」の画面で1つずつ囲むと測れます）。';
    return `線を自動で測りました：${sumText(r.now, r.prev)}。小さいほどよい値です。`;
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
    // 数えたものを見ているときは、測った線は重ねない
    let html = C.show ? countSvg() : C.items.map((it, i) => {
      const m = it.m;
      let g = it.kind === 'ellipse'
        ? `<ellipse class="ck-fit" cx="${m.cx}" cy="${m.cy}" rx="${m.a}" ry="${m.b}" transform="rotate(${m.th} ${m.cx} ${m.cy})"/>`
        : `<line class="ck-fit" x1="${m.x1}" y1="${m.y1}" x2="${m.x2}" y2="${m.y2}"/>`;
      for (const [x, y, d] of it.dots) {
        if (Math.abs(d) >= DOT_LIMIT[it.kind]) g += `<circle class="ck-bad" cx="${x}" cy="${y}" r="${rr}"/>`;
      }
      // 番号は、線の真ん中から少しずらす（平面の対角線どうしで重ならないように）
      const t = [0.24, 0.36, 0.7][i % 3];
      const [lx, ly] = it.kind === 'line' ? [m.x1 + (m.x2 - m.x1) * t, m.y1 + (m.y2 - m.y1) * t] : [m.bx, Math.max(fs, m.by - 2 / z)];
      g += `<text class="ck-num" x="${lx}" y="${ly}" font-size="${fs}" stroke-width="${halo}">${i + 1}</text>`;
      return `<g class="ck-item lv-${Skill.level(it)}${i === C.sel ? ' sel' : ''}">${g}</g>`;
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
    if (m.set) return `<span>束の幅 <b>${pct(m.spread)}</b></span>`;
    return `<span>曲がり <b>${pct(m.bow)}</b></span><span>ぶれ <b>${pct(m.wob)}</b></span>`;
  }

  function renderList() {
    const el = $('#ck-list');
    if (!C.path || C.show) { el.innerHTML = ''; return; }
    if (!C.items.length) {
      el.innerHTML = C.busy ? '' : '<p class="muted">測った線・楕円はありません。下の「手で囲んで測る」で、1つずつ囲んで測れます。</p>';
      return;
    }
    el.innerHTML = C.items.map((it, i) => `
      <div class="ck-row lv-${Skill.level(it)}${i === C.sel ? ' sel' : ''}" data-action="ck-sel" data-i="${i}">
        <span class="ck-row-num">${i + 1}</span>
        <span class="ck-row-kind">${it.m.set ? '重ね線' : KIND_LABEL[it.kind]}${it.m.auto ? '' : '<small>手で</small>'}</span>
        <span class="ck-row-vals">${itemLine(it)}</span>
        <button class="small ghost ck-del" data-action="ck-del" data-i="${i}" title="この結果を消す（測りまちがいのとき）">×</button>
      </div>`).join('');
  }

  /** この絵のでき：色ごとの数と、いちばんよい線・直したい線 */
  function renderSummary() {
    const el = $('#ck-summary');
    if (!C.path || !C.items.length || C.show) { el.innerHTML = ''; return; }
    const n = { good: 0, ok: 0, off: 0 };
    for (const it of C.items) n[Skill.level(it)]++;
    const order = C.items.map((it, i) => [Skill.score(it), i]).filter(([v]) => Number.isFinite(v)).sort((a, b) => a[0] - b[0]);
    const pick = (i, word) => `<button class="link small" data-action="ck-sel" data-i="${i}">${word}：${i + 1}番</button>`;
    el.innerHTML = `<div class="ck-levels"><span class="lv-good">きれい <b>${n.good}</b></span><span class="lv-ok">まずまず <b>${n.ok}</b></span><span class="lv-off">ずれが大きい <b>${n.off}</b></span></div>
      ${order.length >= 3 ? `<div class="ck-picks">${pick(order[0][1], 'いちばんよい')}${pick(order[order.length - 1][1], 'いちばんずれた')}</div>` : ''}`;
  }

  /** 練習の絵の並び（自由描き・模写・作品は出さない） */
  function renderRecent() {
    const el = $('#ck-recent');
    const list = Backend.isTauri ? practices() : [];
    if (!list.length) { el.innerHTML = ''; return; }
    el.innerHTML = list.slice(0, 12).map((it) => `
      <button class="ck-thumb${artKey(it) === C.path ? ' on' : ''}" data-action="ck-recent" data-rel="${esc(it.rel)}" title="${esc(`${it.rel}（${jpDate(it.date)}）`)}">
        <img src="${esc(artSrc(it))}" alt="" loading="lazy"><span>${mdOf(it.date)}<br>${kindOf(it) === 'warmup' ? 'ウォームアップ' : '課題'}</span>
      </button>`).join('');
  }

  /** いちばん上：最近の練習の値を、いつもの値と比べて、次に意識することを1つ */
  function renderLatest() {
    const el = $('#ck-latest');
    const list = savedList();
    if (!list.length) {
      el.innerHTML = `<h2>最近の練習</h2>
        <p>まだ測った絵がありません。ウォームアップか課題で<b>重ね線・ゴースティング線・平面・楕円</b>を描いて、SAI2 で保存すると、ここに自動で結果が出ます。</p>`;
      return;
    }
    const day = list[0].date;
    const now = Skill.summary(list.filter((c) => c.date === day).flatMap((c) => c.items));
    const before = list.filter((c) => c.date < day);
    const names = [...new Set(list.filter((c) => c.date === day).flatMap((c) => {
      const art = G.items.find((x) => artKey(x) === c.path);
      const pr = art && practiceOf(art);
      return pr ? pr.exs : [c.ex];
    }))].filter((id) => EX[id]).map((id) => EX[id].name);
    const LEVEL = { good: 'きれい', ok: 'まずまず', off: 'これから' };
    const tiles = Skill.METRICS.filter((m) => now[m.key]).map((m) => {
      const { v, n } = now[m.key], u = Skill.usual(before, m.key), lv = Skill.levelOf(m, v);
      const cmp = !u ? '<span class="muted">前の絵がまだ無いので、次から比べます</span>'
        : { better: `<span class="ck-better">いつも（${pct(u.v)}）よりよい</span>`, same: `<span class="muted">いつも（${pct(u.v)}）と同じくらい</span>`, worse: `<span class="muted">いつもは ${pct(u.v)}</span>` }[Skill.compare(v, u.v)];
      return `<div class="ck-tile"><div class="ck-tile-head"><b>${m.label}</b><span class="ck-lv lv-${lv}">${LEVEL[lv]}</span></div>
        <div class="ck-tile-v">${pct(v)} <small class="muted">${m.sub}・${n}${m.unit}</small></div>
        <div class="small-text">${Skill.plain(m.key, v)}</div><div class="small-text">${cmp}</div></div>`;
    }).join('');
    const tip = Skill.advice(now);
    el.innerHTML = `<h2>最近の練習：${esc(jpDate(day).replace(/^\d+年/, ''))}${names.length ? `<small class="muted">　${esc(names.join('・'))}</small>` : ''}</h2>
      <div class="ck-tiles">${tiles}</div>
      ${tip ? `<p class="ck-tip"><b>次に意識すること</b>　${tip.text}</p>` : ''}`;
  }

  // ---------- 変化のグラフ ----------
  /** 絵ごとの値（その絵で測ったものの中央値）。古い順。key は Skill.METRICS の key */
  function series(key, list = savedList()) {
    const mt = Skill.metric(key);
    return list.slice().reverse().map((c) => {
      const v = Skill.values(c.items, mt);
      return v.length ? { date: c.date || '', name: c.name, v: med(v), n: v.length } : null;
    }).filter(Boolean);
  }
  const NICE = [0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 100];
  const niceMax = (v) => NICE.find((n) => n >= v * 1.1) || Math.ceil(v * 1.1);
  const mdOf = (k) => (/^\d{4}-\d{2}-\d{2}$/.test(k) ? `${Number(k.slice(5, 7))}/${Number(k.slice(8))}` : '');
  const CHART_MAX = 30;

  /** 1つの値の、絵ごとの変化のグラフ（直近 30 枚）。点＝1枚の絵、線＝直近5枚の中央値の流れ。データが無ければ '' */
  function chartHtml(key, list) {
    const mt = Skill.metric(key);
    const all = series(key, list);
    if (!all.length) return '';
    const pts = all.slice(-CHART_MAX);
    const W = 320, H = 132, L = 50, R = 12, T = 10, B = 22;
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
      const tip = `${jpDate(p.date)}　${p.name}\n${mt.sub} ${pct(p.v)}（${p.n}${mt.unit}の中央値）`;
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
    return `<div class="ckc"><div class="ckc-head"><b>${mt.label}</b><span class="muted">${mt.sub}</span>${head}</div>
      <svg class="ckc-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${mt.label}の絵ごとの変化">${g}</svg></div>`;
  }

  /** 絵ごとのグラフ ＋ 月ごとの中央値の表（小さいほどよい）。線の上達の画面と記録の画面の [data-ck-trend] に出す */
  function trendHtml() {
    const list = savedList();
    if (!list.length) {
      return '<p class="muted">まだ測った絵がありません。ウォームアップや課題で線・楕円を描いて保存すると、自動で測ってグラフにします。</p>';
    }
    const months = new Map();
    for (const c of list) {
      const key = String(c.date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(key)) months.set(key, [...(months.get(key) || []), ...c.items]);
    }
    const rows = [...months].sort((a, b) => a[0].localeCompare(b[0])).slice(-6).map(([key, items]) => [key, Skill.summary(items)]);
    const cols = Skill.METRICS.filter((m) => rows.some(([, r]) => r[m.key]));
    const max = cols.map((m) => Math.max(...rows.map(([, r]) => (r[m.key] ? r[m.key].v : 0))) || 1);
    const head = `<tr><th>月</th>${cols.map((c) => `<th>${c.label}</th>`).join('')}</tr>`;
    const body = rows.map(([key, r]) => `<tr><th>${Number(key.slice(0, 4))}年${Number(key.slice(5))}月</th>${cols.map((c, j) => (!r[c.key] ? '<td class="muted">—</td>'
      : `<td><span class="ck-tbar"><span style="width:${(r[c.key].v / max[j]) * 100}%"></span></span><b>${pct(r[c.key].v)}</b> <small class="muted">${r[c.key].n}${c.unit}</small></td>`)).join('')}</tr>`).join('');
    const charts = Skill.METRICS.map((m) => chartHtml(m.key, list)).filter(Boolean).join('');
    return `<p class="note">グラフが<b>下がっていくほど、うまくなっています</b>。点は1枚の絵、線は直近5枚の流れ。点にマウスを置くと、日付と値が出ます。</p>
      <div class="ckc-grid">${charts}</div>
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
    renderLatest();
    renderTrend();
    if (C.path && !C.busy) {
      setInfo(`${C.name}（${jpDate(C.date).replace(/^\d+年/, '')}${C.k < 1 ? `、${Math.round(C.W * C.k)}×${Math.round(C.H * C.k)} に縮めて測定` : ''}）`);
    }
    const clear = $('[data-action="ck-clear"]');
    clear.textContent = C.clearArmed ? 'もう一度押すと消えます' : 'この絵の結果を消す';
    clear.disabled = !C.items.length;
    $('[data-action="ck-auto"]').disabled = !C.img;
  }

  /** この画面を開いたとき：まだ測っていない練習の絵を測り、いちばん新しい絵を出す */
  async function onShow() {
    renderAll();
    requestAnimationFrame(applyZoom);
    if (!Backend.isTauri || !S.settings.watch_dir || loadFailed) return;
    await galleryItems();
    renderRecent();
    await measureNew();
    renderAll();
    if (!C.path && !C.img && $('#page-check').classList.contains('active')) await openNewest();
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
        case 'ck-open-today':
          showTab('check');
          openNewest('drill').catch((e) => toast(String(e)));
          break;
        case 'ck-open-art': {
          const item = G.modalItem;
          if (!item) break;
          closeModal();
          showTab('check');
          openPractice(item);
          break;
        }
        case 'ck-recent': {
          const item = G.items.find((x) => x.rel === btn.dataset.rel);
          if (item) openPractice(item);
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

  return { bind, onShow, moved, renderTrend, LINE_EXERCISES, MAX_SIDE, practiceOf, measureNew, sumText, autoRecord, autoText, series, chartHtml };
})();
