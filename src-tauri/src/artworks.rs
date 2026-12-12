//! SAI2 から書き出した画像のフォルダを読み取り・監視する。

use chrono::{DateTime, Local, NaiveDate};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

pub const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "bmp"];
const MAX_DEPTH: usize = 6;

/// 監視中のウォッチャー。差し替えると古いものは drop されて止まる。
#[derive(Default)]
pub struct WatchState(pub Mutex<Option<RecommendedWatcher>>);

#[derive(Serialize, Clone, Debug)]
pub struct Artwork {
    /// 絶対パス（画面側で asset プロトコルの URL に変換する）
    pub path: String,
    /// 監視フォルダからの相対パス（記録のキー）
    pub rel: String,
    /// "YYYY-MM-DD"。ファイル名に日付があればそれ、無ければ更新日時
    pub date: String,
    /// 日付をファイル名から取ったか
    pub date_from_name: bool,
    /// 更新日時（ミリ秒）
    pub mtime: i64,
}

pub fn scan(dir: &str) -> Result<Vec<Artwork>, String> {
    let root = PathBuf::from(dir);
    if !root.is_dir() {
        return Err(format!("フォルダが見つかりません: {dir}"));
    }
    let mut out = Vec::new();
    walk(&root, &root, 0, &mut out);
    out.sort_by(|a, b| b.date.cmp(&a.date).then(b.mtime.cmp(&a.mtime)));
    Ok(out)
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<Artwork>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            if depth < MAX_DEPTH {
                walk(root, &path, depth + 1, out);
            }
            continue;
        }
        let ext = path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if !IMAGE_EXTS.contains(&ext.as_str()) {
            continue;
        }
        let modified = meta.modified().unwrap_or(SystemTime::now());
        let mtime = modified
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let (date, from_name) = match date_from_name(&name) {
            Some(d) => (d, true),
            None => (DateTime::<Local>::from(modified).date_naive(), false),
        };
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        out.push(Artwork {
            path: path.to_string_lossy().to_string(),
            rel,
            date: date.format("%Y-%m-%d").to_string(),
            date_from_name: from_name,
            mtime,
        });
    }
}

/// ファイル名から日付を探す。2026-12-11 / 2026_12_11 / 2026.12.11 / 20261211 に対応。
pub fn date_from_name(name: &str) -> Option<NaiveDate> {
    let b = name.as_bytes();
    (0..b.len()).find_map(|i| date_at(b, i))
}

fn date_at(b: &[u8], i: usize) -> Option<NaiveDate> {
    if i > 0 && b[i - 1].is_ascii_digit() {
        return None;
    }
    let digits = |s: usize, n: usize| -> Option<u32> {
        if s + n > b.len() {
            return None;
        }
        let mut v = 0u32;
        for &c in &b[s..s + n] {
            if !c.is_ascii_digit() {
                return None;
            }
            v = v * 10 + (c - b'0') as u32;
        }
        Some(v)
    };
    let is_sep = |p: usize| p < b.len() && matches!(b[p], b'-' | b'_' | b'.');

    let y = digits(i, 4)?;
    if !(2000..=2100).contains(&y) {
        return None;
    }
    let mut p = i + 4;
    let sep = is_sep(p);
    if sep {
        p += 1;
    }
    let m = digits(p, 2)?;
    p += 2;
    if sep {
        if !is_sep(p) {
            return None;
        }
        p += 1;
    }
    let d = digits(p, 2)?;
    p += 2;
    if p < b.len() && b[p].is_ascii_digit() {
        return None;
    }
    NaiveDate::from_ymd_opt(y as i32, m, d)
}

/// フォルダの監視を始める（前の監視は止める）。
/// 画像を表示できるよう asset プロトコルの許可範囲にも加える。
pub fn start_watch(app: &AppHandle, dir: &str) -> Result<(), String> {
    let path = PathBuf::from(dir);
    if !path.is_dir() {
        return Err(format!("フォルダが見つかりません: {dir}"));
    }
    app.asset_protocol_scope()
        .allow_directory(&path, true)
        .map_err(|e| format!("フォルダの表示許可に失敗しました: {e}"))?;

    let (tx, rx) = mpsc::channel::<()>();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if res.is_ok() {
            let _ = tx.send(());
        }
    })
    .map_err(|e| format!("監視を始められません: {e}"))?;
    watcher
        .watch(&path, RecursiveMode::Recursive)
        .map_err(|e| format!("監視を始められません: {e}"))?;

    // 保存中は通知が大量に来るので、0.8秒静かになってから1回だけ画面に知らせる。
    let handle = app.clone();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            loop {
                match rx.recv_timeout(Duration::from_millis(800)) {
                    Ok(()) => continue,
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            let _ = handle.emit("artworks-changed", ());
        }
    });

    let state = app.state::<WatchState>();
    *state.0.lock().unwrap() = Some(watcher);
    Ok(())
}

pub fn stop_watch(app: &AppHandle) {
    let state = app.state::<WatchState>();
    *state.0.lock().unwrap() = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_dates_in_file_names() {
        let d = |y, m, dd| Some(NaiveDate::from_ymd_opt(y, m, dd).unwrap());
        assert_eq!(date_from_name("2026-12-11_box.png"), d(2026, 12, 11));
        assert_eq!(date_from_name("box_20261211.png"), d(2026, 12, 11));
        assert_eq!(date_from_name("copy 2026.01.05.png"), d(2026, 1, 5));
        assert_eq!(date_from_name("2026_03_09-a.png"), d(2026, 3, 9));
        assert_eq!(date_from_name("untitled.png"), None);
        assert_eq!(date_from_name("2026-1211.png"), None);
        assert_eq!(date_from_name("120261211.png"), None);
        assert_eq!(date_from_name("2026-13-01.png"), None);
    }
}
