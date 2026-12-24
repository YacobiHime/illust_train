'use strict';
// スマホ版：Android の入れ物（android/ の MainActivity.kt）とのやり取りをまとめる。
// 普通のブラウザで開いたときは、localStorage を使う簡易版になる（画面の確認用。スキャンと保存は使えない）。

const PhoneBackend = (() => {
  const N = window.Native;
  const handlers = {};
  /** 入れ物からの知らせ：'back'（戻るボタン）・'insets'（画面の端の余白） */
  const on = (event, cb) => { handlers[event] = cb; };

  if (N) {
    let seq = 0;
    const waiting = new Map();
    N.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.event) {
        if (handlers[m.event]) handlers[m.event](m);
        return;
      }
      const w = waiting.get(m.id);
      if (!w) return; // 読み込み直す前の画面が頼んだもの
      waiting.delete(m.id);
      if (m.error) w.ng(new Error(m.error));
      else w.ok(m);
    };
    const call = (cmd, args = {}) => new Promise((ok, ng) => {
      const id = ++seq;
      waiting.set(id, { ok, ng });
      N.postMessage(JSON.stringify({ ...args, cmd, id }));
    });
    return {
      isApp: true,
      on,
      /** 画面の準備ができた（これより後に 'insets' が届く） */
      ready: () => call('ready'),
      /** 記録の文字列（まだ無ければ ''） */
      load: async () => (await call('load_state')).text,
      save: (text) => call('save_state', { text }),
      /** 書類スキャンを開く → 撮った画像の名前の一覧（やめたら空） */
      scan: async () => (await call('scan')).files,
      /** アプリの中にある画像の名前の一覧（スキャン中にアプリが止められたときも、ここに残っている） */
      scans: async () => (await call('scans')).files,
      scanSrc: (file) => `/scans/${encodeURIComponent(file)}`,
      deleteScans: (files) => call('delete_scans', { files }),
      /** 名前を付けて Drive アプリの保存画面に渡す（list … [{ file, name }]）→ { drive }（Drive アプリが無ければ false） */
      sendToDrive: (list) => call('send_to_drive', { list }),
      copyText: (text) => call('copy_text', { text }),
      openDrive: () => call('open_drive'),
      openUrl: (url) => call('open_url', { url }),
      keepAwake: (on_) => call('keep_awake', { on: on_ }),
      /** 画面を離れている間に鳴らす区切り（list … [{ at, title, text }]） */
      bells: (list) => call('bells', { list }),
      /** お知らせを出してよいか聞く（もう答えてあれば聞かない）→ 出せるか */
      askNotify: async () => (await call('ask_notify')).ok,
      buzz: () => call('buzz'),
      leave: () => call('leave'),
    };
  }

  const KEY = 'oekaki-phone-state';
  const appOnly = async () => { throw new Error('アプリ版でだけ使えます'); };
  return {
    isApp: false,
    on,
    ready: async () => {},
    load: async () => localStorage.getItem(KEY) || '',
    save: async (text) => localStorage.setItem(KEY, text),
    scan: appOnly,
    scans: async () => [],
    scanSrc: () => '',
    deleteScans: async () => {},
    sendToDrive: appOnly,
    copyText: (text) => navigator.clipboard.writeText(text),
    openDrive: appOnly,
    openUrl: async (url) => { window.open(url, '_blank', 'noopener'); },
    keepAwake: async () => {},
    bells: async () => {},
    askNotify: async () => false,
    buzz: async () => {},
    leave: async () => {},
  };
})();
