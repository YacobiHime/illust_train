//! 作品フォルダの引っ越し：中身を新しい場所（Google ドライブの中など）へ写す。
//!
//! - 元のフォルダには何もしない（消すのは、利用者が確かめてから自分で）
//! - 新しい場所にもうあるファイルは上書きしない。同じ名前で中身が違うものがあれば、1つも写さずに知らせる
//! - 途中で止まっても、もう一度押せば続きから写せる（写し終えたものは「もうある」になる）
//! - 記録の中の場所を書き換えるのは、全部写し終えたあと（relocate.js）

use crate::state::Settings;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

/// 写している途中のファイルに付ける終わりの部分（写し終えて確かめたら、本当の名前にする）
const PART: &str = ".oekaki-copy";
/// 写さないファイル（Windows・Google ドライブ・macOS がフォルダごとに作るものと、このアプリが新しい場所に書き直すもの）
const JUNK: &[&str] = &["desktop.ini", "thumbs.db", ".ds_store", crate::phone_note::FILE];
/// ドライブの直下のフォルダを選んだときに、その中に作るフォルダ
const FOLDER: &str = "お絵描き練習";

/// 引っ越し元のフォルダ
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Source {
    pub dir: String,
    /// 自分で作ったひな形のあるフォルダのとき、ひな形のファイル名。
    /// ひな形と、そのとなりに作った日付のキャンバス（oekaki_…）だけを写す。中身を全部写すフォルダでは None
    pub template: Option<String>,
}

/// 写す前に調べた結果
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Plan {
    pub from: Vec<Source>,
    /// 新しい場所
    pub to: String,
    /// これから写すファイルの数と大きさ
    pub files: usize,
    pub bytes: u64,
    /// 新しい場所に、同じ中身でもうあるファイルの数
    pub already: usize,
    /// 同じ名前で中身が違うもの（新しい場所から見たパス）。1つでもあれば写さない
    pub conflicts: Vec<String>,
    /// ほかの場所を指しているだけのフォルダ（リンク）。写さない
    pub links: Vec<String>,
}

/// 写し終えた結果
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Moved {
    pub from: Vec<Source>,
    pub to: String,
    pub copied: usize,
    pub already: usize,
    /// 更新日時を移せず、名前にも日付が無いので、並ぶ日が変わる絵
    pub redated: Vec<String>,
    /// 写さなかったリンクのフォルダ（この中を指している記録は、書き換えない）
    pub links: Vec<String>,
}

struct Item {
    src: PathBuf,
    /// 新しい場所の中での位置
    rel: PathBuf,
    len: u64,
    mtime: SystemTime,
}

fn text(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// 見比べるための形（大文字小文字・区切りの違い、\\?\ の頭を気にしない）
fn parts(p: &Path) -> Vec<String> {
    let s = text(p);
    let s = s.strip_prefix(r"\\?\UNC\").map(|r| format!(r"\\{r}")).unwrap_or_else(|| s.trim_start_matches(r"\\?\").to_string());
    s.split(['\\', '/']).filter(|c| !c.is_empty() && *c != ".").map(|c| c.to_lowercase()).collect()
}

/// リンクをたどった本当の場所（まだ無いフォルダは、あるところまでたどる）
fn real(p: &Path) -> PathBuf {
    let mut rest = Vec::new();
    let mut cur = p;
    loop {
        if let Ok(r) = fs::canonicalize(cur) {
            return rest.iter().rev().fold(r, |a, c| a.join(c));
        }
        match (cur.parent(), cur.file_name()) {
            (Some(up), Some(name)) => {
                rest.push(name.to_os_string());
                cur = up;
            }
            _ => return p.to_path_buf(),
        }
    }
}

/// b が a と同じか、a の中にあるか
fn within(a: &Path, b: &Path) -> bool {
    let has = |a: Vec<String>, b: Vec<String>| b.len() >= a.len() && b[..a.len()] == a[..];
    has(parts(a), parts(b)) || has(parts(&real(a)), parts(&real(b)))
}

fn non_empty(s: &Option<String>) -> Option<PathBuf> {
    s.as_deref().map(str::trim).filter(|p| !p.is_empty()).map(PathBuf::from)
}

/// 新しい場所：ドライブの直下（G:\ や G:\マイドライブ）を選んだときは、その中の「お絵描き練習」にする。
/// 直下のままだと、ドライブの中身が全部「作品」に並んでしまうため
pub fn destination(picked: &Path) -> PathBuf {
    let top = !picked.components().any(|c| matches!(c, Component::Normal(_)));
    let name = picked.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    if top || name == "マイドライブ" || name == "my drive" {
        picked.join(FOLDER)
    } else {
        picked.to_path_buf()
    }
}

/// 引っ越すフォルダ：作品の画面で見ているフォルダと、キャンバス・作品を作るフォルダ。
/// 自分で作ったひな形を使っていれば、そのとなりに作ったキャンバスも。default … 作る場所が未設定のときのフォルダ
pub fn sources(s: &Settings, default: Option<PathBuf>) -> Result<Vec<Source>, String> {
    let mut dirs = Vec::new();
    for d in [non_empty(&s.watch_dir), non_empty(&s.canvas_dir)].into_iter().flatten() {
        // 外付けドライブなどをつなぎ忘れたまま、中身の無い引っ越しをしないように
        if !d.is_dir() {
            return Err(format!("今のフォルダが見つかりません：{}　外付けのドライブなら、つないでからもう一度押してください", d.display()));
        }
        dirs.push(d);
    }
    if non_empty(&s.canvas_dir).is_none() {
        dirs.extend(default.filter(|d| d.is_dir()));
    }
    // ほかのフォルダの中にあるものは、まとめて写るので外す
    let mut out: Vec<Source> = Vec::new();
    for (i, d) in dirs.iter().enumerate() {
        let inside = dirs.iter().enumerate().any(|(j, o)| j != i && within(o, d) && (!within(d, o) || j < i));
        if !inside {
            out.push(Source { dir: text(d), template: None });
        }
    }
    if let Some(t) = non_empty(&s.canvas_template) {
        if let (Some(dir), Some(name)) = (t.parent(), t.file_name()) {
            if dir.is_dir() && !out.iter().any(|o| within(Path::new(&o.dir), dir)) {
                out.push(Source { dir: text(dir), template: Some(name.to_string_lossy().into_owned()) });
            }
        }
    }
    Ok(out)
}

/// 写すファイルを集める。読めないフォルダがあれば、写し残しに気づけるようエラーにする
fn collect(root: &Path, dir: &Path, template: Option<&str>, out: &mut Vec<Item>, links: &mut Vec<String>) -> Result<(), String> {
    let fail = |e: io::Error| format!("読めないフォルダがあります：{}（{e}）", dir.display());
    let mut entries = fs::read_dir(dir).map_err(fail)?.collect::<Result<Vec<_>, _>>().map_err(fail)?;
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let path = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if JUNK.contains(&name.to_lowercase().as_str()) || name.ends_with(PART) {
            continue;
        }
        if template.is_some_and(|t| name != t && !name.starts_with("oekaki_")) {
            continue;
        }
        let meta = fs::metadata(&path).map_err(|e| format!("読めないファイルがあります：{}（{e}）", path.display()))?;
        if meta.is_dir() {
            if template.is_some() {
                continue;
            }
            if e.file_type().is_ok_and(|t| t.is_symlink()) {
                links.push(text(&path));
                continue;
            }
            collect(root, &path, None, out, links)?;
            continue;
        }
        out.push(Item {
            rel: path.strip_prefix(root).unwrap_or(&path).to_path_buf(),
            len: meta.len(),
            mtime: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH),
            src: path,
        });
    }
    Ok(())
}

/// 2つのファイルの中身が同じか
fn same(a: &Path, b: &Path) -> io::Result<bool> {
    let (mut fa, mut fb) = (fs::File::open(a)?, fs::File::open(b)?);
    if fa.metadata()?.len() != fb.metadata()?.len() {
        return Ok(false);
    }
    let (mut x, mut y) = (vec![0u8; 1 << 20], vec![0u8; 1 << 20]);
    loop {
        let n = fa.read(&mut x)?;
        if n == 0 {
            return Ok(true);
        }
        match fb.read_exact(&mut y[..n]) {
            Ok(()) if x[..n] == y[..n] => {}
            Ok(()) => return Ok(false),
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(false),
            Err(e) => return Err(e),
        }
    }
}

/// 写す前に調べる：何を写すか・もうあるか・ぶつからないか。何も書き込まない
fn look(mut from: Vec<Source>, to: &Path) -> Result<(Plan, Vec<Item>), String> {
    // もう新しい場所の中にあるフォルダは、写さなくてよい（先に「作る場所」だけ変えてあったときなど）
    let some = !from.is_empty();
    from.retain(|s| !within(to, Path::new(&s.dir)));
    if some && from.is_empty() {
        return Err("今と同じ場所です。別の場所を選んでください".into());
    }
    if let Some(s) = from.iter().find(|s| s.template.is_none() && within(Path::new(&s.dir), to)) {
        return Err(format!("今のフォルダ（{}）の中には引っ越せません。外の場所を選んでください", s.dir));
    }
    let mut plan = Plan { to: text(to), ..Default::default() };
    let mut todo = Vec::new();
    // 新しい場所での位置 → もとのファイル（2つのフォルダに同じ名前があるとき）
    let mut seen: HashMap<String, PathBuf> = HashMap::new();
    for s in &from {
        let root = Path::new(&s.dir);
        let mut items = Vec::new();
        collect(root, root, s.template.as_deref(), &mut items, &mut plan.links)?;
        for it in items {
            let read = |e: io::Error| format!("読めないファイルがあります：{}（{e}）", it.src.display());
            let key = parts(&it.rel).join("/");
            if let Some(first) = seen.get(&key) {
                if !same(&it.src, first).map_err(read)? {
                    plan.conflicts.push(text(&it.rel));
                }
                continue;
            }
            seen.insert(key, it.src.clone());
            let dest = to.join(&it.rel);
            match fs::metadata(&dest) {
                Ok(m) if m.is_file() && m.len() == it.len && same(&it.src, &dest).map_err(read)? => plan.already += 1,
                Ok(_) => plan.conflicts.push(text(&it.rel)),
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    plan.files += 1;
                    plan.bytes += it.len;
                    todo.push(it);
                }
                Err(e) => return Err(format!("新しい場所を読めません：{}（{e}）", dest.display())),
            }
        }
    }
    plan.from = from;
    Ok((plan, todo))
}

pub fn plan(from: Vec<Source>, to: &Path) -> Result<Plan, String> {
    look(from, to).map(|(p, _)| p)
}

/// 更新日時が（ドライブの刻みの違いを除いて）同じか
fn same_time(p: &Path, t: SystemTime) -> bool {
    let Ok(m) = fs::metadata(p).and_then(|m| m.modified()) else { return false };
    m.duration_since(t).or_else(|_| t.duration_since(m)).is_ok_and(|d| d <= Duration::from_secs(2))
}

/// 1つ写す：別の名前で書いて、読み直して中身を確かめてから、本当の名前にする。→ 更新日時も移せたか
fn copy_one(it: &Item, dest: &Path) -> io::Result<bool> {
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut part = dest.as_os_str().to_os_string();
    part.push(PART);
    let part = PathBuf::from(part);
    let done = (|| {
        let mut out = fs::File::create(&part)?;
        io::copy(&mut fs::File::open(&it.src)?, &mut out)?;
        out.flush()?;
        out.sync_all()?;
        let _ = out.set_modified(it.mtime);
        drop(out);
        let now = fs::metadata(&it.src)?;
        if now.len() != it.len || now.modified().is_ok_and(|m| m != it.mtime) {
            return Err(io::Error::other("写している間に、元のファイルが変わりました"));
        }
        if !same(&it.src, &part)? {
            return Err(io::Error::other("写したものの中身が、元と違います"));
        }
        // 調べたあとに同じ名前のファイルができていたら、上書きしない
        if dest.exists() {
            return Err(io::Error::other("同じ名前のファイルが、写している間にできました"));
        }
        fs::rename(&part, dest)
    })();
    if let Err(e) = done {
        let _ = fs::remove_file(&part);
        return Err(e);
    }
    if !same_time(dest, it.mtime) {
        let _ = fs::File::options().write(true).open(dest).and_then(|f| f.set_modified(it.mtime));
    }
    Ok(same_time(dest, it.mtime))
}

/// 今あるファイルの一覧（場所・大きさ・更新日時）。写している間に変わっていないかを見比べるため
fn listing(from: &[Source]) -> Result<Vec<(PathBuf, u64, SystemTime)>, String> {
    let mut items = Vec::new();
    for s in from {
        collect(Path::new(&s.dir), Path::new(&s.dir), s.template.as_deref(), &mut items, &mut Vec::new())?;
    }
    Ok(items.into_iter().map(|i| (i.src, i.len, i.mtime)).collect())
}

/// 写す。progress … (写した数, 全部の数, 写した大きさ, 全部の大きさ)
pub fn run(from: Vec<Source>, to: &Path, mut progress: impl FnMut(usize, usize, u64, u64)) -> Result<Moved, String> {
    let mine: Vec<Source> = from.iter().filter(|s| !within(to, Path::new(&s.dir))).cloned().collect();
    let before = listing(&mine)?;
    let (plan, todo) = look(from, to)?;
    if !plan.conflicts.is_empty() {
        return Err(format!("同じ名前で中身の違うファイルがあるので、写しませんでした：{}", plan.conflicts.join("、")));
    }
    fs::create_dir_all(to).map_err(|e| format!("新しい場所にフォルダを作れませんでした（{e}）"))?;
    let mut moved = Moved { from: plan.from, to: plan.to, already: plan.already, links: plan.links, ..Default::default() };
    let mut bytes = 0;
    progress(0, todo.len(), 0, plan.bytes);
    for it in &todo {
        let kept = copy_one(it, &to.join(&it.rel))
            .map_err(|e| format!("「{}」を写せませんでした（{e}）。元の絵と記録はそのままです。もう一度押すと、続きから写します", it.rel.display()))?;
        if !kept && crate::artworks::date_from_name(&it.rel.file_name().unwrap_or_default().to_string_lossy()).is_none() {
            moved.redated.push(text(&it.rel));
        }
        moved.copied += 1;
        bytes += it.len;
        progress(moved.copied, todo.len(), bytes, plan.bytes);
    }
    // 写し終えたあとで描き足した絵があると、古いほうを使い続けてしまう。引っ越したことにせず、やり直してもらう
    let after = listing(&mine)?;
    if after != before {
        let name = after.iter().find(|x| !before.contains(x)).or_else(|| before.iter().find(|x| !after.contains(x)));
        let name = name.map(|x| text(&x.0)).unwrap_or_default();
        return Err(format!("写している間に、元のフォルダの絵が変わりました：{name}　元の絵と記録はそのままです。ほかのアプリで描いていないか確かめて、もう一度押してください"));
    }
    Ok(moved)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-relocate-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn put(p: &Path, body: &str) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, body).unwrap();
    }
    #[test]
    fn changes_during_the_copy_stop_the_move() {
        let base = temp("changed");
        let (old, new) = (base.join("old"), base.join("new"));
        put(&old.join("a.psd"), "v1");
        put(&old.join("b.psd"), "b");
        // 写したあとの絵に描き足した
        let e = run(all(&old), &new, |n, _, _, _| if n == 1 { put(&old.join("a.psd"), "v2 edited") }).unwrap_err();
        assert!(e.contains("a.psd") && e.contains("元の絵と記録はそのまま"), "{e}");
        // 描き足したほうを選べるように、ぶつかったものとして出る。新しい場所のほうの名前を変えれば続けられる
        assert_eq!(plan(all(&old), &new).unwrap().conflicts, vec!["a.psd".to_string()]);
        fs::rename(new.join("a.psd"), new.join("a_前.psd")).unwrap();
        // 途中で絵が増えた
        let e = run(all(&old), &new, |n, _, _, _| if n == 1 { put(&old.join("late.png"), "x") }).unwrap_err();
        assert!(e.contains("late.png"), "{e}");
        run(all(&old), &new, quiet).unwrap();
        assert_eq!((read(&new.join("a.psd")), read(&new.join("late.png"))), ("v2 edited".into(), "x".into()));
        let _ = fs::remove_dir_all(&base);
    }

    fn all(dir: &Path) -> Vec<Source> {
        vec![Source { dir: text(dir), template: None }]
    }
    fn quiet(_: usize, _: usize, _: u64, _: u64) {}
    fn read(p: &Path) -> String {
        fs::read_to_string(p).unwrap()
    }

    #[test]
    fn copies_everything_and_keeps_the_old_folder() {
        let base = temp("copy");
        let (old, new) = (base.join("old"), base.join("drive/お絵描き練習"));
        put(&old.join("oekaki_2026-12-16_課題.psd"), "a");
        put(&old.join("sub/深い/絵.png"), "bb");
        put(&old.join("oekaki_作品_夏.sai2"), "ccc");
        put(&old.join("desktop.ini"), "x");
        put(&old.join(crate::phone_note::FILE), "old note");
        let t = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        fs::File::options().write(true).open(old.join("sub/深い/絵.png")).unwrap().set_modified(t).unwrap();
        // スマホのスキャンが先に入っている
        put(&new.join("oekaki_2026-12-24_課題_紙1.jpg"), "scan");
        put(&new.join("desktop.ini"), "drive");
        put(&new.join(crate::phone_note::FILE), "new note");

        let p = plan(all(&old), &new).unwrap();
        assert_eq!((p.files, p.bytes, p.already), (3, 6, 0));
        assert!(p.conflicts.is_empty() && p.links.is_empty());
        assert_eq!(fs::read_dir(&new).unwrap().count(), 3, "調べるだけでは何も書かない");

        let mut seen = Vec::new();
        let m = run(all(&old), &new, |a, b, c, d| seen.push((a, b, c, d))).unwrap();
        assert_eq!((m.copied, m.already), (3, 0));
        assert!(m.redated.is_empty());
        assert_eq!(seen.first(), Some(&(0, 3, 0, 6)));
        assert_eq!(seen.last(), Some(&(3, 3, 6, 6)));
        assert_eq!(read(&new.join("sub/深い/絵.png")), "bb");
        assert_eq!(fs::metadata(new.join("sub/深い/絵.png")).unwrap().modified().unwrap(), t);
        assert_eq!(read(&new.join("oekaki_2026-12-24_課題_紙1.jpg")), "scan");
        assert_eq!(read(&new.join("desktop.ini")), "drive");
        assert_eq!(read(&new.join(crate::phone_note::FILE)), "new note", "スマホ用の進み具合は写さない（ぶつからない）");
        assert_eq!(fs::read_dir(&new).unwrap().count(), 6, "途中のファイルが残っていない");
        assert_eq!(read(&old.join("oekaki_2026-12-16_課題.psd")), "a");
        // もう一度やっても、何も変わらない
        let again = run(all(&old), &new, quiet).unwrap();
        assert_eq!((again.copied, again.already), (0, 3));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn stops_before_writing_when_names_clash() {
        let base = temp("clash");
        let (old, new) = (base.join("old"), base.join("new"));
        put(&old.join("a.png"), "1");
        put(&old.join("b.png"), "same");
        put(&old.join("c.png"), "old");
        put(&new.join("b.png"), "same");
        put(&new.join("c.png"), "new");
        let p = plan(all(&old), &new).unwrap();
        assert_eq!((p.files, p.already), (1, 1));
        assert_eq!(p.conflicts, vec!["c.png"]);
        assert!(run(all(&old), &new, quiet).unwrap_err().contains("c.png"));
        assert!(!new.join("a.png").exists(), "1つも写さない");
        assert_eq!(read(&new.join("c.png")), "new");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn continues_after_an_interrupted_copy() {
        let base = temp("resume");
        let (old, new) = (base.join("old"), base.join("new"));
        put(&old.join("a.png"), "1");
        put(&old.join("b.png"), "22");
        put(&new.join("a.png"), "1");
        put(&new.join(format!("b.png{PART}")), "2"); // 書きかけ
        let m = run(all(&old), &new, quiet).unwrap();
        assert_eq!((m.copied, m.already), (1, 1));
        assert_eq!(read(&new.join("b.png")), "22");
        assert!(!new.join(format!("b.png{PART}")).exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn failed_copy_leaves_no_partial_file() {
        let base = temp("fail");
        let (old, new) = (base.join("old"), base.join("new"));
        put(&old.join("sub/a.png"), "1");
        put(&new.join("sub"), "ここはファイル"); // フォルダを作れない
        assert!(run(all(&old), &new, quiet).is_err());
        assert_eq!(fs::read_dir(&new).unwrap().count(), 1);
        // 写している間に、元が変わった
        let it = Item { src: old.join("sub/a.png"), rel: "a.png".into(), len: 9, mtime: SystemTime::UNIX_EPOCH };
        assert!(copy_one(&it, &new.join("a.png")).is_err());
        assert_eq!(fs::read_dir(&new).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn refuses_the_same_or_nested_folders() {
        let base = temp("nest");
        let old = base.join("a/old");
        put(&old.join("a.png"), "1");
        assert!(plan(all(&old), &old).unwrap_err().contains("同じ場所"));
        assert!(plan(all(&old), &base.join("a/OLD/")).unwrap_err().contains("同じ場所"));
        assert!(plan(all(&old), &old.join("new")).unwrap_err().contains("中には"));
        assert!(plan(all(&old), &base.join("a")).unwrap_err().contains("同じ場所"));
        // 「作る場所」だけ先に新しい場所にしてあったら、残りだけ写す
        let drive = base.join("drive");
        put(&drive.join("b.png"), "2");
        let p = plan([all(&old), all(&drive)].concat(), &drive).unwrap();
        assert_eq!((p.files, p.from), (1, all(&old)));
        assert!(plan(all(&old), &base.join("a/old2")).is_ok(), "名前の頭が同じだけなら別のフォルダ");
        #[cfg(unix)]
        {
            // 別の名前で同じ場所を指している
            std::os::unix::fs::symlink(&old, base.join("link")).unwrap();
            assert!(plan(all(&old), &base.join("link")).unwrap_err().contains("同じ場所"));
            assert!(plan(all(&old), &base.join("link/new/x")).unwrap_err().contains("中には"));
            // 中にあるリンクのフォルダは写さずに知らせる
            fs::create_dir_all(base.join("other")).unwrap();
            std::os::unix::fs::symlink(base.join("other"), old.join("ln")).unwrap();
            let p = plan(all(&old), &base.join("b")).unwrap();
            assert_eq!((p.files, p.links.len()), (1, 1));
        }
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn finds_the_folders_to_move() {
        let base = temp("sources");
        let (watch, canvas, default, tdir) = (base.join("w"), base.join("w/c"), base.join("d"), base.join("t"));
        for d in [&watch, &canvas, &default, &tdir] {
            fs::create_dir_all(d).unwrap();
        }
        let dirs = |s: &Settings| -> Vec<String> { sources(s, Some(default.clone())).unwrap().into_iter().map(|s| s.dir).collect() };
        let set = |p: &Path| Some(text(p));
        // 何も選んでいなければ、いつものフォルダ
        assert_eq!(dirs(&Settings::default()), vec![text(&default)]);
        // 同じフォルダは1つに
        assert_eq!(dirs(&Settings { watch_dir: set(&default), ..Default::default() }), vec![text(&default)]);
        // 中にあるフォルダは、まとめて写る
        let s = Settings { watch_dir: set(&watch), canvas_dir: set(&canvas), ..Default::default() };
        assert_eq!(dirs(&s), vec![text(&watch)]);
        let s = Settings { watch_dir: set(&canvas), canvas_dir: set(&watch), ..Default::default() };
        assert_eq!(dirs(&s), vec![text(&watch)]);
        // 別々なら両方
        let s = Settings { watch_dir: set(&watch), ..Default::default() };
        assert_eq!(dirs(&s), vec![text(&watch), text(&default)]);
        // つないでいないドライブ
        let s = Settings { watch_dir: set(&base.join("none")), ..Default::default() };
        assert!(sources(&s, None).unwrap_err().contains("見つかりません"));
        // まだ何も描いていない
        assert_eq!(sources(&Settings::default(), Some(base.join("none"))).unwrap(), vec![]);

        // ひな形のとなりのキャンバス：ひな形と oekaki_ だけ
        for (n, b) in [("紙.sai2", "t"), ("oekaki_2026-12-16.sai2", "c"), ("ほかの絵.sai2", "x"), ("sub/oekaki_1.png", "x")] {
            put(&tdir.join(n), b);
        }
        let s = Settings { canvas_template: set(&tdir.join("紙.sai2")), ..Default::default() };
        let from = sources(&s, Some(base.join("none"))).unwrap();
        assert_eq!(from, vec![Source { dir: text(&tdir), template: Some("紙.sai2".into()) }]);
        let new = tdir.join("new"); // ひな形のフォルダの中へは引っ越せる
        assert_eq!(run(from, &new, quiet).unwrap().copied, 2);
        assert!(new.join("紙.sai2").is_file() && new.join("oekaki_2026-12-16.sai2").is_file());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn same_name_in_two_folders() {
        let base = temp("two");
        let (a, b, new) = (base.join("a"), base.join("b"), base.join("new"));
        put(&a.join("x.png"), "1");
        put(&b.join("x.png"), "1");
        put(&b.join("y.png"), "2");
        let from = || [all(&a), all(&b)].concat();
        assert_eq!(plan(from(), &new).unwrap().files, 2);
        put(&b.join("x.png"), "3");
        assert_eq!(plan(from(), &new).unwrap().conflicts, vec!["x.png"]);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn drive_root_gets_its_own_folder() {
        assert_eq!(destination(Path::new("/")), Path::new("/お絵描き練習"));
        assert_eq!(destination(Path::new("/g/マイドライブ")), Path::new("/g/マイドライブ/お絵描き練習"));
        assert_eq!(destination(Path::new("/g/My Drive")), Path::new("/g/My Drive/お絵描き練習"));
        assert_eq!(destination(Path::new("/g/マイドライブ/絵")), Path::new("/g/マイドライブ/絵"));
        assert_eq!(parts(Path::new(r"\\?\G:\マイドライブ\A")), parts(Path::new("g:/マイドライブ/a/")));
    }
}
