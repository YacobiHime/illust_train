//! お手本窓（資料を見る・SAI2 の上に重ねる・ジェスチャー・ガイド）。
//!
//! 枠なし・透明・常に手前の窓を1つだけ作る。重ねて使うときは「クリック透過」にして、
//! ペンやマウスの操作を下の SAI2 に通す。透過中は窓をクリックできないので、
//! 全体ショートカット（Ctrl+Alt+Shift+O）かメイン窓のボタンで解除する。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const LABEL: &str = "reference";
const MODES: &[&str] = &["image", "memory", "gesture", "guide", "drill", "figure"];

/// 透過中か。窓が閉じたら false に戻す。
#[derive(Default)]
pub struct RefState {
    pub through: AtomicBool,
    /// 全体ショートカットを登録できなかったときの理由（メイン窓に出す）
    pub shortcut_error: Mutex<Option<String>>,
    /// 窓を作っている間は次の「開く」を待たせる（ボタンの連打で窓が2つできないように）
    creating: Mutex<()>,
    /// 開いている窓に送った最後の指定。窓がまだ読み込み中でイベントを取りこぼしても、
    /// 読み込み後にページが取りに来られるよう残しておく
    pending: Mutex<Option<OpenRequest>>,
}

/// 最小化中の位置（-32000）など、明らかにおかしい値を捨てる
const MIN_W: f64 = 340.0;
const MIN_H: f64 = 260.0;

/// 前回の窓の位置と大きさ（位置は物理ピクセル、大きさは論理ピクセル）
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Geometry {
    pub x: i32,
    pub y: i32,
    pub w: f64,
    pub h: f64,
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

/// 前回の位置が今のどれかの画面に（少なくとも 80x40 ほど）入っているか。
/// モニターを外した後などに、見えない場所へ窓を出さないため。
fn on_some_monitor(app: &AppHandle, g: &Geometry) -> bool {
    let Ok(monitors) = app.available_monitors() else { return false };
    monitors.iter().any(|m| {
        let p = m.position();
        let s = m.size();
        let (x0, y0) = (p.x, p.y);
        let (x1, y1) = (p.x + s.width as i32, p.y + s.height as i32);
        g.x + 80 <= x1 && g.x + 80 >= x0 && g.y >= y0 && g.y + 40 <= y1
    })
}

/// メイン窓からの「この内容で開いて」という指定
#[derive(Deserialize, Serialize, Debug, Clone, Default)]
#[serde(default)]
pub struct OpenRequest {
    /// "image" / "memory" / "gesture" / "guide" / "drill"（頭の角度ドリル）/ "figure"（人体・3D）
    pub mode: Option<String>,
    /// ガイドの種類 "head" / "box"
    pub guide: Option<String>,
    /// お手本として表示する画像のパス
    pub image: Option<String>,
    /// 今回のねらい（ずれやすいところ。study.js の MISTAKE_TAGS の id）
    pub focus: Option<String>,
}

impl OpenRequest {
    fn sanitized(mut self) -> Self {
        self.mode = self.mode.filter(|m| MODES.contains(&m.as_str()));
        self.guide = self.guide.filter(|g| g == "head" || g == "box");
        self.focus = self
            .focus
            .filter(|f| !f.is_empty() && f.len() <= 30 && f.bytes().all(|b| b.is_ascii_lowercase() || b == b'-'));
        self
    }
}

/// お手本窓を開く（開いていれば前に出して、指定の内容に切り替える）
pub fn open(app: &AppHandle, req: OpenRequest, geom: Option<Geometry>) -> Result<(), String> {
    let req = req.sanitized();
    let state = app.state::<RefState>();
    // 「窓があるか調べる」から「作り終わる」までを1つずつ行う
    let _creating = state.creating.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(w) = window(app) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        *state.pending.lock().unwrap_or_else(|e| e.into_inner()) = Some(req.clone());
        let _ = w.emit_to(LABEL, "ref:open", &req);
        return Ok(());
    }

    // 最初の内容は、ページが読み込まれる前に変数で渡す（イベントだと読み込み前に届いて取りこぼすため）
    let json = serde_json::to_string(&req).map_err(|e| e.to_string())?;
    let init = format!("window.__REF_OPEN__ = {json};");
    let mut b = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("reference.html".into()))
        .title("お手本")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .resizable(true)
        // バーのダブルクリックで最大化しない（重ねて使う窓なので）
        .maximizable(false)
        .min_inner_size(MIN_W, MIN_H)
        .initialization_script(&init);
    match geom.filter(|g| valid_geometry(g) && on_some_monitor(app, g)) {
        Some(g) => {
            let (gw, gh) = (g.w.clamp(MIN_W, 4000.0), g.h.clamp(MIN_H, 3000.0));
            b = b.inner_size(gw, gh).visible(false);
            let w = b.build().map_err(|e| format!("お手本窓を開けません: {e}"))?;
            // 位置は物理ピクセルで覚えているので、作った後に合わせてから見せる
            let _ = w.set_position(PhysicalPosition::new(g.x, g.y));
            let _ = w.set_size(LogicalSize::new(gw, gh));
            let _ = w.show();
            let _ = w.set_focus();
        }
        None => {
            b.inner_size(520.0, 600.0)
                .center()
                .build()
                .map_err(|e| format!("お手本窓を開けません: {e}"))?;
        }
    }
    Ok(())
}

/// 開いている窓に最後に送った指定を受け取る（受け取ったら消す）
pub fn take_pending(app: &AppHandle) -> Option<OpenRequest> {
    app.state::<RefState>().pending.lock().unwrap_or_else(|e| e.into_inner()).take()
}

/// 覚えていた位置と大きさが使えるか（最小化中に記録された -32000 や 0x0、壊れた値を除く）
fn valid_geometry(g: &Geometry) -> bool {
    g.w.is_finite() && g.h.is_finite() && g.w >= MIN_W * 0.5 && g.h >= MIN_H * 0.5 && g.x > -30000 && g.y > -30000
}

/// クリック透過を切り替える。透過にするときは手前に固定もする。
pub fn set_through(app: &AppHandle, on: bool) -> Result<bool, String> {
    let state = app.state::<RefState>();
    let Some(w) = window(app) else {
        state.through.store(false, Ordering::SeqCst);
        if on {
            return Err("お手本窓が開いていません".into());
        }
        let _ = app.emit_to("main", "ref:through", false);
        return Ok(false);
    };
    if on {
        let _ = w.set_always_on_top(true);
    }
    w.set_ignore_cursor_events(on)
        .map_err(|e| format!("クリック透過を切り替えられません: {e}"))?;
    state.through.store(on, Ordering::SeqCst);
    let _ = w.emit_to(LABEL, "ref:through", on);
    let _ = app.emit_to("main", "ref:through", on);
    Ok(on)
}

pub fn toggle_through(app: &AppHandle) {
    if window(app).is_none() {
        return;
    }
    let on = !app.state::<RefState>().through.load(Ordering::SeqCst);
    let _ = set_through(app, on);
}

/// お手本窓を隠す／出す（全体ショートカット用）
pub fn toggle_visible(app: &AppHandle) {
    let Some(w) = window(app) else { return };
    if w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false) {
        let _ = w.hide();
    } else {
        let _ = w.unminimize();
        let _ = w.show();
    }
}

/// 窓が閉じたときの後始末
pub fn on_closed(app: &AppHandle) {
    let state = app.state::<RefState>();
    state.through.store(false, Ordering::SeqCst);
    *state.pending.lock().unwrap_or_else(|e| e.into_inner()) = None;
    let _ = app.emit_to("main", "ref:through", false);
    let _ = app.emit_to("main", "ref:closed", ());
}

/// 1つの画像ファイルを表示できるようにする（ドロップ・「画像を開く」で選んだもの）
pub fn allow_image_file(app: &AppHandle, path: &str) -> Result<(), String> {
    let p = PathBuf::from(path);
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !crate::artworks::IMAGE_EXTS.contains(&ext.as_str()) {
        return Err("画像ファイル（PNG・JPG など）ではありません".into());
    }
    if !p.is_file() {
        return Err(format!("ファイルが見つかりません: {path}"));
    }
    app.asset_protocol_scope()
        .allow_file(&p)
        .map_err(|e| format!("画像の表示許可に失敗しました: {e}"))
}

/// 線・楕円のチェックで読む画像の大きさの上限
const MAX_IMAGE_BYTES: u64 = 80 * 1024 * 1024;

/// 線・楕円のチェック用に、画像ファイルの中身を読む（画面で画素を数えるため。画像以外は読まない）
pub fn read_image_file(path: &str) -> Result<Vec<u8>, String> {
    use std::io::Read;
    // ネットワーク上の場所（\\server\share）や特別な書き方の場所は読まない（勝手に接続しないため）
    if path.starts_with("\\\\") || path.starts_with("//") {
        return Err("ネットワーク上の画像は読めません。パソコンに保存してから開いてください".into());
    }
    let p = PathBuf::from(path);
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !crate::artworks::IMAGE_EXTS.contains(&ext.as_str()) {
        return Err("画像ファイル（PNG・JPG など）ではありません".into());
    }
    // 名前だけ画像の、別のファイルへのリンクは読まない
    let link = std::fs::symlink_metadata(&p).map_err(|_| format!("ファイルが見つかりません: {path}"))?;
    if link.file_type().is_symlink() {
        return Err("リンクではなく、画像ファイルそのものを選んでください".into());
    }
    let file = std::fs::File::open(&p).map_err(|_| format!("ファイルが見つかりません: {path}"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("画像を読めませんでした: {e}"))?;
    if !meta.is_file() {
        return Err(format!("ファイルが見つかりません: {path}"));
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err("画像が大きすぎます（80MBまで）".into());
    }
    // 読んでいる間にファイルが大きくなっても、上限より多くは読まない
    let mut buf = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_IMAGE_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("画像を読めませんでした: {e}"))?;
    if buf.len() as u64 > MAX_IMAGE_BYTES {
        return Err("画像が大きすぎます（80MBまで）".into());
    }
    Ok(buf)
}

/// ジェスチャー用：フォルダの中の画像を探し、その画像ファイルだけを表示できるようにする
/// （フォルダごと許可すると、画像以外のファイルまで画面から読めてしまうため）
pub fn allow_and_scan(app: &AppHandle, dir: &str) -> Result<Vec<crate::artworks::Artwork>, String> {
    let items = crate::artworks::scan(dir)?;
    let scope = app.asset_protocol_scope();
    for item in &items {
        scope
            .allow_file(&item.path)
            .map_err(|e| format!("画像の表示許可に失敗しました: {e}"))?;
    }
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_request_drops_unknown_values() {
        let r = OpenRequest {
            mode: Some("delete-everything".into()),
            guide: Some("cylinder".into()),
            image: Some("C:/a.png".into()),
            focus: Some("<script>".into()),
        }
        .sanitized();
        assert_eq!(r.mode, None);
        assert_eq!(r.guide, None);
        assert_eq!(r.focus, None);
        assert_eq!(r.image.as_deref(), Some("C:/a.png"));

        let r = OpenRequest { mode: Some("guide".into()), guide: Some("box".into()), ..Default::default() }.sanitized();
        assert_eq!(r.mode.as_deref(), Some("guide"));
        assert_eq!(r.guide.as_deref(), Some("box"));

        let r = OpenRequest { mode: Some("memory".into()), focus: Some("eye-high".into()), ..Default::default() }.sanitized();
        assert_eq!(r.mode.as_deref(), Some("memory"));
        assert_eq!(r.focus.as_deref(), Some("eye-high"));
    }

    #[test]
    fn rejects_minimised_or_broken_geometry() {
        let g = |x, y, w, h| Geometry { x, y, w, h };
        assert!(valid_geometry(&g(100, 100, 520.0, 600.0)));
        assert!(!valid_geometry(&g(-32000, -32000, 0.0, 0.0)));
        assert!(!valid_geometry(&g(100, 100, f64::NAN, 600.0)));
        assert!(!valid_geometry(&g(100, 100, 10.0, 10.0)));
        // 左や上のモニターは負の座標になるので、それは通す
        assert!(valid_geometry(&g(-1800, -200, 520.0, 600.0)));
    }

    #[test]
    fn init_script_is_valid_js_literal() {
        // パスに引用符や改行が入っても、初期化スクリプトが壊れない（JSON として埋め込む）
        let r = OpenRequest { image: Some("C:/x\"</script>\n.png".into()), ..Default::default() };
        let json = serde_json::to_string(&r).unwrap();
        let back: OpenRequest = serde_json::from_str(&json).unwrap();
        assert_eq!(back.image, r.image);
        assert!(!json.contains('\n'));
    }

    #[test]
    fn read_image_file_only_reads_images() {
        let dir = std::env::temp_dir().join(format!("oekaki-read-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let png = dir.join("線.png");
        std::fs::write(&png, b"\x89PNG fake").unwrap();
        let txt = dir.join("secret.txt");
        std::fs::write(&txt, b"secret").unwrap();
        assert_eq!(read_image_file(png.to_str().unwrap()).unwrap(), b"\x89PNG fake");
        assert!(read_image_file(txt.to_str().unwrap()).is_err());
        assert!(read_image_file(dir.join("none.png").to_str().unwrap()).is_err());
        // フォルダの名前が .png でも読まない
        let fake_dir = dir.join("folder.png");
        std::fs::create_dir_all(&fake_dir).unwrap();
        assert!(read_image_file(fake_dir.to_str().unwrap()).is_err());
        // ネットワーク上の場所は読まない
        assert!(read_image_file(r"\\server\share\a.png").is_err());
        assert!(read_image_file("//server/share/a.png").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
