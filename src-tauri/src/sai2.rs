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
}

/// 白紙のキャンバスを置く既定のフォルダ（ピクチャ\お絵描き練習）
pub fn default_canvas_dir() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join("Pictures").join("お絵描き練習"))
}

/// その日の白紙のキャンバスを用意する。
/// 同じ日の .sai2（SAI2 で名前を付けて保存した分）があればそれを、.psd があればそれを開く。
/// 無ければ白紙の PSD を作る。戻り値は (開くファイル, 新しく作ったか)
pub fn prepare_blank(dir: &Path, size: &str, date: &str) -> Result<(PathBuf, bool), String> {
    fs::create_dir_all(dir).map_err(|e| format!("キャンバスのフォルダを作れませんでした（{e}）"))?;
    let sai2 = dir.join(format!("oekaki_{date}.sai2"));
    if sai2.is_file() {
        return Ok((sai2, false));
    }
    let psd = dir.join(format!("oekaki_{date}.psd"));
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

/// ひな形から、その日のキャンバスのパス（同じフォルダの oekaki_YYYY-MM-DD.拡張子）
pub fn dated_canvas(template: &Path, date: &str) -> Option<PathBuf> {
    let dir = template.parent()?;
    let ext = template.extension().and_then(|e| e.to_str()).unwrap_or("sai2");
    Some(dir.join(format!("oekaki_{date}.{ext}")))
}

/// その日のキャンバスを用意する（無ければひな形をコピー、あればそのまま使う）
fn prepare_canvas(template: &str, date: &str) -> Result<PathBuf, String> {
    let t = Path::new(template);
    if !t.is_file() {
        return Err(format!("練習用キャンバスのひな形が見つかりません：{template}"));
    }
    let dest = dated_canvas(t, date).ok_or("ひな形のフォルダが分かりません")?;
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

pub fn start(settings: &Settings, date: &str) -> StartResult {
    let _one_at_a_time = START_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut r = StartResult::default();
    let exe = non_empty(&settings.sai2_exe);
    let Some(exe) = exe else {
        r.notes.push("設定で SAI2 の場所を選ぶと、「始める」で SAI2 も開きます。".into());
        return r;
    };
    let exe_path = Path::new(exe);
    let exe_name = exe_path.file_name().and_then(|n| n.to_str()).unwrap_or("sai2.exe");

    // もう起動していれば、新しく開かずに前に出す（作業中の絵や同じキャンバスを二重に開かないため）
    if let Some(pid) = win::find_process(exe_name) {
        r.running = true;
        r.focused = win::focus_process(pid);
        return r;
    }
    if !exe_path.is_file() {
        r.notes.push(format!("SAI2 が見つかりません：{exe}　設定で場所を選び直してください。"));
        return r;
    }
    let file = match non_empty(&settings.canvas_template) {
        Some(t) => match prepare_canvas(t, date) {
            Ok(p) => Some(p),
            Err(e) => {
                r.notes.push(e);
                None
            }
        },
        None if settings.canvas_auto => {
            let dir = non_empty(&settings.canvas_dir).map(PathBuf::from).or_else(default_canvas_dir);
            match dir.map(|d| prepare_blank(&d, &settings.canvas_size, date).map(|x| (x, d))) {
                Some(Ok(((p, created), d))) => {
                    r.created = created;
                    r.canvas_dir = Some(d.to_string_lossy().into_owned());
                    Some(p)
                }
                Some(Err(e)) => {
                    r.notes.push(e);
                    None
                }
                None => None,
            }
        }
        None => None,
    };
    let mut cmd = std::process::Command::new(exe_path);
    if let Some(f) = &file {
        cmd.arg(f);
    }
    if let Some(dir) = exe_path.parent() {
        cmd.current_dir(dir);
    }
    match cmd.spawn() {
        Ok(_) => {
            r.launched = true;
            r.file = file.map(|p| p.to_string_lossy().into_owned());
        }
        Err(e) => r.notes.push(format!("SAI2 を起動できませんでした（{e}）")),
    }
    r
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
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        SetForegroundWindow, ShowWindowAsync, GW_OWNER, SW_RESTORE,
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dated_canvas_keeps_folder_and_extension() {
        let p = dated_canvas(Path::new(r"C:\絵\ひな形.sai2"), "2026-12-12").unwrap();
        assert_eq!(p, PathBuf::from(r"C:\絵\oekaki_2026-12-12.sai2"));
        let p = dated_canvas(Path::new(r"C:\絵\template.psd"), "2026-01-05").unwrap();
        assert_eq!(p, PathBuf::from(r"C:\絵\oekaki_2026-01-05.psd"));
    }

    #[test]
    fn canvas_is_copied_once_per_day() {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-canvas-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let t = d.join("template.sai2");
        fs::write(&t, b"blank").unwrap();
        let a = prepare_canvas(t.to_str().unwrap(), "2026-12-12").unwrap();
        assert_eq!(fs::read(&a).unwrap(), b"blank");
        // その日に描いた分は、もう一度「始める」を押しても上書きしない
        fs::write(&a, b"drawn").unwrap();
        let b = prepare_canvas(t.to_str().unwrap(), "2026-12-12").unwrap();
        assert_eq!(a, b);
        assert_eq!(fs::read(&b).unwrap(), b"drawn");
        assert!(prepare_canvas(d.join("none.sai2").to_str().unwrap(), "2026-12-12").is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn blank_canvas_is_made_once_per_day() {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-blank-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let (a, created) = prepare_blank(&d, "fhd", "2026-12-15").unwrap();
        assert!(created);
        assert_eq!(a, d.join("oekaki_2026-12-15.psd"));
        assert_eq!(&fs::read(&a).unwrap()[0..4], b"8BPS");
        // 描いたあと、もう一度「始める」を押しても作り直さない
        fs::write(&a, b"drawn").unwrap();
        let (b, created) = prepare_blank(&d, "fhd", "2026-12-15").unwrap();
        assert!(!created);
        assert_eq!(fs::read(&b).unwrap(), b"drawn");
        // SAI2 形式で保存し直していれば、そちらを開く
        fs::write(d.join("oekaki_2026-12-15.sai2"), b"sai2").unwrap();
        assert_eq!(prepare_blank(&d, "fhd", "2026-12-15").unwrap(), (d.join("oekaki_2026-12-15.sai2"), false));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn no_exe_means_no_launch() {
        let r = start(&Settings::default(), "2026-12-12");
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
