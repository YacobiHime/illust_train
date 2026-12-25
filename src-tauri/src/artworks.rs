//! SAI2 から書き出した画像のフォルダを読み取り・監視する。

use chrono::{DateTime, Local, NaiveDate};
use crate::state::Piece;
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
    /// PSD から作った見本の画像のとき、もとの PSD のパス（path は見本の PNG）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// 画像だけを探す（お手本・ジェスチャー用）
pub fn scan(dir: &str) -> Result<Vec<Artwork>, String> {
    scan_with(dir, None, &[])
}

/// 作品用：画像に加えて、SAI2 で保存した PSD も見本の PNG にして並べる（previews … 見本を置くフォルダ）。
/// 何も描いていない PSD（今日の白紙など）は並べない。
/// pieces … 何日もかけて描く作品。テンプレートのガイドが写っているだけのうちは並べない
pub fn scan_with(dir: &str, previews: Option<&Path>, pieces: &[Piece]) -> Result<Vec<Artwork>, String> {
    let root = PathBuf::from(dir);
    if !root.is_dir() {
        return Err(format!("フォルダが見つかりません: {dir}"));
    }
    let mut out = Vec::new();
    walk(&root, &root, 0, previews, pieces, &mut out, &mut None);
    out.sort_by(|a, b| b.date.cmp(&a.date).then(b.mtime.cmp(&a.mtime)));
    Ok(out)
}

/// 記録に使うとき用：1つでも読めないフォルダやファイルがあれば、足りない一覧を返さずにエラーにする
/// （ドライブが一時的に読めないだけで、その日の枚数や分が減らないように）
pub fn scan_all(dir: &str) -> Result<Vec<Artwork>, String> {
    let root = PathBuf::from(dir);
    let (mut out, mut missed) = (Vec::new(), None);
    walk(&root, &root, 0, None, &[], &mut out, &mut missed);
    match missed {
        Some(p) => Err(format!("読めないところがありました：{}", p.display())),
        None => Ok(out),
    }
}

/// 見本の大きさ（長い辺）
const PREVIEW_MAX: u32 = 1600;

/// 見本のファイル名の頭（PSD のパスから決まる）
fn preview_id(path: &Path) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.to_string_lossy().to_lowercase().hash(&mut h);
    format!("{:016x}", h.finish())
}

/// 作品に、まだ何も描いていないか：作ったときのまま、または見た目がテンプレートと同じ。
/// 見比べた結果は見本のフォルダに覚えておく（PSD が変わったら見比べ直す）
fn piece_untouched(piece: &Piece, path: &Path, len: u64, mtime: i64, dir: &Path) -> bool {
    if piece.born != 0 && piece.born == mtime {
        return true;
    }
    if piece.template.is_empty() {
        return false;
    }
    let key = format!("{}-{mtime}-{len}", preview_id(path));
    let (same, drawn) = (dir.join(format!("{key}.same")), dir.join(format!("{key}.drawn")));
    if same.is_file() || drawn.is_file() {
        return same.is_file();
    }
    let Some(b) = crate::pieces::template_look(&piece.template) else { return false };
    let Some(a) = std::fs::read(path).ok().and_then(|b| crate::psd::decode(&b).ok()) else { return false };
    let is_same = a.looks_like(&b);
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::write(if is_same { &same } else { &drawn }, b"");
    is_same
}

/// PSD の見本の PNG を作る（もうあればそれを使う）。描いていない・読めないときは None
/// 作品の一覧と作品づくりのカードが同時に作ろうとしても壊れないよう、1つずつ作る
pub fn psd_preview(path: &Path, len: u64, mtime: i64, dir: &Path) -> Option<PathBuf> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _lock = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    let id = preview_id(path);
    let key = format!("{id}-{mtime}-{len}");
    let png = dir.join(format!("{key}.png"));
    let blank = dir.join(format!("{key}.blank"));
    if png.is_file() {
        return Some(png);
    }
    if blank.is_file() {
        return None;
    }
    // 保存の途中で読んでも、書き終わると大きさ・更新日時が変わるので、次に探すときに作り直される
    let bytes = std::fs::read(path).ok()?;
    let img = crate::psd::decode(&bytes).ok()?;
    let _ = std::fs::create_dir_all(dir);
    // 同じ PSD の古い見本は消す
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with(&id) && !n.starts_with(&key) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    if img.is_blank() {
        let _ = std::fs::write(&blank, b"");
        return None;
    }
    let data = crate::psd::to_png(&img.shrink(PREVIEW_MAX)).ok()?;
    let tmp = dir.join(format!("{key}.tmp"));
    std::fs::write(&tmp, data).ok()?;
    std::fs::rename(&tmp, &png).ok()?;
    Some(png)
}

fn walk(root: &Path, dir: &Path, depth: usize, previews: Option<&Path>, pieces: &[Piece], out: &mut Vec<Artwork>, missed: &mut Option<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        // Windows が隠しているフォルダは、いつも読めない
        let name = dir.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
        if !name.starts_with('$') && name != "system volume information" {
            missed.get_or_insert_with(|| dir.to_path_buf());
        }
        return;
    };
    for entry in entries {
        let Ok(entry) = entry else {
            missed.get_or_insert_with(|| dir.to_path_buf());
            continue;
        };
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            missed.get_or_insert(path);
            continue;
        };
        if meta.is_dir() {
            if depth < MAX_DEPTH {
                walk(root, &path, depth + 1, previews, pieces, out, missed);
            }
            continue;
        }
        let ext = path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let is_psd = ext == "psd" && previews.is_some();
        if !IMAGE_EXTS.contains(&ext.as_str()) && !is_psd {
            continue;
        }
        let modified = meta.modified().unwrap_or(SystemTime::now());
        let mtime = modified
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let mut source = None;
        let mut shown = path.clone();
        if is_psd {
            let full = path.to_string_lossy().replace('/', "\\").to_lowercase();
            let piece = pieces.iter().find(|p| p.path.replace('/', "\\").to_lowercase() == full);
            if piece.is_some_and(|p| piece_untouched(p, &path, meta.len(), mtime, previews.unwrap())) {
                continue;
            }
            let Some(png) = psd_preview(&path, meta.len(), mtime, previews.unwrap()) else { continue };
            source = Some(path.to_string_lossy().to_string());
            shown = png;
        }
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
            path: shown.to_string_lossy().to_string(),
            rel,
            date: date.format("%Y-%m-%d").to_string(),
            date_from_name: from_name,
            mtime,
            source,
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
    fn psd_shows_as_preview_but_blank_psd_does_not() {
        let base = std::env::temp_dir().join(format!("oekaki-psd-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (dir, prev) = (base.join("art"), base.join("prev"));
        std::fs::create_dir_all(&dir).unwrap();
        // 白紙（描いていない）と、黒い点を打った PSD
        let blank = crate::psd::blank(40, 30, 72);
        std::fs::write(dir.join("oekaki_2026-12-15.psd"), &blank).unwrap();
        let mut drawn = blank.clone();
        let n = drawn.len();
        // 統合画像は RLE。最後の行の最後のバイトを黒くするのは手間なので、生の画素（圧縮なし）に差し替える
        let lm = {
            let mut i = 26;
            for _ in 0..2 {
                let l = u32::from_be_bytes(drawn[i..i + 4].try_into().unwrap()) as usize;
                i += 4 + l;
            }
            let l = u32::from_be_bytes(drawn[i..i + 4].try_into().unwrap()) as usize;
            i + 4 + l
        };
        drawn.truncate(lm);
        drawn.extend_from_slice(&0u16.to_be_bytes());
        let mut px = vec![255u8; 40 * 30 * 3];
        px[0] = 0;
        drawn.extend_from_slice(&px);
        assert!(drawn.len() != n);
        std::fs::write(dir.join("oekaki_2026-12-16.psd"), &drawn).unwrap();
        std::fs::write(dir.join("note.txt"), b"x").unwrap();
        let items = scan_with(dir.to_str().unwrap(), Some(&prev), &[]).unwrap();
        assert_eq!(items.len(), 1, "{items:?}");
        assert_eq!(items[0].rel, "oekaki_2026-12-16.psd");
        assert_eq!(items[0].date, "2026-12-16");
        assert!(items[0].path.ends_with(".png") && Path::new(&items[0].path).is_file());
        assert!(items[0].source.as_deref().unwrap().ends_with("oekaki_2026-12-16.psd"));
        // 2回目は作り直さない（同じ見本）／お手本用の scan には PSD は出ない
        assert_eq!(scan_with(dir.to_str().unwrap(), Some(&prev), &[]).unwrap()[0].path, items[0].path);
        assert!(scan(dir.to_str().unwrap()).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn scan_all_refuses_an_incomplete_list() {
        let base = std::env::temp_dir().join(format!("oekaki-scan-all-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("oekaki_2026-12-24_課題_紙1_計30分.jpg"), b"x").unwrap();
        let dir = base.to_str().unwrap();
        assert_eq!(scan_all(dir).unwrap().len(), 1);
        assert!(scan_all(base.join("無い").to_str().unwrap()).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn piece_shows_only_after_drawing_on_the_template() {
        let base = std::env::temp_dir().join(format!("oekaki-piece-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (dir, prev) = (base.join("art"), base.join("prev"));
        std::fs::create_dir_all(&dir).unwrap();
        // 統合画像が生の画素の PSD（4画素に色を付けられる）
        let psd = |marks: &[(usize, u8)]| {
            let mut b = Vec::new();
            b.extend_from_slice(b"8BPS\0\x01\0\0\0\0\0\0\0\x03");
            b.extend_from_slice(&10u32.to_be_bytes());
            b.extend_from_slice(&20u32.to_be_bytes());
            b.extend_from_slice(&[0, 8, 0, 3]);
            b.extend_from_slice(&[0; 12]);
            b.extend_from_slice(&0u16.to_be_bytes());
            let mut px = vec![255u8; 10 * 20 * 3];
            for (i, v) in marks {
                px[*i] = *v;
            }
            b.extend_from_slice(&px);
            b
        };
        let template = base.join("template.psd");
        std::fs::write(&template, psd(&[(5, 100), (6, 100)])).unwrap(); // ガイドの線が写っている
        let made = crate::pieces::create(&dir, "絵", template.to_str(), "a4l").unwrap();
        let piece = Piece { path: made.path.clone(), template: template.to_string_lossy().into(), born: made.born, ..Default::default() };
        let names = |pieces: &[Piece]| -> Vec<String> {
            scan_with(dir.to_str().unwrap(), Some(&prev), pieces).unwrap().into_iter().map(|a| a.rel).collect()
        };
        assert!(names(std::slice::from_ref(&piece)).is_empty(), "作ったままなら出さない");
        // 作品として覚えていないファイルなら、ふつうの絵として出る。そのあとでも見分けは変わらない
        assert_eq!(names(&[]).len(), 1);
        assert!(names(std::slice::from_ref(&piece)).is_empty());
        let write = |b: Vec<u8>, sec: u64| {
            std::fs::write(&made.path, b).unwrap();
            let t = UNIX_EPOCH + Duration::from_millis(made.born as u64) + Duration::from_secs(sec);
            std::fs::File::options().write(true).open(&made.path).unwrap().set_modified(t).unwrap();
        };
        // 描かずに保存しただけ（色がわずかに変わることがある）→ 出さない（2回目は覚えた結果）
        write(psd(&[(5, 103), (6, 98)]), 5);
        assert!(names(std::slice::from_ref(&piece)).is_empty());
        assert!(names(std::slice::from_ref(&piece)).is_empty());
        // 描いた → 出る
        write(psd(&[(5, 100), (6, 100), (90, 0)]), 10);
        assert_eq!(names(std::slice::from_ref(&piece)), vec!["oekaki_作品_絵.psd"]);
        assert_eq!(names(std::slice::from_ref(&piece)).len(), 1);
        let _ = std::fs::remove_dir_all(&base);
    }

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
