'use strict';
// お知らせの小窓。気分のボタンを押すと、メイン窓が出て練習が始まる。
const TAURI = window.__TAURI__;
const INFO = window.__REMINDER__ || {};
const $ = (s) => document.querySelector(s);

$('#r-title').textContent = INFO.time ? `${INFO.time}　描く時間です` : '描く時間です';
const MIN = INFO.min_minutes || 2;
$('#r-cue').textContent = INFO.cue
  ? `「${INFO.cue}」→ ${MIN}分だけ描く。${MIN}分たてば今日はOK。`
  : `${MIN}分だけ描けば、今日はOK。そのまま続けてもいい。`;
if (INFO.next) {
  $('#r-next').textContent = `前回決めた最初の1枚：${INFO.next}`;
  $('#r-next').hidden = false;
}
if (INFO.mood_n >= 3) {
  $('#r-mood').textContent = `これまで（${INFO.mood_n}回）の気分：始める前 ${INFO.mood_before.toFixed(1)} → 描いた後 ${INFO.mood_after.toFixed(1)}`;
  $('#r-mood').hidden = false;
}
$('#r-preview').hidden = !INFO.preview;

let busy = false;
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-kind]');
  if (!b || busy || !TAURI) return;
  busy = true;
  try {
    if (INFO.preview) {
      await TAURI.window.getCurrentWindow().close();
    } else {
      await TAURI.core.invoke('reminder_action', { kind: b.dataset.kind, mood: Number(b.dataset.mood || 0) });
    }
  } catch (e) {
    busy = false;
    $('#r-cue').textContent = String(e);
  }
});
