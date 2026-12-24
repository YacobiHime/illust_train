//! 練習記録（state.json）の型と読み書き。
//!
//! 画面側（JavaScript）がこの構造をまるごと持ち、変更のたびに保存する。
//! フィールド名は JavaScript 側と同じ snake_case。

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct AppState {
    pub version: u32,
    pub settings: Settings,
    /// 完了した演習の id（curriculum.js の id）
    pub completed: Vec<String>,
    /// 250ボックスで描いた箱の数
    pub box_count: u32,
    /// "YYYY-MM-DD" → その日の記録
    pub days: BTreeMap<String, DayRecord>,
    /// 監視フォルダからの相対パス → 作品の分類とメモ
    pub artworks: BTreeMap<String, ArtMeta>,
    /// 模写・記憶で描いた原画のパス → 記憶で描き直す予定
    pub studies: BTreeMap<String, Study>,
    /// 原画と比べて見つけたずれの記録（古い順）
    pub mistakes: Vec<Mistake>,
    /// 線・楕円のチェックをした画像のパス → 測った結果
    pub ink_checks: BTreeMap<String, InkCheck>,
    /// 定点観測のお題（fixed.js）
    pub fixed_themes: Vec<FixedTheme>,
    /// 頭の角度ドリルの記録（古い順。headdrill.js）
    pub head_drills: Vec<HeadDrillRec>,
    /// 人体（3D）ドリルの記録（古い順。figure.js）
    pub figure_drills: Vec<FigureRec>,
    /// 演習の id → 進み具合（学んだか・描いた時間・数の手直し。progress.js）
    pub ex_progress: BTreeMap<String, ExProgress>,
    /// 作品のテンプレート（PC にあるファイルを登録したもの。pieces.js）
    pub piece_templates: Vec<PieceTemplate>,
    /// 何日もかけて描く作品（pieces.js・pieces.rs）
    pub pieces: Vec<Piece>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct PieceTemplate {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Piece {
    pub id: String,
    pub name: String,
    /// 作品のファイル
    pub path: String,
    /// もとにしたテンプレートのファイル（白紙から始めたら空）
    pub template: String,
    /// そのテンプレートの名前
    pub template_name: String,
    /// 始めた日 "YYYY-MM-DD"
    pub started: String,
    /// 最後に「続きを描く」で開いた日
    pub opened: String,
    /// 完成にした日（まだなら空）
    pub done: String,
    /// 作ったときのファイルの更新日時（ミリ秒）。まだ保存していないことを見分ける
    pub born: i64,
    /// 一覧から外した（ファイルは残る）
    pub hidden: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ExProgress {
    /// 学ぶのクイズに全部正しく答えた
    pub learned: bool,
    /// 学んだ日（"YYYY-MM-DD"）
    pub learned_on: String,
    /// タイマーでその課題を描いた秒数
    pub sec: u64,
    /// 数えた形の数の手直し（±）
    pub adj: i64,
    /// 前の版で手で完了にした演習
    pub legacy: bool,
    /// 完了になった日（"YYYY-MM-DD"。前の版で完了にした演習は空）
    pub done_on: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct DrillCount {
    /// その演習を始めたとき、キャンバスにもうあった形の数
    pub base: u32,
    /// 最後に数えた、キャンバス全体の形の数
    pub last: u32,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            version: 1,
            settings: Settings::default(),
            completed: Vec::new(),
            box_count: 0,
            days: BTreeMap::new(),
            artworks: BTreeMap::new(),
            studies: BTreeMap::new(),
            mistakes: Vec::new(),
            ink_checks: BTreeMap::new(),
            fixed_themes: Vec::new(),
            head_drills: Vec::new(),
            figure_drills: Vec::new(),
            ex_progress: BTreeMap::new(),
            piece_templates: Vec::new(),
            pieces: Vec::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    pub watch_dir: Option<String>,
    /// 以下の3つは、前の版の時間配分（今は今日の画面で選んだ時間から plan.js が決めるので使っていない）
    pub warmup_min: u32,
    pub drill_min: u32,
    pub free_min: u32,
    pub sound: bool,
    pub auto_advance: bool,
    pub always_on_top: bool,
    /// 週に何日描くか（週の目標）
    pub weekly_target: u32,
    /// この分数だけ描いたら「今日はOK」
    pub min_minutes: u32,
    /// 決めた時刻にお知らせを出すか
    pub reminder_on: bool,
    /// お知らせの時刻（"HH:MM"）
    pub reminder_time: String,
    /// いつ・どこで描くか（例：夕食のあと、PCの前に座ったら）
    pub reminder_cue: String,
    /// SAI2 の実行ファイル（sai2.exe）
    pub sai2_exe: Option<String>,
    /// 練習用キャンバスのひな形（毎日これをコピーして開く）
    pub canvas_template: Option<String>,
    /// 前の版の「始める」でミニ表示にする（今は session_mini を使う。液タブとは別の画面に置く前提で、既定はしない）
    pub mini_on_start: bool,
    /// 「始める」でタイマーだけの小さな窓にする（画面が1つのとき向け）
    pub session_mini: bool,
    /// 模写したい絵を集めたフォルダ（Google ドライブ for デスクトップのフォルダなど）
    pub copy_dir: Option<String>,
    /// 模写の候補を出すフォルダ（絵師ごとのフォルダ名）。空ならすべて（前の版。今は copy_dirs・copy_sel）
    pub copy_group: String,
    /// 模写したい絵を集めたフォルダ（いくつでも）
    pub copy_dirs: Vec<String>,
    /// くじを引くフォルダ（copy_dirs のフォルダか、その中の絵師ごとのフォルダ。いくつでも）
    pub copy_sel: Vec<String>,
    /// 定点観測の最初のお題を用意したか（全部消したあとに、また足さないため）
    pub fixed_seeded: bool,
    /// 今日の画面で選んだ、描く時間（分）。メニューはこの時間で組む
    pub plan_min: u32,
    /// ひな形が無いとき、白紙のキャンバス（PSD）をその日の分だけ作って開く
    pub canvas_auto: bool,
    /// 白紙のキャンバスの大きさ（a4l / a4p / b5l / sq / fhd。psd.rs）
    pub canvas_size: String,
    /// 白紙のキャンバスを作るフォルダ。無ければ ピクチャ\お絵描き練習
    pub canvas_dir: Option<String>,
    /// メニューの区切りと「今日はここまで」で、SAI2 に保存させる（Ctrl+S）
    pub auto_save: bool,
    /// メニューの項目（ウォームアップ・課題・自由描き）ごとに別のキャンバスにする
    pub canvas_per_item: bool,
    /// 前の版の記録（手で付けた完了・箱の数）を、進み具合（ex_progress）に移した
    pub progress_migrated: bool,
    /// スマホ版でも練習する：進み具合を、作品フォルダの phone_note::FILE に書いておく
    pub phone_note: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            watch_dir: None,
            warmup_min: 5,
            drill_min: 10,
            free_min: 15,
            sound: true,
            auto_advance: true,
            always_on_top: false,
            weekly_target: 5,
            min_minutes: 2,
            reminder_on: false,
            reminder_time: "21:00".into(),
            reminder_cue: String::new(),
            sai2_exe: None,
            canvas_template: None,
            mini_on_start: true,
            session_mini: false,
            copy_dir: None,
            copy_group: String::new(),
            copy_dirs: Vec::new(),
            copy_sel: Vec::new(),
            fixed_seeded: false,
            plan_min: 30,
            canvas_auto: true,
            canvas_size: "a4l".into(),
            canvas_dir: None,
            auto_save: true,
            canvas_per_item: true,
            progress_migrated: false,
            phone_note: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct DayRecord {
    pub checks: Checks,
    pub memo: String,
    pub warmup_picks: Vec<String>,
    pub sessions: u32,
    /// ジェスチャードローイングで描いた枚数
    pub gestures: u32,
    /// 頭の角度ドリルで描いた数
    pub heads: u32,
    /// 人体（3D）ドリルで描いたポーズの数
    pub figures: u32,
    /// 決めた分数（既定2分）描いて「今日はOK」になった
    pub ok: bool,
    /// タイマーを動かして描いた秒数
    pub draw_sec: u32,
    /// 休み券を使った日
    pub rest: bool,
    /// お知らせの小窓で「今日は休む」を選んだ日（休み券が無いとき）
    pub quiet: bool,
    /// 始める前の気分（1〜5、0＝未記録）
    pub mood_before: u8,
    /// 描いた後の気分（1〜5、0＝未記録）
    pub mood_after: u8,
    /// 次に描く最初の1枚
    pub next: String,
    /// その日に出した模写の候補（画像のパス）。開き直しても同じ候補を出す
    pub copy_offer: Vec<String>,
    /// その日に候補を引き直した回数
    pub copy_rerolls: u32,
    /// 候補から選んだ絵
    pub copy_pick: String,
    /// 演習の id → その日の「課題」のキャンバスから数えた形の数（progress.js）
    pub drill_counts: BTreeMap<String, DrillCount>,
    /// 演習の id → その日にタイマーでその課題を描いた秒数
    pub drill_sec: BTreeMap<String, u32>,
    /// 数え方（blobs・lines・sets・planes）→ 最後に数えたときの、その日の「課題」のキャンバス全体の数
    pub drill_snap: BTreeMap<String, u32>,
    /// 演習の id → その日の「ウォームアップ」のキャンバスから数えた形の数（progress.js）
    pub warm_counts: BTreeMap<String, u32>,
    /// スマホで撮った紙の絵から読んだ、その日の紙の練習（sync.js）
    pub paper: PaperDay,
}

/// 紙で描いた日のまとめ。足さずに置き換えるので、何度読んでも変わらない
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct PaperDay {
    /// 紙の枚数（0 なら、紙では描いていない）
    pub n: u32,
    /// その日に紙で描いた合計の分
    pub min: u32,
    /// 描いた種類（warmup / drill / free / copy）
    pub kinds: Vec<String>,
}

impl DayRecord {
    /// 描いたと数える日（チェック・ジェスチャー・決めた分数・紙の絵のどれか）。main.js の Habit.practiced と同じ
    pub fn practiced(&self) -> bool {
        let c = &self.checks;
        c.warmup || c.drill || c.free || c.memo || self.gestures > 0 || self.heads > 0 || self.figures > 0 || self.ok || self.paper.n > 0
    }

    /// その日はもうお知らせしなくてよい（描いた・休み券・今日は休む）
    pub fn settled(&self) -> bool {
        self.practiced() || self.rest || self.quiet
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Checks {
    pub warmup: bool,
    pub drill: bool,
    pub free: bool,
    pub memo: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct ArtMeta {
    pub kind: String,
    pub note: String,
    /// 定点観測のお題の id（空なら定点観測の絵ではない）
    pub fixed: String,
}

/// 頭の角度ドリルの1回分
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct HeadDrillRec {
    /// "YYYY-MM-DD"
    pub date: String,
    /// 向き（度）。yaw＋＝画面の右、pitch＋＝上、roll＋＝画面の左にかしげる
    pub yaw: i32,
    pub pitch: i32,
    pub roll: i32,
    /// 難しさ "easy" / "normal" / "hard"
    pub level: String,
    /// お題の見せ方 "figure" / "flash" / "words"
    pub show: String,
    /// 描く時間（秒）
    pub sec: u32,
    /// 自分で付けた点 2＝合っていた / 1＝少しずれた / 0＝大きくずれた
    pub score: u8,
    /// ずれの種類（headdrill.js の TAGS の id）
    pub tags: Vec<String>,
}

/// 人体（3D）ドリルの1回分
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct FigureRec {
    /// "YYYY-MM-DD"
    pub date: String,
    /// ポーズ（figure.js の POSES の id）
    pub pose: String,
    /// 見た角度（度）。yaw 0＝正面・90＝モデルの左側、pitch＋＝見下ろす
    pub yaw: i32,
    pub pitch: i32,
    /// レンズ（35mm 判の焦点距離 mm）
    pub lens: u32,
    /// 難しさ "easy" / "normal" / "hard"
    pub level: String,
    /// お題の見せ方 "look" / "memory"
    pub show: String,
    /// モデル "study"（素体）/ "uniform"（制服）
    pub model: String,
    /// 描く時間（秒）
    pub sec: u32,
    /// 自分で付けた点 2＝合っていた / 1＝少しずれた / 0＝大きくずれた
    pub score: u8,
    /// ずれの種類（figure.js の TAGS の id）
    pub tags: Vec<String>,
}

/// 定点観測のお題。月に1回、同じ条件で描く
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct FixedTheme {
    pub id: String,
    pub name: String,
    /// 何をどう描くか
    pub desc: String,
    /// 描く時間（分）
    pub minutes: u32,
    /// お題を足した日 "YYYY-MM-DD"
    pub added: String,
    /// やめたお題（絵は残す）
    pub archived: bool,
}

/// 模写した原画1枚ぶんの、記憶で描き直す予定（間をあけて描き直す。study.js が計算する）
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Study {
    /// 表示名（ファイル名）
    pub name: String,
    /// 初めて記録した日 "YYYY-MM-DD"
    pub added: String,
    /// 間隔の段（0＝翌日、1＝3日後、2＝7日後、3＝14日後、4＝30日後）
    pub stage: u8,
    /// 次に記憶で描く日。空なら予定なし（覚えた・外した）
    pub due: String,
    /// 最後に描いた日
    pub last: String,
    /// 模写した回数・記憶で描いた回数
    pub copies: u32,
    pub memories: u32,
    /// 30日あけても描けた（予定から卒業）
    pub learned: bool,
    /// 予定から外した
    pub paused: bool,
}

/// 原画と比べて見つけたずれ1回ぶん
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Mistake {
    /// "YYYY-MM-DD"
    pub date: String,
    /// "copy"（模写）/ "memory"（記憶で描いた）
    pub kind: String,
    /// 原画のパス（貼り付けた画像などで分からなければ空）
    pub study: String,
    /// ずれの種類（study.js の MISTAKE_TAGS の id）
    pub tags: Vec<String>,
    pub note: String,
    /// 記憶で描いたとき、思い出せた度合い（1〜3、0＝模写）
    pub recall: u8,
}

/// 線・楕円のチェック（1枚の画像）
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct InkCheck {
    /// 絵を描いた日 "YYYY-MM-DD"（作品の日付。分からなければチェックした日）
    pub date: String,
    /// ファイル名
    pub name: String,
    /// 課題の絵を保存したあとに自動で測ったときの演習の id（手で開いて測った絵は空）
    pub ex: String,
    pub items: Vec<InkItem>,
}

/// 測った楕円・直線1つ
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct InkItem {
    /// "ellipse"（楕円）/ "line"（直線）
    pub kind: String,
    /// 測った値と形（inkcheck.js の結果。err・spread などは %、形は元の画像の画素の座標）
    pub m: BTreeMap<String, f64>,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("保存先フォルダが分かりません: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("保存先フォルダを作れません: {e}"))?;
    Ok(dir)
}

/// 中身を解釈する。メモ帳で「BOM付きUTF-8」で保存されたファイルも読めるよう、先頭の BOM は飛ばす。
/// UTF-8 でない（Shift-JIS で保存し直した等）・JSON として壊れている場合は None。
fn parse(bytes: &[u8]) -> Option<AppState> {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let text = std::str::from_utf8(bytes).ok()?;
    serde_json::from_str(text).ok()
}

/// 記録を読む。
/// - ファイルが無い → 初期状態
/// - 壊れている → 別名（state.broken-日時.json）で退避し、直前の控え（state.json.bak）があればそれを使う
/// - 読み取り自体に失敗（他のアプリが掴んでいる等）→ Err（画面側は保存を止める）
pub fn load(app: &AppHandle) -> Result<AppState, String> {
    load_from(&data_dir(app)?)
}

fn load_from(dir: &Path) -> Result<AppState, String> {
    let path = dir.join("state.json");
    let bak = dir.join("state.json.bak");
    let bytes = match fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            // 本体が無くても控えが残っていれば使う（置き換えの途中で止まった場合など）
            return Ok(fs::read(&bak).ok().and_then(|b| parse(&b)).unwrap_or_default());
        }
        Err(e) => return Err(format!("記録を読めません: {e}")),
    };
    if let Some(s) = parse(&bytes) {
        return Ok(s);
    }
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let broken = dir.join(format!("state.broken-{stamp}.json"));
    fs::rename(&path, &broken).map_err(|e| format!("壊れた記録を退避できません: {e}"))?;
    Ok(fs::read(&bak).ok().and_then(|b| parse(&b)).unwrap_or_default())
}

/// 保存する。一時ファイルに書いてディスクまで書き出し（sync）てから置き換えるので、
/// 書き込み中にアプリが落ちたり電源が切れたりしても、古い記録か新しい記録のどちらかが残る。
/// 置き換える前の記録は state.json.bak として1つ残す。
pub fn save(app: &AppHandle, data: &AppState) -> Result<(), String> {
    save_to(&data_dir(app)?, data)
}

fn save_to(dir: &Path, data: &AppState) -> Result<(), String> {
    let path = dir.join("state.json");
    let tmp = dir.join("state.json.tmp");
    let bak = dir.join("state.json.bak");
    let text = serde_json::to_vec_pretty(data).map_err(|e| e.to_string())?;
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("記録を書けません: {e}"))?;
        f.write_all(&text).map_err(|e| format!("記録を書けません: {e}"))?;
        f.sync_all().map_err(|e| format!("記録を書けません: {e}"))?;
    }
    if path.exists() {
        // 控えは失敗しても保存自体は続ける
        let _ = fs::copy(&path, &bak);
    }
    fs::rename(&tmp, &path).map_err(|e| format!("記録を置き換えられません: {e}"))?;
    Ok(())
}

/// 今の記録を、別の名前（state.〈label〉-日時.json）で残しておく。まだ記録が無ければ何もしない
pub fn keep_copy(app: &AppHandle, label: &str) -> Result<(), String> {
    keep_copy_in(&data_dir(app)?, label)
}

fn keep_copy_in(dir: &Path, label: &str) -> Result<(), String> {
    let path = dir.join("state.json");
    if !path.exists() {
        return Ok(());
    }
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    fs::copy(&path, dir.join(format!("state.{label}-{stamp}.json"))).map_err(|e| format!("記録の控えを作れません: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn missing_file_gives_default() {
        let d = temp_dir("missing");
        let s = load_from(&d).unwrap();
        assert_eq!(s.settings.warmup_min, 5);
        assert!(s.days.is_empty());
    }

    #[test]
    fn save_then_load_roundtrip_and_backup() {
        let d = temp_dir("roundtrip");
        let mut s = AppState { box_count: 12, ..Default::default() };
        save_to(&d, &s).unwrap();
        s.box_count = 13;
        save_to(&d, &s).unwrap();
        assert_eq!(load_from(&d).unwrap().box_count, 13);
        // 控えには1つ前の記録
        assert_eq!(parse(&fs::read(d.join("state.json.bak")).unwrap()).unwrap().box_count, 12);
    }

    #[test]
    fn keeps_a_copy_under_another_name() {
        let d = temp_dir("keep");
        keep_copy_in(&d, "before-move").unwrap(); // まだ記録が無い
        assert_eq!(fs::read_dir(&d).unwrap().count(), 0);
        save_to(&d, &AppState { box_count: 5, ..Default::default() }).unwrap();
        keep_copy_in(&d, "before-move").unwrap();
        let kept: Vec<_> = fs::read_dir(&d).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("state.before-move-")).collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(parse(&fs::read(kept[0].path()).unwrap()).unwrap().box_count, 5);
    }

    #[test]
    fn bom_is_accepted() {
        let d = temp_dir("bom");
        fs::write(d.join("state.json"), b"\xEF\xBB\xBF{\"box_count\": 7}").unwrap();
        assert_eq!(load_from(&d).unwrap().box_count, 7);
    }

    #[test]
    fn non_utf8_is_backed_up_and_bak_is_used() {
        let d = temp_dir("sjis");
        let good = AppState { box_count: 40, ..Default::default() };
        fs::write(d.join("state.json.bak"), serde_json::to_vec(&good).unwrap()).unwrap();
        // Shift-JIS の「箱」を含む、UTF-8 として不正なファイル
        fs::write(d.join("state.json"), b"{\"memo\": \"\x94\xa0\"}").unwrap();
        let s = load_from(&d).unwrap();
        assert_eq!(s.box_count, 40);
        let broken: Vec<_> = fs::read_dir(&d)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("state.broken-"))
            .collect();
        assert_eq!(broken.len(), 1, "壊れたファイルが退避されていない");
        assert!(!d.join("state.json").exists());
    }

    #[test]
    fn old_records_get_new_fields_with_defaults() {
        let d = temp_dir("old");
        fs::write(
            d.join("state.json"),
            r#"{"settings": {"warmup_min": 7}, "days": {"2026-12-11": {"checks": {"warmup": true}, "memo": "x"}}}"#,
        )
        .unwrap();
        let s = load_from(&d).unwrap();
        assert_eq!(s.settings.warmup_min, 7);
        assert_eq!(s.settings.weekly_target, 5);
        assert_eq!(s.settings.min_minutes, 2);
        assert_eq!(s.settings.reminder_time, "21:00");
        assert!(s.settings.mini_on_start);
        assert!(!s.settings.session_mini);
        assert_eq!(s.settings.copy_dir, None);
        let day = &s.days["2026-12-11"];
        assert!(day.practiced() && day.settled());
        assert_eq!(day.mood_before, 0);
        assert!(day.copy_offer.is_empty() && day.copy_rerolls == 0 && day.copy_pick.is_empty());
        assert!(day.paper == PaperDay::default() && !s.settings.phone_note);
    }

    #[test]
    fn paper_days_roundtrip() {
        let d = temp_dir("paper");
        let mut s = AppState::default();
        s.settings.phone_note = true;
        let paper = PaperDay { n: 2, min: 30, kinds: vec!["copy".into(), "drill".into()] };
        s.days.insert("2026-12-24".into(), DayRecord { paper: paper.clone(), ..Default::default() });
        save_to(&d, &s).unwrap();
        let back = load_from(&d).unwrap();
        assert_eq!(back.days["2026-12-24"].paper, paper);
        assert!(back.settings.phone_note);
    }

    #[test]
    fn settled_days() {
        let mut d = DayRecord::default();
        assert!(!d.practiced() && !d.settled());
        d.rest = true;
        assert!(!d.practiced() && d.settled());
        let d = DayRecord { ok: true, ..Default::default() };
        assert!(d.practiced());
        let d = DayRecord { quiet: true, ..Default::default() };
        assert!(d.settled() && !d.practiced());
        let d = DayRecord { gestures: 3, ..Default::default() };
        assert!(d.practiced());
        let d = DayRecord { heads: 2, ..Default::default() };
        assert!(d.practiced());
        let d = DayRecord { figures: 1, ..Default::default() };
        assert!(d.practiced());
        let d = DayRecord { paper: PaperDay { n: 1, ..Default::default() }, ..Default::default() };
        assert!(d.practiced() && d.settled());
    }

    #[test]
    fn studies_and_mistakes_roundtrip_and_default() {
        let d = temp_dir("studies");
        // 古い記録には無い → 空で読める
        fs::write(d.join("state.json"), br#"{"box_count": 3}"#).unwrap();
        let mut s = load_from(&d).unwrap();
        assert!(s.studies.is_empty() && s.mistakes.is_empty());
        s.studies.insert(
            "C:/x/a.png".into(),
            Study { name: "a.png".into(), stage: 1, due: "2026-12-15".into(), copies: 1, memories: 1, ..Default::default() },
        );
        s.mistakes.push(Mistake {
            date: "2026-12-12".into(),
            kind: "memory".into(),
            study: "C:/x/a.png".into(),
            tags: vec!["eye-high".into()],
            note: "目が上".into(),
            recall: 2,
        });
        save_to(&d, &s).unwrap();
        let back = load_from(&d).unwrap();
        assert_eq!(back.studies["C:/x/a.png"].due, "2026-12-15");
        assert_eq!(back.mistakes[0].tags, vec!["eye-high".to_string()]);
        assert_eq!(back.mistakes[0].recall, 2);
        assert!(back.ink_checks.is_empty());
    }

    #[test]
    fn ink_checks_roundtrip() {
        let d = temp_dir("ink");
        let mut s = AppState::default();
        let mut m = BTreeMap::new();
        m.insert("err".to_string(), 1.25);
        m.insert("cx".to_string(), 120.5);
        s.ink_checks.insert(
            "C:/x/楕円.png".into(),
            InkCheck {
                date: "2026-12-13".into(),
                name: "楕円.png".into(),
                ex: String::new(),
                items: vec![InkItem { kind: "ellipse".into(), m }],
            },
        );
        save_to(&d, &s).unwrap();
        let back = load_from(&d).unwrap();
        let c = &back.ink_checks["C:/x/楕円.png"];
        assert_eq!(c.items[0].kind, "ellipse");
        assert_eq!(c.items[0].m["err"], 1.25);
        // 画面から null が来たら読めない（画面側で数にしてから送る）
        assert!(serde_json::from_str::<InkItem>(r#"{"kind":"line","m":{"wob":null}}"#).is_err());
    }

    #[test]
    fn fixed_themes_roundtrip() {
        let d = temp_dir("fixed");
        let mut s = AppState::default();
        assert!(s.fixed_themes.is_empty());
        assert!(!s.settings.fixed_seeded);
        s.settings.fixed_seeded = true;
        s.fixed_themes.push(FixedTheme {
            id: "face".into(),
            name: "顔".into(),
            desc: "正面・斜め・横".into(),
            minutes: 15,
            added: "2026-12-13".into(),
            archived: false,
        });
        s.artworks.insert(
            "2026-12-13_顔.png".into(),
            ArtMeta { kind: "free".into(), note: String::new(), fixed: "face".into() },
        );
        save_to(&d, &s).unwrap();
        let back = load_from(&d).unwrap();
        assert!(back.settings.fixed_seeded);
        assert_eq!(back.fixed_themes[0].minutes, 15);
        assert_eq!(back.artworks["2026-12-13_顔.png"].fixed, "face");
        // 前の版の記録（fixed が無い）も読める
        let old: ArtMeta = serde_json::from_str(r#"{"kind":"copy","note":"x"}"#).unwrap();
        assert_eq!(old.fixed, "");
    }

    #[test]
    fn head_drills_roundtrip() {
        let d = temp_dir("heads");
        let mut s = AppState::default();
        s.head_drills.push(HeadDrillRec {
            date: "2026-12-13".into(),
            yaw: -40,
            pitch: 15,
            roll: 0,
            level: "normal".into(),
            show: "figure".into(),
            sec: 60,
            score: 1,
            tags: vec!["turn-less".into()],
        });
        s.days.entry("2026-12-13".into()).or_default().heads = 3;
        save_to(&d, &s).unwrap();
        let back = load_from(&d).unwrap();
        assert_eq!(back.head_drills[0].yaw, -40);
        assert_eq!(back.head_drills[0].tags, vec!["turn-less".to_string()]);
        assert_eq!(back.days["2026-12-13"].heads, 3);
    }

    #[test]
    fn figure_drills_roundtrip() {
        let d = temp_dir("figures");
        let mut s = AppState::default();
        s.figure_drills.push(FigureRec {
            date: "2026-12-17".into(),
            pose: "walk".into(),
            yaw: 135,
            pitch: -20,
            lens: 35,
            level: "normal".into(),
            show: "memory".into(),
            model: "uniform".into(),
            sec: 120,
            score: 2,
            tags: vec!["balance".into()],
        });
        s.days.entry("2026-12-17".into()).or_default().figures = 2;
        save_to(&d, &s).unwrap();
        let back = load_from(&d).unwrap();
        assert_eq!(back.figure_drills[0].pose, "walk");
        assert_eq!(back.figure_drills[0].lens, 35);
        assert_eq!(back.days["2026-12-17"].figures, 2);
        // 人体ドリルが無かった版の記録も読める
        let old: AppState = serde_json::from_str(r#"{"version":1,"days":{"2026-12-01":{"heads":1}}}"#).unwrap();
        assert!(old.figure_drills.is_empty());
        assert_eq!(old.days["2026-12-01"].figures, 0);
    }

    #[test]
    fn ex_progress_and_drill_counts_roundtrip() {
        let d = temp_dir("progress");
        let mut s = AppState::default();
        s.ex_progress.insert("c250-boxes".into(), ExProgress { learned: true, learned_on: "2026-12-20".into(), sec: 600, adj: -3, legacy: false, done_on: "2026-12-21".into() });
        let day = s.days.entry("2026-12-20".into()).or_default();
        day.drill_counts.insert("c250-boxes".into(), DrillCount { base: 2, last: 9 });
        day.drill_sec.insert("c250-boxes".into(), 95);
        day.drill_snap.insert("lines".into(), 42);
        day.warm_counts.insert("l1-superimposed".into(), 4);
        s.ink_checks.insert("C:/x/oekaki_2026-12-20_課題.psd".into(), InkCheck { date: "2026-12-20".into(), name: "a".into(), ex: "l1-ghosted-lines".into(), items: vec![] });
        s.settings.progress_migrated = true;
        save_to(&d, &s).unwrap();
        let back = load_from(&d).unwrap();
        assert!(back.ex_progress["c250-boxes"].learned);
        assert_eq!(back.ex_progress["c250-boxes"].adj, -3);
        assert_eq!(back.days["2026-12-20"].drill_counts["c250-boxes"].last, 9);
        assert_eq!(back.days["2026-12-20"].drill_sec["c250-boxes"], 95);
        assert_eq!(back.days["2026-12-20"].drill_snap["lines"], 42);
        assert_eq!(back.days["2026-12-20"].warm_counts["l1-superimposed"], 4);
        assert_eq!(back.ex_progress["c250-boxes"].done_on, "2026-12-21");
        assert_eq!(back.ink_checks["C:/x/oekaki_2026-12-20_課題.psd"].ex, "l1-ghosted-lines");
        assert!(back.settings.progress_migrated);
        // 進み具合が無かった版の記録も読める
        let old: AppState = serde_json::from_str(r#"{"version":1,"completed":["l0-read"],"days":{"2026-12-01":{"heads":1}}}"#).unwrap();
        assert!(old.ex_progress.is_empty());
        assert!(old.days["2026-12-01"].drill_counts.is_empty());
        assert!(old.days["2026-12-01"].warm_counts.is_empty());
        assert!(!old.settings.progress_migrated);
    }

    #[test]
    fn pieces_roundtrip() {
        let d = temp_dir("pieces");
        let mut s = AppState::default();
        s.piece_templates.push(PieceTemplate { id: "t1".into(), name: "イベントCG".into(), path: "C:/t/cg.psd".into() });
        s.pieces.push(Piece {
            id: "p1".into(),
            name: "夏の一枚".into(),
            path: "C:/x/oekaki_作品_夏の一枚.psd".into(),
            template: "C:/t/cg.psd".into(),
            template_name: "イベントCG".into(),
            started: "2026-12-23".into(),
            opened: "2026-12-24".into(),
            done: String::new(),
            born: 1_798_000_000_123,
            hidden: true,
        });
        save_to(&d, &s).unwrap();
        let back = load_from(&d).unwrap();
        assert_eq!(back.piece_templates[0].path, "C:/t/cg.psd");
        assert_eq!(back.pieces[0].name, "夏の一枚");
        assert_eq!(back.pieces[0].born, 1_798_000_000_123);
        assert!(back.pieces[0].hidden);
        // 作品が無かった版の記録も読める
        let old: AppState = serde_json::from_str(r#"{"version":1,"box_count":2}"#).unwrap();
        assert!(old.pieces.is_empty() && old.piece_templates.is_empty());
    }

    #[test]
    fn broken_json_without_bak_gives_default() {
        let d = temp_dir("broken");
        fs::write(d.join("state.json"), b"{not json").unwrap();
        let s = load_from(&d).unwrap();
        assert_eq!(s.box_count, 0);
    }
}
