'use strict';
// スマホ版：記録の控え（画面を使わない）。ファイルに書く中身を作り、読み戻すときは今の記録と合わせる。
//
// 入れるもの … 練習した日と時間・今の課題・模写した回数・設定・PC 版の進み具合
// 入れないもの … スキャンした紙と足した絵（画像）、ドライブとのつなぎ。
//   足した絵の id は中身から決まるので、同じ絵を選び直せば、模写した回数がつながる
//
// 読み戻しは置き換えではなく、日ごとに多いほうを残す。何度読み戻しても増えず、控えのあとに描いた分も消えない。
//   S.backup … 最後に控えを取った（読み戻した）{ at: 時刻, day: 日 }

const Backup = (() => {
  const H = typeof Habit !== 'undefined' ? Habit : require('./habit.js');
  const P = typeof Progress !== 'undefined' ? Progress : require('./progress.js');
  const Pa = typeof Paper !== 'undefined' ? Paper : require('./paper.js');
  const KIND = 'kami-de-renshu-backup';
  const VERSION = 1;
  /** 控えを取らずに描いた日が、これだけたまったら知らせる */
  const REMIND_DAYS = 7;

  const num = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  const obj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  const isDay = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k);

  /** 日の記録のうち、控えに入れるもの。形がおかしいものは落とす */
  function cleanDay(d, known) {
    const c = obj(d.checks);
    return {
      checks: { warmup: !!c.warmup, drill: !!c.drill, free: !!c.free, memo: !!c.memo },
      warmup_picks: (Array.isArray(d.warmup_picks) ? d.warmup_picks : []).filter((id) => known.has(id)),
      sessions: num(d.sessions), ok: !!d.ok, draw_sec: Math.min(num(d.draw_sec), 86400),
      drill_sec: Object.fromEntries(Object.entries(obj(d.drill_sec)).filter(([id, s]) => known.has(id) && num(s)).map(([id, s]) => [id, num(s)])),
      papers: num(d.papers),
    };
  }
  const ids = (exercises) => new Set(exercises.map((e) => e.id));

  const fileName = (today) => `kami_kiroku_${today}.json`;
  function make(S, exercises, now) {
    const known = ids(exercises);
    return JSON.stringify({
      kind: KIND, version: VERSION, at: now,
      task: S.task, task_set: S.task_set,
      days: Object.fromEntries(Object.entries(S.days).sort().map(([k, d]) => [k, cleanDay(d, known)])),
      studies: S.studies, settings: S.settings, pc: S.pc || null,
    }, null, 1);
  }

  /** 控えのファイルを読む。ちがうファイルなら、わけを付けて失敗する。cleanPc … PC 版の進み具合の読み方（sync.js の cleanNote） */
  function read(text, exercises, cleanPc = () => null) {
    let d = null;
    try { d = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (_) { /* 下で知らせる */ }
    if (!d || d.kind !== KIND) throw new Error('記録の控えのファイルではないようです。「kami_kiroku_日付.json」を選んでください');
    if (!(d.version <= VERSION)) throw new Error('この控えは新しい版で作られています。アプリを新しくしてから読み戻してください');
    const known = ids(exercises);
    const set = obj(d.settings);
    return {
      at: num(d.at),
      task: known.has(d.task) ? d.task : '', task_set: !!d.task_set && known.has(d.task),
      days: Object.fromEntries(Object.entries(obj(d.days)).filter(([k, x]) => isDay(k) && x).map(([k, x]) => [k, cleanDay(x, known)])),
      studies: Object.fromEntries(Object.entries(obj(d.studies)).filter(([, x]) => x).map(([id, x]) => [id, { name: String(x.name || ''), copies: num(x.copies), last: isDay(x.last) ? x.last : '' }])),
      settings: { ...(num(set.plan_min) ? { plan_min: num(set.plan_min) } : {}), ...(typeof set.sound === 'boolean' ? { sound: set.sound } : {}) },
      pc: d.pc ? cleanPc(d.pc) : null,
    };
  }

  /** 練習した日の数と、描いた時間（読み戻す前に見せる） */
  const summary = (days) => ({ days: Object.values(days).filter(H.practiced).length, sec: H.drawSeconds(days) });

  /** 控え（read の結果）を、今の記録に合わせる */
  function merge(S, b, exercises) {
    const fresh = !summary(S.days).days;
    const max = (x, y) => Math.max(num(x), num(y));
    for (const [k, from] of Object.entries(b.days)) {
      const d = Pa.day(S, k);
      for (const c of Object.keys(from.checks)) d.checks[c] = d.checks[c] || from.checks[c];
      if (!d.warmup_picks.length) d.warmup_picks = from.warmup_picks;
      d.sessions = max(d.sessions, from.sessions);
      d.ok = d.ok || from.ok;
      d.draw_sec = max(d.draw_sec, from.draw_sec);
      for (const [id, s] of Object.entries(from.drill_sec)) d.drill_sec[id] = max(d.drill_sec[id], s);
      d.papers = max(d.papers, from.papers);
    }
    // 演習ごとの時間は、日ごとの合計（paper.js の record が、いつも両方に同じだけ足している）
    for (const e of exercises) {
      const sec = Object.values(S.days).reduce((a, d) => a + num((d.drill_sec || {})[e.id]), 0);
      if (sec) P.rec(S, e.id).sec = sec;
    }
    for (const [id, x] of Object.entries(b.studies)) {
      const now = S.studies[id];
      if (!now) S.studies[id] = x;
      else Object.assign(now, { copies: max(now.copies, x.copies), last: now.last > x.last ? now.last : x.last });
    }
    const at = (id) => exercises.findIndex((e) => e.id === id);
    if (b.task_set && (!S.task_set || at(b.task) > at(S.task))) Object.assign(S, { task: b.task, task_set: true });
    if (fresh) S.settings = { ...S.settings, ...b.settings };
    if (b.pc && (!S.pc || b.pc.at > S.pc.at)) S.pc = b.pc;
    if (!S.backup || b.at > S.backup.at) S.backup = { at: b.at, day: H.dateKey(new Date(b.at)) };
  }

  /** 最後の控えより後に描いた日の数（控えを取った日のうちに描き足した分は、次の日から数える） */
  function since(S) {
    const from = S.backup ? S.backup.day : '';
    return Object.keys(S.days).filter((k) => k > from && H.practiced(S.days[k])).length;
  }
  const remind = (S) => since(S) >= REMIND_DAYS;

  return { REMIND_DAYS, fileName, make, read, summary, merge, since, remind };
})();

if (typeof module !== 'undefined') module.exports = Backup;
