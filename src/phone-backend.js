'use strict';
// スマホ版：Android の入れ物（android/ の MainActivity.kt）とのやり取りをまとめる。
// 普通のブラウザで開いたときは、localStorage を使う簡易版になる（画面の確認用。スキャンと保存は使えない）。

const PhoneBackend = (() => {
  const N = window.Native;
  const handlers = {};
  /** 入れ物からの知らせ：'back'（戻るボタン）・'scanned'（頼んだ画面が無くなったあとに届いたスキャン）・'insets'（画面の端の余白） */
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
      /** 壊れた記録のファイルを、別の名前にして残す */
      setAside: () => call('set_aside'),
      /** 書類スキャンを開く → { files: 撮った画像の名前の一覧（やめたら空）, lost: 入れられなかった枚数, why } */
      scan: () => call('scan'),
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
      // ---- Google ドライブを読む（鍵は渡ってこない） ----
      /**
       * { email（フォルダを共有してもらうアドレス。つないでいなければ ''）, kept: スマホに置いてあるドライブの模写の絵の id,
       *   mine: 自分で足した模写の絵の id, picked: 選んだのにまだ写していない絵の名前（選んでいる間にアプリが止められたとき） }
       */
      driveStatus: () => call('drive_status'),
      /** { online, metered（モバイル通信など） } */
      driveNet: () => call('drive_net'),
      /** 鍵のファイルを選んでもらう → email（やめたら ''） */
      driveKey: async () => (await call('drive_key')).email,
      /** 鍵・一覧・絵の写しを消す */
      driveForget: () => call('drive_forget'),
      /** 共有してもらったフォルダ → [{ id, name, owner }] */
      driveShared: async () => (await call('drive_shared')).folders,
      /** フォルダの中の一覧 → { at（読んだ時刻。まだなら 0）, files }。fresh … ドライブから読み直す */
      driveList: (root, fresh) => call('drive_list', { root, fresh }),
      /** 模写の絵を、縮めてスマホに置く → 置けたか（開けない絵・消された絵なら false。電波が無ければ失敗） */
      driveKeep: async (file) => (await call('drive_keep', { file })).kept,
      /** スマホに置いた絵を消す */
      driveDrop: (files) => call('drive_drop', { files }),
      /** kind … 'copy'（置いてある模写の絵）・'small'（見本）・'big'（大きく見る）。thumb … ドライブの見本だけを使う（PSD） */
      driveSrc: (kind, id, thumb = false) => `/drive/${kind}/${encodeURIComponent(id)}${thumb ? '/thumb' : ''}`,
      // ---- 模写の絵を、スマホのファイル選びから足す（つながなくても使える） ----
      /** 絵を選んでもらう → 名前の一覧（やめたら空） */
      minePick: async () => (await call('mine_pick')).names,
      /** 選んだ絵の n 番目を、縮めてスマホに写す → id（開けない絵なら ''） */
      mineAdd: async (n) => (await call('mine_add', { n })).file,
      /** 選んだ絵を写し終えた */
      mineEnd: () => call('mine_end'),
      mineDrop: (file) => call('mine_drop', { file }),
      // ---- 記録の控え・PC 版の進み具合（小さな文字のファイル） ----
      /** ファイルを選んでもらって読む → 中身（やめたら ''） */
      openText: async () => (await call('open_text')).text,
      /** 保存先を選んでもらって書く → 保存したか（やめたら false） */
      saveText: async (name, text) => (await call('save_text', { name, text })).saved,
      /** 今選んだファイルを、次から選ばずに読めるようにする → できたか */
      pcKeep: async () => (await call('pc_keep')).kept,
      /** 覚えておいた PC 版の進み具合を読む → 中身（まだ覚えていなければ ''） */
      pcRead: async () => (await call('pc_read')).text,
      mineSrc: (id, small = false) => `/drive/${small ? 'mine-small' : 'mine'}/${encodeURIComponent(id)}`,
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
    setAside: async () => { localStorage.setItem(`${KEY}-bad-${Date.now()}`, localStorage.getItem(KEY)); localStorage.removeItem(KEY); },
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
    driveStatus: async () => ({ email: '', kept: [], mine: [], picked: [] }),
    driveNet: async () => ({ online: false, metered: false }),
    driveKey: appOnly,
    driveForget: async () => {},
    driveShared: appOnly,
    driveList: async () => ({ at: 0, files: [] }),
    driveKeep: appOnly,
    driveDrop: async () => {},
    driveSrc: () => '',
    minePick: appOnly,
    mineAdd: appOnly,
    mineEnd: async () => {},
    mineDrop: async () => {},
    mineSrc: () => '',
    openText: appOnly,
    saveText: appOnly,
    pcKeep: async () => false,
    pcRead: async () => '',
    leave: async () => {},
  };
})();
