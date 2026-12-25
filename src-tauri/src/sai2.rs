//! 「始める」で SAI2 を開く。
//!
//! SAI2 はインストール不要の版が多く、.sai2 の関連付けが無いこともあるので、
//! 実行ファイル（sai2.exe）の場所を設定してもらい、それを直接起動する。
//! 練習用キャンバスのひな形が設定されていれば、その日の分をコピーして開く
//! （同じフォルダに oekaki_YYYY-MM-DD.sai2。同じ日は同じファイルを開く）。
//! ひな形が無ければ、白紙のキャンバス（PSD・レイヤー2枚）をその日の分だけ作って開く
//! （作る場所は設定の canvas_dir。無ければ ピクチャ\お絵描き練習）。

use crate::state::Settings;
use serde::Serialize;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// 「始める」が続けて押されても、SAI2 を二重に起動しないよう1つずつ処理する
static START_LOCK: Mutex<()> = Mutex::new(());

/// このアプリが SAI2 で開いたキャンバス（SAI2 のプロセス番号, ファイル）。
/// 同じ SAI2 で同じキャンバスを二重に開かないために覚えておく
static OPENED: Mutex<Vec<(u32, PathBuf)>> = Mutex::new(Vec::new());

/// メニューの項目（チェックリストの key）ごとのキャンバスの名前
pub fn part_label(part: &str) -> Option<&'static str> {
    match part {
        "warmup" => Some("ウォームアップ"),
        "drill" => Some("課題"),
        "free" => Some("自由描き"),
        _ => None,
    }
}

/// キャンバスのファイル名（拡張子なし）：oekaki_日付 か oekaki_日付_項目
fn canvas_stem(date: &str, part: Option<&str>) -> String {
    match part.and_then(part_label) {
        Some(l) => format!("oekaki_{date}_{l}"),
        None => format!("oekaki_{date}"),
    }
}

#[derive(Serialize, Debug, Default)]
pub struct StartResult {
    /// 新しく起動した
    pub launched: bool,
    /// もう起動していた
    pub running: bool,
    /// もう起動していたので前に出した
    pub focused: bool,
    /// 開いたキャンバス
    pub file: Option<String>,
    /// 知らせたいこと（場所が未設定・コピーに失敗した等）
    pub notes: Vec<String>,
    /// 白紙のキャンバスを新しく作った
    pub created: bool,
    /// キャンバスを作ったフォルダ（作品の画面で見るフォルダの候補）
    pub canvas_dir: Option<String>,
    /// SAI2 の場所を自動で見つけた（設定に覚える）
    pub found_exe: Option<String>,
    /// もう起動していた SAI2 で、このキャンバスを開いた
    pub opened: bool,
    /// このキャンバスは、もうこの SAI2 で開いてある（前に出しただけ）
    pub already_open: bool,
}

/// 白紙のキャンバスを置く既定のフォルダ（ピクチャ\お絵描き練習）
pub fn default_canvas_dir() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join("Pictures").join("お絵描き練習"))
}

/// キャンバス・作品を作るフォルダ。自分で決めたフォルダが見つからないときは、作らずに知らせる
/// （ドライブの G: や H: が入れ替わったときに、別のアカウントに同じ名前のフォルダを作ってしまわないように）
pub fn canvas_dir(settings: &Settings) -> Result<PathBuf, String> {
    match non_empty(&settings.canvas_dir).map(PathBuf::from) {
        Some(d) if d.is_dir() => Ok(d),
        Some(d) => Err(format!("キャンバスを作るフォルダが見つかりません：{}　Google ドライブや外付けのドライブがつながっているか確かめてください", d.display())),
        None => default_canvas_dir().ok_or_else(|| "作品を置くフォルダが分かりません".into()),
    }
}

/// その日の白紙のキャンバスを用意する。
/// 同じ日の .sai2（SAI2 で名前を付けて保存した分）があればそれを、.psd があればそれを開く。
/// 無ければ白紙の PSD を作る。戻り値は (開くファイル, 新しく作ったか)
pub fn prepare_blank(dir: &Path, size: &str, date: &str, part: Option<&str>) -> Result<(PathBuf, bool), String> {
    fs::create_dir_all(dir).map_err(|e| format!("キャンバスのフォルダを作れませんでした（{e}）"))?;
    let stem = canvas_stem(date, part);
    let sai2 = dir.join(format!("{stem}.sai2"));
    if sai2.is_file() {
        return Ok((sai2, false));
    }
    let psd = dir.join(format!("{stem}.psd"));
    let (w, h, dpi) = crate::psd::size_of(size);
    match fs::OpenOptions::new().write(true).create_new(true).open(&psd) {
        Ok(mut out) => {
            use std::io::Write;
            if let Err(e) = out.write_all(&crate::psd::blank(w, h, dpi)) {
                drop(out);
                let _ = fs::remove_file(&psd);
                return Err(format!("キャンバスを作れませんでした（{e}）"));
            }
            Ok((psd, true))
        }
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok((psd, false)),
        Err(e) => Err(format!("キャンバスを作れませんでした（{e}）")),
    }
}

/// ひな形から、その日のキャンバスのパス（同じフォルダの oekaki_YYYY-MM-DD[_項目].拡張子）
pub fn dated_canvas(template: &Path, date: &str, part: Option<&str>) -> Option<PathBuf> {
    let dir = template.parent()?;
    let ext = template.extension().and_then(|e| e.to_str()).unwrap_or("sai2");
    Some(dir.join(format!("{}.{ext}", canvas_stem(date, part))))
}

/// その日のキャンバスを用意する（無ければひな形をコピー、あればそのまま使う）
fn prepare_canvas(template: &str, date: &str, part: Option<&str>) -> Result<PathBuf, String> {
    let t = Path::new(template);
    if !t.is_file() {
        return Err(format!("練習用キャンバスのひな形が見つかりません：{template}"));
    }
    let dest = dated_canvas(t, date, part).ok_or("ひな形のフォルダが分かりません")?;
    if dest == t {
        return Ok(dest);
    }
    // 無いときだけ作る（create_new）。もうあれば、その日に描いた分なので触らない
    let err = |e: io::Error| format!("その日のキャンバスを作れませんでした（{e}）");
    match fs::OpenOptions::new().write(true).create_new(true).open(&dest) {
        Ok(mut out) => {
            let copied = fs::File::open(t).and_then(|mut src| io::copy(&mut src, &mut out));
            if let Err(e) = copied {
                drop(out);
                let _ = fs::remove_file(&dest);
                return Err(err(e));
            }
        }
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(err(e)),
    }
    Ok(dest)
}

fn non_empty(s: &Option<String>) -> Option<&str> {
    s.as_deref().map(str::trim).filter(|p| !p.is_empty())
}

/// SAI2 を開いて、その日のキャンバスを開く。
/// part … メニューの項目（warmup / drill / free）。項目ごとのキャンバスにする設定なら、項目ごとに別のファイル。
/// SAI2 がもう起動しているとき：項目のキャンバスなら、まだこの SAI2 で開いていなければ開く（開いてあれば前に出すだけ）。
/// 項目が無ければ、前に出すだけ（作業中の絵を邪魔しないため）
pub fn start(settings: &Settings, date: &str, part: Option<&str>) -> StartResult {
    let _one_at_a_time = START_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut r = StartResult::default();
    let exe = non_empty(&settings.sai2_exe);
    let Some(exe) = exe else {
        r.notes.push("設定で SAI2 の場所を選ぶと、「始める」で SAI2 も開きます。".into());
        return r;
    };
    let exe_path = Path::new(exe);
    let exe_name = exe_path.file_name().and_then(|n| n.to_str()).unwrap_or("sai2.exe");
    let part = if settings.canvas_per_item { part.filter(|p| part_label(p).is_some()) } else { None };

    let running = win::find_process(exe_name);
    if let Some(pid) = running {
        r.running = true;
        if part.is_none() {
            r.focused = win::focus_process(pid);
            return r;
        }
    } else if !exe_path.is_file() {
        r.notes.push(format!("SAI2 が見つかりません：{exe}　設定で場所を選び直してください。"));
        return r;
    }
    let file = match non_empty(&settings.canvas_template) {
        Some(t) => match prepare_canvas(t, date, part) {
            Ok(p) => Some(p),
            Err(e) => {
                r.notes.push(e);
                None
            }
        },
        None if settings.canvas_auto => {
            match canvas_dir(settings).and_then(|d| prepare_blank(&d, &settings.canvas_size, date, part).map(|x| (x, d))) {
                Ok(((p, created), d)) => {
                    r.created = created;
                    r.canvas_dir = Some(d.to_string_lossy().into_owned());
                    Some(p)
                }
                Err(e) => {
                    r.notes.push(e);
                    None
                }
            }
        }
        None => None,
    };
    show(&mut r, exe_path, running, file, false);
    r
}

/// SAI2 が起動しているか
pub fn is_running(settings: &Settings) -> bool {
    let name = non_empty(&settings.sai2_exe).and_then(|e| Path::new(e).file_name()).and_then(|n| n.to_str());
    win::find_process(name.unwrap_or("sai2.exe")).is_some()
}

/// 作品（1つのファイル）を SAI2 で開く。もうこの SAI2 で開いてあれば前に出すだけ。
/// again … 開いてあると覚えていても、もう一度開く（SAI2 でタブを閉じたあと）
pub fn open_piece(settings: &Settings, path: &Path, again: bool) -> StartResult {
    let _one_at_a_time = START_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut r = StartResult::default();
    let Some(file) = crate::pieces::current_file(path) else {
        r.notes.push(format!("作品のファイルが見つかりません：{}", path.display()));
        return r;
    };
    let Some(exe) = non_empty(&settings.sai2_exe) else {
        r.notes.push("設定で SAI2 の場所を選ぶと、ここから SAI2 で開けます。".into());
        return r;
    };
    let exe_path = Path::new(exe);
    let running = win::find_process(exe_path.file_name().and_then(|n| n.to_str()).unwrap_or("sai2.exe"));
    r.running = running.is_some();
    if running.is_none() && !exe_path.is_file() {
        r.notes.push(format!("SAI2 が見つかりません：{exe}　設定で場所を選び直してください。"));
        return r;
    }
    show(&mut r, exe_path, running, Some(file), again);
    r
}

/// SAI2 にファイルを開かせる（起動していなければ起動する）。結果は r に書く
fn show(r: &mut StartResult, exe_path: &Path, running: Option<u32>, file: Option<PathBuf>, again: bool) {
    let mut opened = OPENED.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(pid) = running {
        // 起動中の SAI2 には、まだ開いていない項目のキャンバスだけ開かせる
        opened.retain(|(p, _)| *p == pid);
        let Some(f) = file else {
            r.focused = win::focus_process(pid);
            return;
        };
        if !again && opened.iter().any(|(_, o)| same_file(o, &f)) {
            r.already_open = true;
            r.focused = win::focus_process(pid);
            r.file = Some(f.to_string_lossy().into_owned());
            return;
        }
        match launch(exe_path, Some(&f)) {
            Ok(_) => {
                r.opened = true;
                opened.push((pid, f.clone()));
                r.file = Some(f.to_string_lossy().into_owned());
            }
            Err(e) => r.notes.push(format!("SAI2 でキャンバスを開けませんでした（{e}）")),
        }
        return;
    }
    match launch(exe_path, file.as_deref()) {
        Ok(pid) => {
            r.launched = true;
            opened.clear();
            if let Some(f) = &file {
                opened.push((pid, f.clone()));
            }
            r.file = file.map(|p| p.to_string_lossy().into_owned());
        }
        Err(e) => r.notes.push(format!("SAI2 を起動できませんでした（{e}）")),
    }
}

/// sai2.exe を起動する（ファイルを渡すと開く。起動中なら、その SAI2 で開く）。戻り値はプロセス番号
fn launch(exe: &Path, file: Option<&Path>) -> io::Result<u32> {
    let mut cmd = std::process::Command::new(exe);
    if let Some(f) = file {
        cmd.arg(f);
    }
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir);
    }
    cmd.spawn().map(|c| c.id())
}

fn same_file(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct SaveResult {
    /// SAI2 に Ctrl+S を送った
    pub saved: bool,
    /// 送らなかったわけ：not_set / not_running / no_window / other_app（ほかのアプリを使っている）/
    /// other_doc（今日のキャンバスではない絵を開いている）/ focus_failed
    pub reason: String,
}

/// SAI2 の窓の名前から、Ctrl+S を送ってよいか決める。
/// 今日のキャンバス（oekaki_…）なら送る。ほかのファイル名が見えていれば送らない
/// （ユーザーが別の絵を開いているときに、勝手に上書き保存しないため）。名前が分からなければ送る
pub fn title_allows_save(title: &str) -> bool {
    let t = title.to_lowercase();
    if t.contains("oekaki_") {
        return true;
    }
    ![".sai2", ".sai", ".psd", ".png", ".jpg", ".jpeg", ".bmp", ".tga", ".webp"].iter().any(|e| t.contains(e))
}

/// SAI2 に保存させる（Ctrl+S を送る）。描いているところ（SAI2 が手前）か、このアプリが手前のときだけ。
/// このアプリが手前だったときは、送ったあとにこのアプリを手前に戻す
pub fn request_save(settings: &Settings) -> SaveResult {
    let Some(exe) = non_empty(&settings.sai2_exe) else {
        return SaveResult { saved: false, reason: "not_set".into() };
    };
    let exe_name = Path::new(exe).file_name().and_then(|n| n.to_str()).unwrap_or("sai2.exe");
    let Some(pid) = win::find_process(exe_name) else {
        return SaveResult { saved: false, reason: "not_running".into() };
    };
    match win::send_save(pid, title_allows_save) {
        Ok(()) => SaveResult { saved: true, reason: String::new() },
        Err(reason) => SaveResult { saved: false, reason: reason.into() },
    }
}

/// よくある場所から sai2.exe を探す。いくつかあれば、更新日時が新しいもの。
/// （C:\Tools\sai2-…\sai2.exe のように、名前に「sai」を含むフォルダの中を見る）
pub fn detect() -> Option<String> {
    let mut roots: Vec<PathBuf> = Vec::new();
    for drive in ["C:\\", "D:\\"] {
        roots.push(drive.into());
        roots.push(Path::new(drive).join("Tools"));
    }
    for var in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        if let Some(v) = std::env::var_os(var) {
            roots.push(v.into());
        }
    }
    if let Some(home) = std::env::var_os("USERPROFILE") {
        let h = PathBuf::from(home);
        for sub in ["", "Desktop", "Documents", "Downloads", "Tools", "AppData\\Local\\Programs"] {
            roots.push(h.join(sub));
        }
    }
    let mut found: Vec<PathBuf> = Vec::new();
    for root in roots {
        candidates_in(&root, &mut found);
    }
    found
        .into_iter()
        .max_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok())
        .map(|p| p.to_string_lossy().into_owned())
}

fn candidates_in(root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(root) else { return };
    for e in rd.flatten() {
        if !e.file_name().to_string_lossy().to_lowercase().contains("sai") {
            continue;
        }
        let p = e.path();
        if !p.is_dir() {
            continue;
        }
        let exe = p.join("sai2.exe");
        if exe.is_file() {
            out.push(exe);
            continue;
        }
        // 展開したフォルダの中にもう1段フォルダがある場合
        if let Ok(rd2) = fs::read_dir(&p) {
            for e2 in rd2.flatten() {
                let exe = e2.path().join("sai2.exe");
                if exe.is_file() {
                    out.push(exe);
                }
            }
        }
    }
}

#[cfg(windows)]
mod win {
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, INVALID_HANDLE_VALUE, LPARAM};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL, VK_MENU,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindow, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindowAsync, GW_OWNER, SW_RESTORE,
    };

    /// 実行ファイル名（大文字小文字は区別しない）で動いているプロセスを探す
    pub fn find_process(exe_name: &str) -> Option<u32> {
        let want = exe_name.to_lowercase();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return None;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut found = None;
            let mut ok = Process32FirstW(snap, &mut e);
            while ok != 0 {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                if String::from_utf16_lossy(&e.szExeFile[..len]).to_lowercase() == want {
                    found = Some(e.th32ProcessID);
                    break;
                }
                ok = Process32NextW(snap, &mut e);
            }
            CloseHandle(snap);
            found
        }
    }

    struct Search {
        pid: u32,
        hwnd: HWND,
    }

    unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let s = &mut *(lparam as *mut Search);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        // 見えていて、持ち主のいない（＝メインの）名前付きの窓
        if pid == s.pid
            && IsWindowVisible(hwnd) != 0
            && GetWindow(hwnd, GW_OWNER).is_null()
            && GetWindowTextLengthW(hwnd) > 0
        {
            s.hwnd = hwnd;
            return 0; // 見つかったので終わり
        }
        1
    }

    fn main_window(pid: u32) -> HWND {
        let mut s = Search { pid, hwnd: std::ptr::null_mut() };
        unsafe {
            EnumWindows(Some(each), &mut s as *mut Search as LPARAM);
        }
        s.hwnd
    }
    fn pid_of(hwnd: HWND) -> u32 {
        let mut pid = 0u32;
        if !hwnd.is_null() {
            unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        }
        pid
    }
    fn title_of(hwnd: HWND) -> String {
        let mut buf = [0u16; 512];
        let n = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }
    fn key(vk: u16, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 },
            },
        }
    }
    fn send(keys: &[INPUT]) {
        unsafe { SendInput(keys.len() as u32, keys.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    }

    /// SAI2（pid）に Ctrl+S を送る。allow … 窓の名前を見て、送ってよいか
    pub fn send_save(pid: u32, allow: fn(&str) -> bool) -> Result<(), &'static str> {
        let hwnd = main_window(pid);
        if hwnd.is_null() {
            return Err("no_window");
        }
        if !allow(&title_of(hwnd)) {
            return Err("other_doc");
        }
        let fg = unsafe { GetForegroundWindow() };
        let fg_pid = pid_of(fg);
        let ours = unsafe { GetCurrentProcessId() };
        let mut back: HWND = std::ptr::null_mut();
        if fg_pid != pid {
            // ほかのアプリを使っているときは、手前を奪わない
            if fg_pid != ours {
                return Err("other_app");
            }
            back = fg;
            unsafe {
                if IsIconic(hwnd) != 0 {
                    ShowWindowAsync(hwnd, SW_RESTORE);
                }
                SetForegroundWindow(hwnd);
            }
            let mut ok = false;
            for _ in 0..15 {
                std::thread::sleep(std::time::Duration::from_millis(20));
                if pid_of(unsafe { GetForegroundWindow() }) == pid {
                    ok = true;
                    break;
                }
            }
            if !ok {
                return Err("focus_failed");
            }
        }
        let s = b'S' as u16;
        send(&[key(VK_CONTROL, false), key(s, false), key(s, true), key(VK_CONTROL, true)]);
        if !back.is_null() {
            // SAI2 が受け取ってから、このアプリを手前に戻す（Alt を一度押すと、手前に戻すのを許される）
            std::thread::sleep(std::time::Duration::from_millis(350));
            send(&[key(VK_MENU, false), key(VK_MENU, true)]);
            unsafe { SetForegroundWindow(back) };
        }
        Ok(())
    }

    /// そのプロセスのメインの窓を前に出す（最小化されていれば元に戻す）
    pub fn focus_process(pid: u32) -> bool {
        let mut s = Search { pid, hwnd: std::ptr::null_mut() };
        unsafe {
            EnumWindows(Some(each), &mut s as *mut Search as LPARAM);
            if s.hwnd.is_null() {
                return false;
            }
            // 相手が固まっていても待たされないよう、非同期で元に戻す
            if IsIconic(s.hwnd) != 0 {
                ShowWindowAsync(s.hwnd, SW_RESTORE);
            }
            SetForegroundWindow(s.hwnd) != 0
        }
    }
}

#[cfg(not(windows))]
mod win {
    pub fn find_process(_exe_name: &str) -> Option<u32> {
        None
    }
    pub fn focus_process(_pid: u32) -> bool {
        false
    }
    pub fn send_save(_pid: u32, _allow: fn(&str) -> bool) -> Result<(), &'static str> {
        Err("no_window")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dated_canvas_keeps_folder_and_extension() {
        let p = dated_canvas(Path::new(r"C:\絵\ひな形.sai2"), "2026-12-12", None).unwrap();
        assert_eq!(p, PathBuf::from(r"C:\絵\oekaki_2026-12-12.sai2"));
        let p = dated_canvas(Path::new(r"C:\絵\template.psd"), "2026-01-05", None).unwrap();
        assert_eq!(p, PathBuf::from(r"C:\絵\oekaki_2026-01-05.psd"));
    }

    #[test]
    fn canvas_is_copied_once_per_day() {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-canvas-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let t = d.join("template.sai2");
        fs::write(&t, b"blank").unwrap();
        let a = prepare_canvas(t.to_str().unwrap(), "2026-12-12", None).unwrap();
        assert_eq!(fs::read(&a).unwrap(), b"blank");
        // その日に描いた分は、もう一度「始める」を押しても上書きしない
        fs::write(&a, b"drawn").unwrap();
        let b = prepare_canvas(t.to_str().unwrap(), "2026-12-12", None).unwrap();
        assert_eq!(a, b);
        assert_eq!(fs::read(&b).unwrap(), b"drawn");
        // 項目ごとのキャンバスは、項目ごとに別のファイル（ひな形と同じ拡張子）
        let c = prepare_canvas(t.to_str().unwrap(), "2026-12-12", Some("drill")).unwrap();
        assert_eq!(c, d.join("oekaki_2026-12-12_課題.sai2"));
        assert_eq!(fs::read(&c).unwrap(), b"blank");
        assert!(prepare_canvas(d.join("none.sai2").to_str().unwrap(), "2026-12-12", None).is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn blank_canvas_is_made_once_per_day() {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-blank-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let (a, created) = prepare_blank(&d, "fhd", "2026-12-15", None).unwrap();
        assert!(created);
        assert_eq!(a, d.join("oekaki_2026-12-15.psd"));
        assert_eq!(&fs::read(&a).unwrap()[0..4], b"8BPS");
        // 描いたあと、もう一度「始める」を押しても作り直さない
        fs::write(&a, b"drawn").unwrap();
        let (b, created) = prepare_blank(&d, "fhd", "2026-12-15", None).unwrap();
        assert!(!created);
        assert_eq!(fs::read(&b).unwrap(), b"drawn");
        // SAI2 形式で保存し直していれば、そちらを開く
        fs::write(d.join("oekaki_2026-12-15.sai2"), b"sai2").unwrap();
        assert_eq!(prepare_blank(&d, "fhd", "2026-12-15", None).unwrap(), (d.join("oekaki_2026-12-15.sai2"), false));
        // 項目ごと：ウォームアップ・課題・自由描きは別のファイル。知らない項目は1日1枚の名前
        for (part, name) in [("warmup", "ウォームアップ"), ("drill", "課題"), ("free", "自由描き")] {
            let (p, created) = prepare_blank(&d, "fhd", "2026-12-15", Some(part)).unwrap();
            assert_eq!(p, d.join(format!("oekaki_2026-12-15_{name}.psd")));
            assert!(created);
            assert!(crate::psd::decode(&fs::read(&p).unwrap()).unwrap().is_blank());
            assert_eq!(prepare_blank(&d, "fhd", "2026-12-15", Some(part)).unwrap(), (p, false));
        }
        assert_eq!(prepare_blank(&d, "fhd", "2026-12-15", Some("other")).unwrap().0, d.join("oekaki_2026-12-15.sai2"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn saves_only_todays_canvas_or_unknown_title() {
        assert!(title_allows_save("PaintTool SAI Ver.2 - oekaki_2026-12-16.psd"));
        assert!(title_allows_save("PaintTool SAI Ver.2 (64bit)"));
        assert!(!title_allows_save("PaintTool SAI Ver.2 - 依頼の絵.sai2"));
        assert!(!title_allows_save("PaintTool SAI2 - illust.PSD"));
        // 場所が未設定なら何もしない
        assert_eq!(request_save(&Settings::default()).reason, "not_set");
    }

    #[test]
    fn piece_without_file_or_exe_is_not_opened() {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-open-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let f = d.join("oekaki_作品_x.psd");
        let r = open_piece(&Settings::default(), &f, false);
        assert!(r.file.is_none() && r.notes[0].contains("見つかりません"));
        fs::write(&f, b"x").unwrap();
        let r = open_piece(&Settings::default(), &f, false);
        assert!(!r.launched && !r.opened && r.notes.len() == 1);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn no_exe_means_no_launch() {
        let r = start(&Settings::default(), "2026-12-12", Some("drill"));
        assert!(!r.launched && !r.running);
        assert_eq!(r.notes.len(), 1);
    }

    #[test]
    fn finds_sai2_in_named_subfolder() {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-detect-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("sai2-Alpha-20261019-64bit-ja")).unwrap();
        fs::create_dir_all(d.join("other")).unwrap();
        fs::write(d.join("sai2-Alpha-20261019-64bit-ja").join("sai2.exe"), b"").unwrap();
        fs::write(d.join("other").join("sai2.exe"), b"").unwrap();
        let mut out = Vec::new();
        candidates_in(&d, &mut out);
        assert_eq!(out, vec![d.join("sai2-Alpha-20261019-64bit-ja").join("sai2.exe")]);
        let _ = fs::remove_dir_all(&d);
    }
}
