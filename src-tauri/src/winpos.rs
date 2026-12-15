//! メイン窓の位置と大きさを覚えて、次に起動したときも同じ画面に出す
//! （液タブとは別の画面に置いて使う前提）。state.json とは別の main-window.json に書く。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct MainGeom {
    /// 窓の左上（物理ピクセル。画面をまたいだ座標）
    pub x: i32,
    pub y: i32,
    /// 最大化していないときの大きさ（論理ピクセル）
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub maximized: bool,
}

/// 画面の範囲（物理ピクセル）：x, y, 幅, 高さ
pub type Rect = (i32, i32, u32, u32);

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("main-window.json"))
}

/// おかしな値（最小化中の座標・小さすぎる窓など）は覚えない
pub fn valid(g: &MainGeom) -> bool {
    g.x > -30000 && g.y > -30000 && g.w.is_finite() && g.h.is_finite() && (280.0..20000.0).contains(&g.w) && (180.0..20000.0).contains(&g.h)
}

/// 窓のつかむところ（左上から少し内側）が、どれかの画面の中にあるか。
/// 画面を外したあとに、見えない場所へ出さないため
pub fn on_some_monitor(g: &MainGeom, monitors: &[Rect]) -> bool {
    let (px, py) = (g.x as i64 + 60, g.y as i64 + 20);
    monitors.iter().any(|&(x, y, w, h)| {
        let (x, y) = (x as i64, y as i64);
        px >= x && px < x + w as i64 && py >= y && py < y + h as i64
    })
}

pub fn save(app: &AppHandle, g: &MainGeom) -> Result<(), String> {
    if !valid(g) {
        return Ok(());
    }
    let p = path(app).ok_or("保存先が見つかりません")?;
    if let Some(d) = p.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string(g).map_err(|e| e.to_string())?;
    std::fs::write(&p, json).map_err(|e| e.to_string())
}

/// 覚えた位置に戻す（窓を出す前に呼ぶ）。読めない・画面が無いときは何もしない
pub fn restore(app: &AppHandle) {
    let Some(p) = path(app) else { return };
    let Ok(text) = std::fs::read_to_string(p) else { return };
    let Ok(g) = serde_json::from_str::<MainGeom>(&text) else { return };
    let Some(w) = app.get_webview_window("main") else { return };
    let monitors: Vec<Rect> = w
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
        .collect();
    if !valid(&g) || !on_some_monitor(&g, &monitors) {
        return;
    }
    let _ = w.set_size(LogicalSize::new(g.w, g.h));
    let _ = w.set_position(PhysicalPosition::new(g.x, g.y));
    if g.maximized {
        let _ = w.maximize();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO: [Rect; 2] = [(0, 0, 1920, 1080), (1920, -200, 2560, 1440)];
    fn g(x: i32, y: i32) -> MainGeom {
        MainGeom { x, y, w: 1100.0, h: 760.0, maximized: false }
    }

    #[test]
    fn 画面の中なら戻す() {
        assert!(on_some_monitor(&g(100, 100), &TWO));
        assert!(on_some_monitor(&g(2000, -150), &TWO));
        // 最大化した窓は画面の端から少し外（-8）に出ている
        assert!(on_some_monitor(&MainGeom { maximized: true, ..g(1912, -208) }, &TWO));
    }

    #[test]
    fn 外した画面には出さない() {
        assert!(!on_some_monitor(&g(5000, 100), &TWO));
        assert!(!on_some_monitor(&g(2000, 100), &TWO[..1]));
        assert!(!on_some_monitor(&g(100, 100), &[]));
    }

    #[test]
    fn おかしな値は覚えない() {
        assert!(valid(&g(0, 0)));
        assert!(!valid(&g(-32000, -32000)));
        assert!(!valid(&MainGeom { w: 300.0, h: 100.0, ..g(0, 0) }));
        assert!(!valid(&MainGeom { w: f64::NAN, ..g(0, 0) }));
    }
}
