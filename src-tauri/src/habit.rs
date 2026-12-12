//! 続けるための仕組み：決めた時刻のお知らせ（小窓）・タスクトレイ・自動起動。
//!
//! 記録は画面側（main.js）が持っていて、保存のたびに Rust を通る。その写しをここで覚えておき、
//! 「今日はもう描いたか」「お知らせの時刻」をそこから判断する。
//! お知らせは OS の通知ではなく、自前の小窓にする（ボタンを押してそのまま始められるように）。

use crate::state::{AppState, DayRecord, Settings};
use chrono::{DateTime, Local, NaiveTime};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

pub const REMINDER: &str = "reminder";
/// 「あとで」で次に出すまでの分数
pub const SNOOZE_MIN: i64 = 10;
/// 自動起動のときに付ける引数（このときはメイン窓を出さずにトレイで待つ）
pub const AUTOSTART_ARG: &str = "--autostart";

#[derive(Default)]
pub struct HabitState {
    /// 画面側から最後に受け取った記録
    pub state: Mutex<Option<AppState>>,
    /// タイマーが動いている（このあいだはお知らせしない。一時停止中は数えない）
    pub session_running: AtomicBool,
    /// タスクトレイのアイコンを作れた（作れなければ、窓を隠さない）
    pub tray_ok: AtomicBool,
    /// お知らせを出した日（"YYYY-MM-DD"）。再起動しても覚えておくよう reminder.json にも書く
    fired: Mutex<Option<String>>,
    /// 「あとで」を押したときの、次に出す時刻
    snooze_until: Mutex<Option<DateTime<Local>>>,
    /// 小窓を作っている最中（見張りと「試しに出す」が同時に作らないように）
    opening: Mutex<()>,
    /// 今出ている小窓を出した日（日付が変わったら閉じて、その日の分を出し直す）
    shown_for: Mutex<Option<String>>,
}

/// reminder.json：お知らせを出した日と「あとで」の時刻（再起動しても同じ日に出し直さないため）
#[derive(Serialize, serde::Deserialize, Default)]
struct Marks {
    fired: Option<String>,
    snooze_until: Option<String>,
}

fn marks_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("reminder.json"))
}

/// 起動時に、前回お知らせを出した日を読み込む
pub fn load_marks(app: &AppHandle) {
    let Some(m) = marks_path(app)
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice::<Marks>(&b).ok())
    else {
        return;
    };
    let hs = app.state::<HabitState>();
    *hs.fired.lock().unwrap() = m.fired;
    *hs.snooze_until.lock().unwrap() = m
        .snooze_until
        .and_then(|t| DateTime::parse_from_rfc3339(&t).ok())
        .map(|t| t.with_timezone(&Local));
}

/// お知らせを出した日と「あとで」の時刻を変えて、ファイルにも書く
fn set_marks(app: &AppHandle, fired: Option<String>, snooze: Option<DateTime<Local>>) {
    let hs = app.state::<HabitState>();
    *hs.fired.lock().unwrap() = fired.clone();
    *hs.snooze_until.lock().unwrap() = snooze;
    let m = Marks { fired, snooze_until: snooze.map(|t| t.to_rfc3339()) };
    if let (Some(p), Ok(text)) = (marks_path(app), serde_json::to_vec(&m)) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(p, text);
    }
}

pub fn today_key(now: &DateTime<Local>) -> String {
    now.format("%Y-%m-%d").to_string()
}

fn parse_hhmm(s: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(s.trim(), "%H:%M").ok()
}

/// 今お知らせを出すべきか（純粋な判断。テストしやすいように分けてある）
fn due(
    now: &DateTime<Local>,
    s: &Settings,
    day: Option<&DayRecord>,
    fired_today: bool,
    snooze: Option<DateTime<Local>>,
    running: bool,
) -> bool {
    if !s.reminder_on || running || day.is_some_and(DayRecord::settled) {
        return false;
    }
    let Some(t) = parse_hhmm(&s.reminder_time) else { return false };
    if now.time() < t {
        return false;
    }
    if !fired_today {
        return true;
    }
    matches!(snooze, Some(u) if *now >= u)
}

/// 画面側が読み込んだ・保存した記録を覚える
pub fn remember_state(app: &AppHandle, s: &AppState) {
    *app.state::<HabitState>().state.lock().unwrap() = Some(s.clone());
}

/// お知らせの時刻を見張る（15秒ごと）
pub fn spawn_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(15));
        check(&app);
    });
}

fn check(app: &AppHandle) {
    let hs = app.state::<HabitState>();
    let now = Local::now();
    let key = today_key(&now);
    // 出したままの小窓は、日付が変わっていたら閉じる（次の見張りで、その日の分を出し直す）
    if let Some(w) = app.get_webview_window(REMINDER) {
        if hs.shown_for.lock().unwrap().as_deref() != Some(key.as_str()) {
            let _ = w.close();
        }
        return;
    }
    let is_due = {
        let guard = hs.state.lock().unwrap();
        let Some(st) = guard.as_ref() else { return };
        let fired_today = hs.fired.lock().unwrap().as_deref() == Some(key.as_str());
        let snooze = *hs.snooze_until.lock().unwrap();
        due(&now, &st.settings, st.days.get(&key), fired_today, snooze, hs.session_running.load(Ordering::SeqCst))
    };
    if !is_due {
        return;
    }
    // メイン窓を前に出して使っている最中なら、離れるまで待つ
    if let Some(main) = app.get_webview_window("main") {
        if main.is_visible().unwrap_or(false) && main.is_focused().unwrap_or(false) {
            return;
        }
    }
    // 出せたときだけ「出した」と覚える（失敗したら次の見張りでもう一度）
    if open_reminder(app, false).is_ok() {
        set_marks(app, Some(key), None);
    }
}

/// 小窓に出す内容
#[derive(Serialize, Default)]
struct ReminderInfo {
    time: String,
    cue: String,
    next: String,
    mood_n: usize,
    mood_before: f64,
    mood_after: f64,
    min_minutes: u32,
    preview: bool,
}

fn reminder_info(st: &AppState, today: &str) -> ReminderInfo {
    let next = st
        .days
        .iter()
        .rev()
        .filter(|(k, _)| k.as_str() < today)
        .map(|(_, d)| d.next.trim())
        .find(|n| !n.is_empty())
        .unwrap_or("")
        .to_string();
    let pairs: Vec<_> = st
        .days
        .values()
        .filter(|d| d.mood_before > 0 && d.mood_after > 0)
        .map(|d| (d.mood_before as f64, d.mood_after as f64))
        .collect();
    let n = pairs.len();
    let avg = |f: fn(&(f64, f64)) -> f64| if n == 0 { 0.0 } else { pairs.iter().map(f).sum::<f64>() / n as f64 };
    ReminderInfo {
        time: st.settings.reminder_time.clone(),
        cue: st.settings.reminder_cue.trim().to_string(),
        next,
        mood_n: n,
        mood_before: avg(|p| p.0),
        mood_after: avg(|p| p.1),
        min_minutes: st.settings.min_minutes.clamp(1, 30),
        preview: false,
    }
}

/// お知らせの小窓を、メインの画面の右下に出す（フォーカスは奪わない）
pub fn open_reminder(app: &AppHandle, preview: bool) -> Result<(), String> {
    let hs = app.state::<HabitState>();
    let _opening = hs.opening.lock().unwrap();
    if let Some(w) = app.get_webview_window(REMINDER) {
        let _ = w.show();
        return Ok(());
    }
    let mut info = {
        let guard = hs.state.lock().unwrap();
        guard.as_ref().map(|st| reminder_info(st, &today_key(&Local::now()))).unwrap_or_default()
    };
    info.preview = preview;
    let json = serde_json::to_string(&info).map_err(|e| e.to_string())?;
    let (w, h) = (380.0, 250.0);
    let margin = 24.0;
    let monitor = app.primary_monitor().ok().flatten();
    let mut b = WebviewWindowBuilder::new(app, REMINDER, WebviewUrl::App("reminder.html".into()))
        .title("お絵描きの時間")
        .inner_size(w, h)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .initialization_script(format!("window.__REMINDER__ = {json};"));
    let mut exact = None;
    if let Some(m) = &monitor {
        let wa = m.work_area();
        let sc = m.scale_factor();
        let x = wa.position.x as f64 + wa.size.width as f64 - (w + margin) * sc;
        let y = wa.position.y as f64 + wa.size.height as f64 - (h + margin) * sc;
        b = b.position(x / sc, y / sc);
        exact = Some(PhysicalPosition::new(x as i32, y as i32));
    } else {
        b = b.center();
    }
    let win = b.build().map_err(|e| format!("お知らせの窓を開けませんでした: {e}"))?;
    *hs.shown_for.lock().unwrap() = Some(today_key(&Local::now()));
    // 作るときの位置は論理座標なので、物理座標で合わせ直す（フォーカスは移らない）
    if let Some(p) = exact {
        let _ = win.set_position(p);
    }
    Ok(())
}

fn close_reminder(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(REMINDER) {
        let _ = w.close();
    }
}

/// メイン窓を出して前に持ってくる
pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// 小窓のボタン。
/// start … メイン窓を出して練習を始める（mood＝始める前の気分。0 は未記録）
/// snooze … 10分後にもう一度出す／rest … 今日は休む／dismiss … 閉じる（今日はもう出さない）
pub fn reminder_action(app: &AppHandle, kind: &str, mood: u8) -> Result<(), String> {
    let now = Local::now();
    let today = Some(today_key(&now));
    match kind {
        "start" => {
            set_marks(app, today, None);
            close_reminder(app);
            show_main(app);
            app.emit_to("main", "habit:start", serde_json::json!({ "mood": mood.min(5) }))
                .map_err(|e| e.to_string())?;
        }
        "snooze" => {
            set_marks(app, today, Some(now + chrono::Duration::minutes(SNOOZE_MIN)));
            close_reminder(app);
        }
        "rest" => {
            set_marks(app, today, None);
            close_reminder(app);
            app.emit_to("main", "habit:rest", ()).map_err(|e| e.to_string())?;
        }
        "dismiss" => {
            set_marks(app, today, None);
            close_reminder(app);
        }
        other => return Err(format!("不明な操作: {other}")),
    }
    Ok(())
}

/// 終了。画面側に保存を済ませてもらってから終える（応えが無くても3秒後には終える）
pub fn request_quit(app: &AppHandle) {
    if app.emit_to("main", "app:quit", ()).is_err() {
        app.exit(0);
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        app.exit(0);
    });
}

/// タスクトレイのアイコン。左クリックで開く、右クリックで「開く／終了」
pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "開く", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "終了", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut b = TrayIconBuilder::with_id("main")
        .tooltip("お絵描き練習帳")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "open" => show_main(app),
            "quit" => request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn at(h: u32, m: u32) -> DateTime<Local> {
        Local.with_ymd_and_hms(2026, 12, 12, h, m, 0).unwrap()
    }
    fn on() -> Settings {
        Settings { reminder_on: true, reminder_time: "21:00".into(), ..Default::default() }
    }

    #[test]
    fn fires_after_time_until_settled() {
        let s = on();
        assert!(!due(&at(20, 59), &s, None, false, None, false));
        assert!(due(&at(21, 0), &s, None, false, None, false));
        assert!(due(&at(23, 30), &s, None, false, None, false)); // 遅れて起動しても出す
        // 描いた日・休み券の日・タイマー中・オフのときは出さない
        let drew = DayRecord { ok: true, ..Default::default() };
        assert!(!due(&at(21, 0), &s, Some(&drew), false, None, false));
        let rest = DayRecord { rest: true, ..Default::default() };
        assert!(!due(&at(21, 0), &s, Some(&rest), false, None, false));
        assert!(!due(&at(21, 0), &s, None, false, None, true));
        assert!(!due(&at(21, 0), &Settings::default(), None, false, None, false));
        // 時刻が壊れていたら出さない
        let bad = Settings { reminder_time: "夜".into(), ..on() };
        assert!(!due(&at(21, 0), &bad, None, false, None, false));
    }

    #[test]
    fn once_a_day_unless_snoozed() {
        let s = on();
        assert!(!due(&at(21, 5), &s, None, true, None, false));
        assert!(!due(&at(21, 5), &s, None, true, Some(at(21, 10)), false));
        assert!(due(&at(21, 10), &s, None, true, Some(at(21, 10)), false));
    }

    #[test]
    fn info_uses_latest_next_before_today_and_mood_average() {
        let mut st = AppState::default();
        st.settings.reminder_cue = " 夕食のあと ".into();
        st.days.insert("2026-12-10".into(), DayRecord { next: "箱".into(), mood_before: 2, mood_after: 4, ..Default::default() });
        st.days.insert("2026-12-11".into(), DayRecord { next: "顔".into(), mood_before: 1, mood_after: 3, ..Default::default() });
        st.days.insert("2026-12-12".into(), DayRecord { next: "今日".into(), mood_before: 3, ..Default::default() });
        let i = reminder_info(&st, "2026-12-12");
        assert_eq!(i.next, "顔");
        assert_eq!(i.cue, "夕食のあと");
        assert_eq!(i.mood_n, 2);
        assert!((i.mood_before - 1.5).abs() < 1e-9 && (i.mood_after - 3.5).abs() < 1e-9);
    }
}
