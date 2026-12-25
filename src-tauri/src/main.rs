// リリースビルドでは裏にコンソール窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod artworks;
mod habit;
mod model3d;
mod phone_note;
mod pieces;
mod reference;
mod relocate;
mod psd;
mod sai2;
mod state;
mod winpos;

use artworks::{Artwork, WatchState};
use habit::HabitState;
use reference::{Geometry, OpenRequest, RefState};
use state::AppState;
use std::sync::atomic::Ordering;
use std::sync::Mutex;

/// 保存は1つずつ（同じ一時ファイルを2つの保存が取り合わないように）
static SAVE_LOCK: Mutex<()> = Mutex::new(());
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

// フォルダの読み取りなど時間がかかりうる処理は、画面（UIスレッド）を固めないよう
// async コマンド＋spawn_blocking で別スレッドで動かす。

/// メイン窓の位置と大きさを覚える（次の起動で同じ画面に出す）
#[tauri::command]
fn save_main_geom(app: AppHandle, geom: winpos::MainGeom) -> Result<(), String> {
    winpos::save(&app, &geom)
}

#[tauri::command]
async fn load_state(app: AppHandle) -> Result<AppState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let s = state::load(&app)?;
        habit::remember_state(&app, &s);
        Ok(s)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_state(app: AppHandle, data: AppState) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _one_at_a_time = SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        // お知らせの判断に使うので、保存に失敗しても最新の内容は覚えておく
        habit::remember_state(&app, &data);
        state::save(&app, &data)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 監視フォルダを設定し直す（表示の許可と監視をやり直す）。None で監視をやめる。
/// 起動時・フォルダを選んだとき・「読み込み直す」のときに画面側から呼ぶ。
#[tauri::command]
async fn set_watch_dir(app: AppHandle, dir: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || match dir {
        Some(d) => artworks::start_watch(&app, &d),
        None => {
            artworks::stop_watch(&app);
            Ok(())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// SAI2 で保存した PSD は、見本の PNG にしてここに置く（画面で見られるように、表示の許可も付ける）
fn previews_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    let p = app.path().app_cache_dir().ok()?.join("psd-previews");
    let _ = std::fs::create_dir_all(&p);
    let _ = app.asset_protocol_scope().allow_directory(&p, false);
    Some(p)
}

#[tauri::command]
async fn scan_artworks(app: AppHandle, dir: String) -> Result<Vec<Artwork>, String> {
    let previews = previews_dir(&app);
    let pieces = app.state::<HabitState>().state.lock().unwrap().as_ref().map(|s| s.pieces.clone()).unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || artworks::scan_with(&dir, previews.as_deref(), &pieces))
        .await
        .map_err(|e| e.to_string())?
}

// ---- お手本窓 ----
// 窓の作成は、同期コマンドから行うと Windows で固まることがあるため async にする。

#[tauri::command]
async fn open_reference(
    app: AppHandle,
    req: Option<OpenRequest>,
    geom: Option<Geometry>,
) -> Result<(), String> {
    reference::open(&app, req.unwrap_or_default(), geom)
}

/// お手本窓のページが読み込み後に、取りこぼした「開く」の指定を受け取る
#[tauri::command]
fn take_pending_open(app: AppHandle) -> Option<OpenRequest> {
    reference::take_pending(&app)
}

#[tauri::command]
async fn set_click_through(app: AppHandle, on: bool) -> Result<bool, String> {
    reference::set_through(&app, on)
}

#[tauri::command]
fn get_click_through(app: AppHandle) -> bool {
    app.state::<RefState>().through.load(Ordering::SeqCst)
}

/// 全体ショートカットを登録できなかったときの理由（できていれば null）
#[tauri::command]
fn shortcut_status(app: AppHandle) -> Option<String> {
    app.state::<RefState>().shortcut_error.lock().unwrap().clone()
}

#[tauri::command]
async fn allow_asset_file(app: AppHandle, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || reference::allow_image_file(&app, &path))
        .await
        .map_err(|e| e.to_string())?
}

/// 人体（3D）：自分で用意したモデル・ポーズを、お手本窓で読めるようにする
#[tauri::command]
async fn allow_model(app: AppHandle, path: String) -> Result<model3d::ModelFile, String> {
    tauri::async_runtime::spawn_blocking(move || model3d::allow(&app, &path))
        .await
        .map_err(|e| e.to_string())?
}

/// 線・楕円のチェック用に、画像ファイルの中身をそのまま返す
#[tauri::command]
async fn read_image(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || reference::read_image_file(&path))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
async fn scan_folder(app: AppHandle, dir: String) -> Result<Vec<Artwork>, String> {
    tauri::async_runtime::spawn_blocking(move || reference::allow_and_scan(&app, &dir))
        .await
        .map_err(|e| e.to_string())?
}

/// 作品フォルダの、スマホで撮った紙の絵だけを探す（PSD の見本は作らないので軽い）
#[tauri::command]
async fn scan_papers(dir: String) -> Result<Vec<Artwork>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        artworks::scan_all(&dir).map(|v| v.into_iter().filter(|a| a.rel.contains("oekaki_")).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// スマホ用の進み具合を、作品フォルダに書く → ファイルの場所
#[tauri::command]
async fn write_phone_note(dir: String, text: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        phone_note::write(std::path::Path::new(&dir), &text).map(|(p, _)| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---- 続けるための仕組み ----

/// 最後に保存された設定。SAI2 の場所が未設定なら、よくある場所から探して使う
/// （見つけた場所も返し、画面側が設定に覚える）。フォルダを探すので、別スレッドで呼ぶ
fn with_sai2(mut settings: state::Settings) -> (state::Settings, Option<String>) {
    let mut found = None;
    if settings.sai2_exe.as_deref().map(str::trim).unwrap_or("").is_empty() {
        found = sai2::detect();
        settings.sai2_exe = found.clone();
    }
    (settings, found)
}

fn saved_settings(app: &AppHandle) -> state::Settings {
    app.state::<HabitState>().state.lock().unwrap().as_ref().map(|s| s.settings.clone()).unwrap_or_default()
}

// ---- 作品を始める ----

/// テンプレート（無ければ白紙）から、作品のファイルを作る。場所は毎日のキャンバスと同じフォルダ
#[tauri::command]
async fn create_piece(app: AppHandle, name: String, template: Option<String>) -> Result<pieces::Made, String> {
    let settings = saved_settings(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let dir = sai2::canvas_dir(&settings)?;
        let template = template.filter(|t| !t.trim().is_empty());
        pieces::create(&dir, &name, template.as_deref(), &settings.canvas_size)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 作品を SAI2 で開く
#[tauri::command]
async fn open_piece(app: AppHandle, path: String, again: bool) -> Result<sai2::StartResult, String> {
    let settings = saved_settings(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let (settings, found) = with_sai2(settings);
        let mut r = sai2::open_piece(&settings, std::path::Path::new(&path), again);
        r.found_exe = found;
        r
    })
    .await
    .map_err(|e| e.to_string())
}

/// テンプレートと作品の、今のようす（あるか・いつ保存したか・見本の絵）
#[tauri::command]
async fn piece_cards(app: AppHandle, paths: Vec<String>) -> Result<Vec<pieces::Card>, String> {
    let previews = previews_dir(&app);
    tauri::async_runtime::spawn_blocking(move || pieces::cards(&paths, previews.as_deref()))
        .await
        .map_err(|e| e.to_string())
}

// ---- 作品フォルダの引っ越し ----

/// 引っ越す前に調べる：何を写すか・同じ名前でぶつからないか。何も書き込まない
#[tauri::command]
async fn plan_relocate(app: AppHandle, dir: String) -> Result<relocate::Plan, String> {
    let settings = saved_settings(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let from = relocate::sources(&settings, sai2::default_canvas_dir())?;
        relocate::plan(from, &relocate::destination(std::path::Path::new(&dir)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 中身を新しい場所へ写す（元のフォルダはそのまま）。記録の書き換えは、終わったあとに画面側でする。
/// 進み具合は relocate-progress で知らせる
#[tauri::command]
async fn run_relocate(app: AppHandle, dir: String) -> Result<relocate::Moved, String> {
    let settings = saved_settings(&app);
    tauri::async_runtime::spawn_blocking(move || {
        // 開いたままだと、SAI2 が元の場所に保存して、写したものと食い違ってしまう
        if sai2::is_running(&settings) {
            return Err("SAI2 が開いています。描いた絵を保存して SAI2 を閉じてから、もう一度押してください".into());
        }
        let from = relocate::sources(&settings, sai2::default_canvas_dir())?;
        let mut last = std::time::Instant::now();
        let moved = relocate::run(from, &relocate::destination(std::path::Path::new(&dir)), |n, all, bytes, all_bytes| {
            if n == 0 || n == all || last.elapsed().as_millis() > 100 {
                last = std::time::Instant::now();
                let _ = app.emit("relocate-progress", [n as u64, all as u64, bytes, all_bytes]);
            }
        })?;
        if sai2::is_running(&settings) {
            return Err("写している間に SAI2 が開かれました。描いた絵を保存して SAI2 を閉じてから、もう一度押してください（写したものはそのまま使えます）".into());
        }
        // このあと画面側が記録を書き換えるので、その前の記録を残しておく
        state::keep_copy(&app, "before-move")?;
        Ok(moved)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 「始める」で SAI2 を開く（もう起動していれば前に出す）。設定は最後に保存された記録から読む
#[tauri::command]
async fn start_drawing(app: AppHandle, part: Option<String>) -> Result<sai2::StartResult, String> {
    let settings = saved_settings(&app);
    let date = habit::today_key(&chrono::Local::now());
    tauri::async_runtime::spawn_blocking(move || {
        let (settings, found) = with_sai2(settings);
        let mut r = sai2::start(&settings, &date, part.as_deref());
        r.found_exe = found;
        r
    })
    .await
    .map_err(|e| e.to_string())
}

/// SAI2 に保存させる（Ctrl+S）。設定は最後に保存された記録から読む
#[tauri::command]
async fn save_sai2(app: AppHandle) -> Result<sai2::SaveResult, String> {
    let settings = saved_settings(&app);
    tauri::async_runtime::spawn_blocking(move || sai2::request_save(&settings))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn detect_sai2() -> Option<String> {
    tauri::async_runtime::spawn_blocking(sai2::detect).await.ok().flatten()
}

/// タスクトレイのアイコンがあるか（無ければ、窓を閉じたときに隠さずに終える）
#[tauri::command]
fn tray_ok(app: AppHandle) -> bool {
    app.state::<HabitState>().tray_ok.load(Ordering::SeqCst)
}

#[tauri::command]
fn set_session_running(app: AppHandle, on: bool) {
    app.state::<HabitState>().session_running.store(on, Ordering::SeqCst);
}

/// 設定画面の「試しに出す」
#[tauri::command]
async fn reminder_preview(app: AppHandle) -> Result<(), String> {
    habit::open_reminder(&app, true)
}

#[tauri::command]
async fn reminder_action(app: AppHandle, kind: String, mood: Option<u8>) -> Result<(), String> {
    habit::reminder_action(&app, &kind, mood.unwrap_or(0))
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<bool, String> {
    let al = app.autolaunch();
    if on { al.enable() } else { al.disable() }.map_err(|e| format!("自動起動を切り替えられませんでした: {e}"))?;
    al.is_enabled().map_err(|e| e.to_string())
}

/// 保存を済ませた画面側から呼ばれて、アプリを終える
#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Ctrl+Alt+Shift+O：クリック透過の切り替え／Ctrl+Alt+Shift+H：お手本窓を隠す・出す
fn shortcuts() -> (Shortcut, Shortcut) {
    let m = Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT);
    (Shortcut::new(m, Code::KeyO), Shortcut::new(m, Code::KeyH))
}

fn main() {
    let (sc_through, sc_hide) = shortcuts();
    tauri::Builder::default()
        // 2つ目を起動したら、新しく開かずに今の窓を前に出す（記録の上書き合いを防ぐ）
        // （タスクトレイで待機中でも、窓を出す）
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| habit::show_main(app)))
        // PC の起動時に --autostart 付きで立ち上げ、メイン窓は出さずにトレイでお知らせの時刻を待つ
        .plugin(tauri_plugin_autostart::Builder::new().args([habit::AUTOSTART_ARG]).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // ショートカットはここでは登録しない（他のアプリが使っていると起動に失敗するため）。
        // setup で登録し、失敗したら理由を覚えておく。
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &sc_through {
                        reference::toggle_through(app);
                    } else if shortcut == &sc_hide {
                        reference::toggle_visible(app);
                    }
                })
                .build(),
        )
        .manage(WatchState::default())
        .manage(RefState::default())
        .manage(HabitState::default())
        .setup(move |app| {
            let tray_ok = habit::setup_tray(app.handle()).is_ok();
            app.state::<HabitState>().tray_ok.store(tray_ok, Ordering::SeqCst);
            // メイン窓は隠した状態で作られる。自動起動のとき以外は出す
            // （トレイのアイコンを作れなかったときは、見えなくならないよう自動起動でも出す）
            // 前回の画面・位置に戻してから出す（液タブとは別の画面に置いて使う前提）
            winpos::restore(app.handle());
            if !tray_ok || !std::env::args().any(|a| a == habit::AUTOSTART_ARG) {
                habit::show_main(app.handle());
            }
            habit::load_marks(app.handle());
            habit::spawn_watcher(app.handle().clone());

            let mut failed = Vec::new();
            for (sc, name) in [(sc_through, "Ctrl+Alt+Shift+O"), (sc_hide, "Ctrl+Alt+Shift+H")] {
                if let Err(e) = app.global_shortcut().register(sc) {
                    failed.push(format!("{name}（{e}）"));
                }
            }
            if !failed.is_empty() {
                *app.state::<RefState>().shortcut_error.lock().unwrap() = Some(format!(
                    "ショートカット {} を登録できませんでした。ほかのアプリが使っている可能性があります。",
                    failed.join("、")
                ));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                let app = window.app_handle();
                match window.label() {
                    reference::LABEL => reference::on_closed(app),
                    // メイン窓を閉じたらお手本窓とお知らせの窓も閉じて、アプリを終える
                    // （トレイで待機するときは、画面側が閉じる代わりに隠すので、ここには来ない）
                    "main" => {
                        for label in [reference::LABEL, habit::REMINDER] {
                            if let Some(w) = app.get_webview_window(label) {
                                let _ = w.destroy();
                            }
                        }
                        app.exit(0);
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            set_watch_dir,
            scan_artworks,
            scan_papers,
            write_phone_note,
            open_reference,
            allow_model,
            take_pending_open,
            set_click_through,
            get_click_through,
            shortcut_status,
            allow_asset_file,
            scan_folder,
            read_image,
            start_drawing,
            create_piece,
            open_piece,
            piece_cards,
            plan_relocate,
            run_relocate,
            save_sai2,
            detect_sai2,
            set_session_running,
            tray_ok,
            reminder_preview,
            reminder_action,
            get_autostart,
            set_autostart,
            save_main_geom,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("アプリの起動に失敗しました");
}
