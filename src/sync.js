'use strict';
// PC 版とスマホ版の記録をつなぐ計算（画面を使わない）。
//   スマホ → PC … スキャンした紙の名前（paper.js の fileName）から、描いた日・種類・時間を読む（takePapers）
//   PC → スマホ … 進み具合を小さなファイル（JSON）にして作品フォルダに書き（phoneNote）、スマホで読む（readNote・takeNote）
// どちらも、足さずに置き換えるので、同じものを何度読んでも変わらない。
//
// 記録（S）に足すもの
//   PC     … days[日].paper = { n … 紙の枚数, min … その日に紙で描いた合計の分, kinds … 描いた種類 }
//   スマホ … S.pc = 最後に読んだ PC の進み具合（phoneNote の形）

const Sync = (() => {
  const H = typeof Habit !== 'undefined' ? Habit : require('./habit.js');
  const P = typeof Progress !== 'undefined' ? Progress : require('./progress.js');
  const St = typeof Study !== 'undefined' ? Study : require('./study.js');

  // ---------- スマホ → PC ----------
  /** 紙の種類 → 今日のチェックの項目 */
  const CHECK = { warmup: 'warmup', drill: 'drill', free: 'free', copy: 'free' };

  /**
   * 作品の一覧から、紙で描いた日をまとめる → { 日: { n, min, kinds } }。
   * 計○分はその日の合計なので、いちばん大きい数字だけを使う。同じ紙を2回保存しても（番号が同じ）1枚と数える
   */
  function paperDays(items, kindOf, today) {
    const days = {};
    for (const it of items || []) {
      const p = it && St.paperOf(it.rel);
      if (!p || !it.date_from_name || it.date > today) continue;
      const d = (days[it.date] ||= { nums: new Set(), min: 0, kinds: new Set() });
      d.nums.add(p.n);
      d.min = Math.max(d.min, Math.min(p.min, 24 * 60));
      const kind = kindOf(it);
      if (kind) d.kinds.add(kind);
    }
    return Object.fromEntries(Object.entries(days).map(([k, d]) => [k, { n: d.nums.size, min: d.min, kinds: [...d.kinds].sort() }]));
  }

  /**
   * 紙で描いた日を記録に入れる（dayRecord … その日の記録を返す。無ければ作る）→ 変わった日 [{ key, n, min, big }]（日付の順。big … 枚数か分が増えた）。
   * チェックは、はじめて見つけた種類にだけ付ける（自分で外したチェックを、読むたびに付け直さない）。
   * 紙の絵が1枚も無くなった日はそのまま（フォルダを変えた・ドライブが読めないだけかもしれない）
   */
  function takePapers(items, kindOf, today, dayRecord) {
    const changed = [];
    for (const [key, now] of Object.entries(paperDays(items, kindOf, today)).sort()) {
      const rec = dayRecord(key);
      const old = { n: 0, min: 0, kinds: [], ...rec.paper };
      // 一度見つけた種類は覚えておく（絵が一度消えてまた出てきても、外したチェックを付け直さない）
      const kinds = [...new Set([...old.kinds, ...now.kinds])].sort();
      if (old.n === now.n && old.min === now.min && old.kinds.length === kinds.length) continue;
      for (const k of now.kinds) if (CHECK[k] && !old.kinds.includes(k)) rec.checks[CHECK[k]] = true;
      rec.paper = { ...now, kinds };
      changed.push({ key, n: now.n, min: now.min, big: now.n > old.n || now.min > old.min });
    }
    return changed;
  }

  // ---------- PC → スマホ ----------
  const FILE = 'スマホ用の進み具合.json';
  const KIND = 'oekaki-pc-progress';
  const VERSION = 1;
  /** 記憶で描く予定を、何日先まで書くか */
  const MEMORY_DAYS = 14;

  /** 模写の絵の、模写用フォルダからの位置（フォルダの名前から。PC の中の場所は書かない） */
  function copyRel(path, dirs) {
    const dir = (dirs || []).filter((d) => St.inDir(path, d)).sort((a, b) => b.length - a.length)[0];
    const rest = dir ? path.slice(dir.replace(/[\\/]+$/, '').length + 1) : St.fileName(path);
    return `${dir ? `${St.baseName(dir)}/` : ''}${rest}`.replace(/\\/g, '/');
  }

  /**
   * スマホ用の進み具合。task … 今の課題の id（全部終えていれば ''）。
   * メモ・気分・PC の中の場所は書かない
   */
  function phoneNote(S, { exercises, task, today, now }) {
    const ex = {};
    for (const e of exercises) {
      const sec = ((S.ex_progress || {})[e.id] || {}).sec || 0;
      const count = e.goal && e.goal.count ? P.countOf(S, e.id) : 0;
      if (sec || count) ex[e.id] = { sec, count };
    }
    const from = H.addDaysKey(H.weekStart(today), -28);
    const recent = Object.keys(S.days).filter((k) => k >= from && k <= today).sort();
    const until = H.addDaysKey(today, MEMORY_DAYS);
    return {
      kind: KIND, version: VERSION, at: now,
      task: task || '',
      done: P.completedIds(S, exercises),
      ex,
      goal: H.clampGoal(S.settings.weekly_target),
      first: H.firstDay(S.days) || '',
      drawn: recent.filter((k) => H.practiced(S.days[k])),
      rest: recent.filter((k) => H.rested(S.days[k])),
      memory: St.due(S.studies, until).slice(0, 20).map((s) => ({ rel: copyRel(s.path, S.settings.copy_dirs), due: s.due })),
    };
  }

  const isDay = (k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k);
  const num = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  const list = (a) => (Array.isArray(a) ? a : []);

  /** ファイルの中身を読む。ちがうファイルや、書いている途中のものなら、わけを付けて失敗する */
  function readNote(text, exercises) {
    let d = null;
    try { d = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (_) { /* 下で知らせる */ }
    if (!d || d.kind !== KIND) throw new Error(`PC 版の進み具合のファイルではないようです。「${FILE}」を選んでください`);
    if (!(d.version <= VERSION)) throw new Error('PC 版のほうが新しいので読めません。スマホ版も新しくしてください');
    return cleanNote(d, exercises);
  }
  /** 知らない演習・形のおかしいものを落とす */
  function cleanNote(d, exercises) {
    const known = new Set(exercises.map((e) => e.id));
    return {
      at: num(d.at),
      task: known.has(d.task) ? d.task : '',
      done: list(d.done).filter((id) => known.has(id)),
      ex: Object.fromEntries(Object.entries(d.ex || {}).filter(([id, x]) => known.has(id) && x).map(([id, x]) => [id, { sec: num(x.sec), count: num(x.count) }])),
      goal: H.clampGoal(d.goal),
      first: isDay(d.first) ? d.first : '',
      drawn: list(d.drawn).filter(isDay),
      rest: list(d.rest).filter(isDay),
      memory: list(d.memory).filter((m) => m && typeof m.rel === 'string' && isDay(m.due)).map((m) => ({ rel: m.rel.slice(0, 500), due: m.due })),
    };
  }

  /** スマホの今の課題より、PC 版がどちらへ進んでいるか（正 … PC が先、負 … スマホが先。分からなければ 0） */
  function ahead(S, exercises) {
    const at = (id) => exercises.findIndex((e) => e.id === id);
    return S.pc && at(S.pc.task) >= 0 && at(S.task) >= 0 ? at(S.pc.task) - at(S.task) : 0;
  }
  /**
   * 読んだ進み具合をスマホの記録に入れる → 今の課題を変えたか。
   * 課題は、PC 版が先のときと、スマホでまだ選んでいないときだけ合わせる（スマホで先へ進めた分は戻さない）
   */
  function takeNote(S, note, exercises) {
    S.pc = note;
    if (!note.task) return false;
    const move = S.task !== note.task && (!S.task_set || ahead(S, exercises) > 0);
    if (move) S.task = note.task;
    if (move || S.task === note.task) S.task_set = true;
    return move;
  }

  /** その演習の合計（PC で描いた分と紙で描いた分）→ { sec, count, paper … うち紙の秒数 } */
  function total(S, id) {
    const paper = ((S.ex_progress || {})[id] || {}).sec || 0;
    const pc = (S.pc && S.pc.ex[id]) || { sec: 0, count: 0 };
    return { sec: pc.sec + paper, count: pc.count, paper };
  }

  /** 今週の状態（PC で描いた日と紙で描いた日を合わせる。同じ日は1日）。habit.js の week と同じ形 */
  function week(S, today) {
    const days = { ...S.days };
    for (const k of S.pc.rest) if (!H.practiced(days[k])) days[k] = { rest: true };
    for (const k of S.pc.drawn) if (!H.practiced(days[k])) days[k] = { ok: true };
    const first = [S.pc.first, H.firstDay(days)].filter(Boolean).sort()[0];
    return H.week(days, H.weekStart(today), S.pc.goal, first);
  }

  /** 今日（までに）記憶で描く予定の絵 */
  const memoryDue = (S, today) => (S.pc ? S.pc.memory.filter((m) => m.due <= today) : []);

  return { FILE, paperDays, takePapers, copyRel, phoneNote, readNote, cleanNote, ahead, takeNote, total, week, memoryDue };
})();

if (typeof module !== 'undefined') module.exports = Sync;
