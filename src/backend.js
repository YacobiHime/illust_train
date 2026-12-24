'use strict';
// Rust 側（Tauri）とのやり取りをまとめる。
// Tauri の外（普通のブラウザ）で開いたときは、localStorage を使う簡易版になる
// （画面の確認用。作品フォルダの機能は使えない）。

const Backend = (() => {
  const T = window.__TAURI__;

  if (T && T.core) {
    const win = () => T.window.getCurrentWindow();
    return {
      isTauri: true,
      load: () => T.core.invoke('load_state'),
      save: (data) => T.core.invoke('save_state', { data }),
      setWatchDir: (dir) => T.core.invoke('set_watch_dir', { dir }),
      scan: (dir) => T.core.invoke('scan_artworks', { dir }),
      /** 日付の付いた画像だけを探す（PSD は見ない。紙の絵を記録に入れるため） */
      scanPapers: (dir) => T.core.invoke('scan_papers', { dir }),
      /** スマホ用の進み具合を作品フォルダに書く → ファイルの場所 */
      writePhoneNote: (dir, text) => T.core.invoke('write_phone_note', { dir, text }),
      onArtworksChanged: (cb) => T.event.listen('artworks-changed', cb),
      // v（更新日時）を付けると、同じ名前で書き出し直した画像も新しく読み込まれる（Rust 側はクエリを無視する）
      fileSrc: (path, v) => T.core.convertFileSrc(path) + (v ? `?v=${v}` : ''),
      pickDir: async (title) => {
        const r = await T.dialog.open({ directory: true, multiple: false, title: title || 'SAI2で書き出した画像のフォルダ' });
        return typeof r === 'string' ? r : null;
      },
      openUrl: (url) => T.opener.openUrl(url),
      setAlwaysOnTop: (on) => win().setAlwaysOnTop(on),
      getSize: async () => {
        const w = win();
        const size = await w.innerSize();
        const scale = await w.scaleFactor();
        return { w: size.width / scale, h: size.height / scale };
      },
      setSize: (w, h) => {
        const LogicalSize = (T.dpi && T.dpi.LogicalSize) || T.window.LogicalSize;
        return win().setSize(new LogicalSize(w, h));
      },
      /** ミニ表示から戻すために、大きさ・位置・最大化を覚えておく */
      getWindowState: async () => {
        const w = win();
        const [size, pos, scale, maximized, minimized] = await Promise.all([w.innerSize(), w.outerPosition(), w.scaleFactor(), w.isMaximized(), w.isMinimized()]);
        return { w: size.width / scale, h: size.height / scale, x: pos.x, y: pos.y, maximized, minimized };
      },
      /** 窓が動いた・大きさが変わったら cb() */
      onMovedResized: async (cb) => {
        const w = win();
        await w.onMoved(cb);
        await w.onResized(cb);
      },
      saveMainGeom: (geom) => T.core.invoke('save_main_geom', { geom }),
      /** 画面の一覧。{ name, x, y, w, h（物理ピクセル）, scale, current, primary } */
      monitors: async () => {
        const W = T.window;
        const [all, cur, pri] = await Promise.all([W.availableMonitors(), W.currentMonitor(), W.primaryMonitor()]);
        const same = (a, b) => a && b && a.position.x === b.position.x && a.position.y === b.position.y;
        return all.map((m) => ({ name: m.name || '', x: m.position.x, y: m.position.y, w: m.size.width, h: m.size.height, scale: m.scaleFactor, current: same(m, cur), primary: same(m, pri) }));
      },
      /** その画面に窓を移して、最大化する */
      moveToMonitor: async (m) => {
        const w = win();
        const PhysicalPosition = (T.dpi && T.dpi.PhysicalPosition) || T.window.PhysicalPosition;
        if (await w.isMaximized()) await w.unmaximize();
        await w.setPosition(new PhysicalPosition(m.x + 60, m.y + 60));
        await w.maximize();
      },
      restoreWindowState: async (st) => {
        const w = win();
        const LogicalSize = (T.dpi && T.dpi.LogicalSize) || T.window.LogicalSize;
        const PhysicalPosition = (T.dpi && T.dpi.PhysicalPosition) || T.window.PhysicalPosition;
        await w.setSize(new LogicalSize(st.w, st.h));
        await w.setPosition(new PhysicalPosition(st.x, st.y));
        if (st.maximized) await w.maximize();
      },
      attention: () => win().requestUserAttention(2), // 2 = Informational（タスクバーを点滅）
      /** 窓を閉じる前に cb(event) を待つ（cb の後に Tauri が窓を閉じる。event.preventDefault() で閉じない） */
      onCloseRequested: (cb) => win().onCloseRequested(cb),
      hide: () => win().hide(),

      // ---- お手本窓 ----
      /** req = { mode, guide, image }。前回の位置と大きさはお手本窓が localStorage に覚えている */
      openReference: (req) => {
        let geom = null;
        try {
          geom = JSON.parse(localStorage.getItem('oekaki-ref-prefs') || '{}').win || null;
        } catch (_) { /* 壊れていたら既定の位置 */ }
        return T.core.invoke('open_reference', { req, geom });
      },
      setClickThrough: (on) => T.core.invoke('set_click_through', { on }),
      getClickThrough: () => T.core.invoke('get_click_through'),
      shortcutStatus: () => T.core.invoke('shortcut_status'),
      onRefThrough: (cb) => T.event.listen('ref:through', (e) => cb(!!e.payload)),
      onGestureFinished: (cb) => T.event.listen('gesture-finished', (e) => cb(e.payload || {})),
      /** お手本窓で「ずれを記録」→ cb({ kind, path, tags, note, recall }) */
      onStudyRecord: (cb) => T.event.listen('study:record', (e) => cb(e.payload || {})),
      /** お手本窓の頭の角度ドリルで、1つ答え合わせした */
      onHeadDrill: (cb) => T.event.listen('headdrill:record', (e) => cb(e.payload || {})),
      onFigureDrill: (cb) => T.event.listen('figure:record', (e) => cb(e.payload || {})),
      /** お手本窓に知らせる（記録した結果など） */
      notifyReference: (event, payload) => T.event.emitTo('reference', event, payload),
      /** 1つの画像ファイルを表示できるようにする（記憶で描く原画の小さな絵） */
      allowFile: (path) => T.core.invoke('allow_asset_file', { path }),
      /** 画像ファイルの中身（ArrayBuffer）。線・楕円のチェックで画素を数えるため */
      readImage: (path) => T.core.invoke('read_image', { path }),

      // ---- 続けるための仕組み ----
      /** SAI2 を開く（もう起動していれば前に出す）→ { launched, running, focused, file, notes } */
      startDrawing: (part) => T.core.invoke('start_drawing', { part: part || null }),
      saveSai2: () => T.core.invoke('save_sai2'),
      detectSai2: () => T.core.invoke('detect_sai2'),
      // ---- 作品（pieces.rs） ----
      /** 作品のファイルを作る（template … ファイルか「builtin:…」。null なら白紙）→ { path, dir, born, layer } */
      createPiece: (name, template) => T.core.invoke('create_piece', { name, template }),
      /** 作品を SAI2 で開く（again … もう開いてあると覚えていても開く）→ startDrawing と同じ形 */
      openPiece: (path, again) => T.core.invoke('open_piece', { path, again }),
      /** テンプレートと作品の今のようす → [{ path, file, exists, mtime, preview }] */
      pieceCards: (paths) => T.core.invoke('piece_cards', { paths }),
      // ---- 作品フォルダの引っ越し（relocate.rs） ----
      /** 写す前に調べる → { from: [{ dir, template }], to, files, bytes, already, conflicts, links } */
      planRelocate: (dir) => T.core.invoke('plan_relocate', { dir }),
      /** 写す（元のフォルダはそのまま）→ { from, to, copied, already, redated } */
      runRelocate: (dir) => T.core.invoke('run_relocate', { dir }),
      /** 写している間 → cb([写した数, 全部の数, 写した大きさ, 全部の大きさ]) */
      onRelocateProgress: (cb) => T.event.listen('relocate-progress', (e) => cb(e.payload)),
      /** エクスプローラーで、そのフォルダのある場所を開く */
      revealDir: (path) => T.opener.revealItemInDir(path),
      pickFiles: async (title, name, extensions) => {
        const r = await T.dialog.open({ multiple: true, directory: false, title, filters: [{ name, extensions }] });
        return Array.isArray(r) ? r : [];
      },
      pickFile: async (title, name, extensions) => {
        const r = await T.dialog.open({ multiple: false, directory: false, title, filters: [{ name, extensions }] });
        return typeof r === 'string' ? r : null;
      },
      setSessionRunning: (on) => T.core.invoke('set_session_running', { on }),
      trayOk: () => T.core.invoke('tray_ok'),
      previewReminder: () => T.core.invoke('reminder_preview'),
      getAutostart: () => T.core.invoke('get_autostart'),
      setAutostart: (on) => T.core.invoke('set_autostart', { on }),
      quit: () => T.core.invoke('quit_app'),
      /** お知らせの小窓で気分を押した → cb({ mood }) */
      onHabitStart: (cb) => T.event.listen('habit:start', (e) => cb(e.payload || {})),
      /** お知らせの小窓で「今日は休む」 */
      onHabitRest: (cb) => T.event.listen('habit:rest', () => cb()),
      /** トレイの「終了」。保存してから quit() を呼ぶ */
      onAppQuit: (cb) => T.event.listen('app:quit', () => cb()),
    };
  }

  const KEY = 'oekaki-renshu-state';
  return {
    isTauri: false,
    load: async () => JSON.parse(localStorage.getItem(KEY) || 'null'),
    save: async (data) => localStorage.setItem(KEY, JSON.stringify(data)),
    setWatchDir: async () => {},
    scan: async () => [],
    scanPapers: async () => [],
    writePhoneNote: async () => '',
    onArtworksChanged: async () => {},
    fileSrc: (p) => p,
    pickDir: async () => null,
    openUrl: async (url) => { window.open(url, '_blank', 'noopener'); },
    setAlwaysOnTop: async () => {},
    getSize: async () => null,
    setSize: async () => {},
    getWindowState: async () => null,
    restoreWindowState: async () => {},
    onMovedResized: async () => {},
    saveMainGeom: async () => {},
    monitors: async () => [],
    moveToMonitor: async () => {},
    attention: async () => {},
    onCloseRequested: async () => {},
    hide: async () => {},
    openReference: async () => { throw new Error('お手本窓はアプリ版でだけ使えます'); },
    setClickThrough: async () => false,
    getClickThrough: async () => false,
    shortcutStatus: async () => null,
    onRefThrough: async () => {},
    onGestureFinished: async () => {},
    onStudyRecord: async () => {},
    onHeadDrill: async () => {},
    onFigureDrill: async () => {},
    notifyReference: async () => {},
    allowFile: async () => { throw new Error('アプリ版でだけ表示できます'); },
    readImage: async () => { throw new Error('ブラウザでは「画像を開く」で選んでください'); },
    startDrawing: async () => ({ launched: false, running: false, focused: false, file: null, notes: [] }),
    saveSai2: async () => ({ saved: false, reason: 'not_set' }),
    detectSai2: async () => null,
    pickFile: async () => null,
    pickFiles: async () => [],
    createPiece: async () => { throw new Error('アプリ版でだけ使えます'); },
    openPiece: async () => { throw new Error('アプリ版でだけ使えます'); },
    pieceCards: async () => [],
    onRelocateProgress: async () => {},
    setSessionRunning: async () => {},
    trayOk: async () => false,
    previewReminder: async () => { throw new Error('お知らせはアプリ版でだけ使えます'); },
    getAutostart: async () => false,
    setAutostart: async () => false,
    quit: async () => {},
    onHabitStart: async () => {},
    onHabitRest: async () => {},
    onAppQuit: async () => {},
  };
})();
