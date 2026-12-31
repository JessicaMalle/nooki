use crate::models::{NookiConfig, SpaceEntry, SpaceKind, TicketStorageMode};
use serde::{Deserialize, Serialize};
use std::path::Path;
use uuid::Uuid;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ProjectLayout {
    pub managed: bool,
    pub roots: Vec<SpaceEntry>,
}

/// Read-only, local report. Avoid including paths or credentials in the report.
pub fn inventory(cfg: &NookiConfig) -> Vec<serde_json::Value> {
    cfg.spaces.iter().filter(|s|s.kind==SpaceKind::Project).map(|s|{
        let path=Path::new(&s.path);
        serde_json::json!({
            "id":s.id, "name":s.name, "group":s.group_id, "grimoire":s.linked_grimoire_id,
            "tickets":s.tickets_storage, "available":path.is_dir(), "git":path.join(".git").exists(),
            "managed":managed(cfg,&s.id),
            "additionalRoots":cfg.project_layouts.get(&s.id).map_or(0,|l|l.roots.len())
        })
    }).collect()
}

fn entry(path: String, name: String, id: String) -> SpaceEntry {
    SpaceEntry {
        id,
        path,
        name,
        kind: SpaceKind::Project,
        color: None,
        emoji: None,
        icon_file: None,
        lucide_icon: None,
        push_target: "__all__".into(),
        pinned: false,
        group_id: None,
        sort_order: 0,
        pinned_paths: vec![],
        auto_sync_enabled: false,
        auto_sync_interval_secs: 300,
        linked_grimoire_id: None,
        tickets_storage: TicketStorageMode::Private,
        last_opened_at: None,
    }
}

/// A managed document directory is never a working directory for a terminal.
pub fn create(cfg: &mut NookiConfig, base: &Path, name: &str) -> Result<String, String> {
    let name = crate::rename::validate_display_name(name)?;
    let id = Uuid::new_v4().to_string();
    let dir = base.join("projects").join(&id);
    crate::fsutil::ensure_private_dir(&dir)?;
    let mut project = entry(
        dir.canonicalize()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .into_owned(),
        name,
        id.clone(),
    );
    project.color = Some(crate::icons::pick_space_color(cfg.spaces.len()));
    project.sort_order = cfg.spaces.len() as i32;
    cfg.spaces.push(project);
    cfg.project_layouts.entry(id.clone()).or_default().managed = true;
    cfg.active_space_id = Some(id.clone());
    Ok(id)
}

pub fn managed(cfg: &NookiConfig, id: &str) -> bool {
    cfg.project_layouts
        .get(id)
        .is_some_and(|layout| layout.managed)
}

pub fn root<'a>(cfg: &'a NookiConfig, id: &str) -> Result<&'a SpaceEntry, String> {
    if let Some(s) = cfg.spaces.iter().find(|s| s.id == id) {
        return Ok(s);
    }
    let s = cfg
        .project_layouts
        .values()
        .flat_map(|l| &l.roots)
        .find(|s| s.id == id)
        .ok_or("Cible retirée du projet. Choisis un autre dossier.")?;
    let path = Path::new(&s.path);
    if !path.is_dir() || path.canonicalize().as_deref().ok() != Some(path) {
        return Err("Dossier déplacé ou indisponible. Rattache-le au projet.".into());
    }
    Ok(s)
}

pub fn root_mut<'a>(cfg: &'a mut NookiConfig, id: &str) -> Result<&'a mut SpaceEntry, String> {
    root(cfg, id)?;
    cfg.spaces
        .iter_mut()
        .chain(cfg.project_layouts.values_mut().flat_map(|l| &mut l.roots))
        .find(|s| s.id == id)
        .ok_or_else(|| "Cible inconnue".into())
}

/// Worktree IDs are stable selection tokens. Rebinding issues a new token so
/// stale IPC from a different window cannot write into the replacement.
pub fn attach(
    cfg: &mut NookiConfig,
    project: &str,
    path: &Path,
    replace: Option<&str>,
) -> Result<String, String> {
    let owner = crate::config::find_space_by_id(cfg, project)?;
    if owner.kind != SpaceKind::Project {
        return Err("Projet requis".into());
    }
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if !path.is_dir() || path.file_name().is_none() {
        return Err("Sélectionne un dossier de travail.".into());
    }
    if cfg
        .spaces
        .iter()
        .chain(cfg.project_layouts.values().flat_map(|l| &l.roots))
        .any(|s| {
            s.id != replace.unwrap_or("")
                && (Path::new(&s.path) == path
                    || Path::new(&s.path).canonicalize().ok().as_ref() == Some(&path))
        })
    {
        return Err("Ce dossier est déjà associé à un projet.".into());
    }
    let layout = cfg.project_layouts.entry(project.into()).or_default();
    let id = format!("{}::root:{}", project, Uuid::new_v4());
    let name = path.file_name().unwrap().to_string_lossy().into_owned();
    let extra = entry(path.to_string_lossy().into_owned(), name, id.clone());
    if let Some(old) = replace {
        let slot = layout
            .roots
            .iter_mut()
            .find(|s| s.id == old)
            .ok_or("Association introuvable")?;
        *slot = extra;
    } else {
        layout.roots.push(extra);
    }
    Ok(id)
}

pub fn detach(cfg: &mut NookiConfig, project: &str, id: &str) -> Result<(), String> {
    let layout = cfg
        .project_layouts
        .get_mut(project)
        .ok_or("Projet inconnu")?;
    let index = layout
        .roots
        .iter()
        .position(|s| s.id == id)
        .ok_or("Dossier déjà retiré")?;
    layout.roots.remove(index);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn managed_project_has_no_clone_and_survives_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let mut cfg = NookiConfig::default();
        let a = create(&mut cfg, tmp.path(), "Studio").unwrap();
        let b = create(&mut cfg, tmp.path(), "Studio").unwrap();
        assert_ne!(a, b);
        let cfg: NookiConfig = serde_json::from_slice(&serde_json::to_vec(&cfg).unwrap()).unwrap();
        assert!(managed(&cfg, &a));
        assert!(cfg.project_layouts[&a].roots.is_empty());
        assert!(!Path::new(&root(&cfg, &a).unwrap().path)
            .join(".git")
            .exists());
    }
    #[test]
    fn two_clones_back_to_zero_preserves_documents_and_indexes() {
        let tmp = tempfile::tempdir().unwrap();
        let mut cfg = NookiConfig::default();
        let project = create(&mut cfg, tmp.path(), "Projet").unwrap();
        let docs = Path::new(&cfg.spaces[0].path).join("draft.md");
        std::fs::write(&docs, "offline").unwrap();
        let mut ids = vec![];
        for name in ["service", "interface"] {
            let path = tmp.path().join(name);
            std::fs::create_dir_all(path.join(".git")).unwrap();
            std::fs::write(path.join(".git/index"), name).unwrap();
            std::fs::write(path.join("local.md"), "uncommitted").unwrap();
            ids.push(attach(&mut cfg, &project, &path, None).unwrap());
        }
        let mut cfg: NookiConfig =
            serde_json::from_slice(&serde_json::to_vec(&cfg).unwrap()).unwrap();
        for id in ids {
            let root = super::root(&cfg, &id).unwrap().clone();
            detach(&mut cfg, &project, &id).unwrap();
            let dir = Path::new(&root.path);
            assert_eq!(
                std::fs::read_to_string(dir.join(".git/index")).unwrap(),
                root.name
            );
            assert_eq!(
                std::fs::read_to_string(dir.join("local.md")).unwrap(),
                "uncommitted"
            );
        }
        assert_eq!(std::fs::read_to_string(docs).unwrap(), "offline");
        assert!(cfg.project_layouts[&project].roots.is_empty());
        assert!(managed(&cfg, &project))
    }
    #[test]
    fn real_clones_keep_staged_and_unstaged_work_when_moved_and_detached() {
        let tmp = tempfile::tempdir().unwrap();
        let git = |cwd: &Path, args: &[&str]| {
            let result = std::process::Command::new("git")
                .current_dir(cwd)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("HOME", tmp.path())
                .env("XDG_CONFIG_HOME", tmp.path())
                .env_remove("GIT_DIR")
                .env_remove("GIT_INDEX_FILE")
                .env_remove("GIT_WORK_TREE")
                .args([
                    "-c",
                    "user.name=Nooki",
                    "-c",
                    "user.email=test@example.invalid",
                    "-c",
                    "core.autocrlf=false",
                ])
                .args(args)
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            result.stdout
        };
        git(tmp.path(), &["init", "source"]);
        let source = tmp.path().join("source");
        std::fs::write(source.join("draft.md"), "initial").unwrap();
        git(&source, &["add", "draft.md"]);
        git(&source, &["commit", "-m", "init"]);
        let mut cfg = NookiConfig::default();
        let project = create(&mut cfg, tmp.path(), "Projet").unwrap();
        let mut clones = vec![];
        for name in ["api", "ui"] {
            git(tmp.path(), &["clone", "--no-hardlinks", "source", name]);
            let path = tmp.path().join(name);
            git(&path, &["remote", "add", "second", "../source"]);
            std::fs::write(path.join("draft.md"), name).unwrap();
            git(&path, &["add", "draft.md"]);
            std::fs::write(path.join("draft.md"), "working").unwrap();
            let index = std::fs::read(path.join(".git/index")).unwrap();
            let id = attach(&mut cfg, &project, &path, None).unwrap();
            assert!(attach(&mut cfg, &project, &path, None).is_err());
            clones.push((id, path, index, name));
        }
        assert_eq!(cfg.project_layouts[&project].roots.len(), 2);
        for (old, path, index, name) in clones {
            let moved = tmp.path().join(format!("{name}-moved"));
            std::fs::rename(path, &moved).unwrap();
            assert!(root(&cfg, &old).is_err());
            let id = attach(&mut cfg, &project, &moved, Some(&old)).unwrap();
            assert!(root(&cfg, &old).is_err());
            detach(&mut cfg, &project, &id).unwrap();
            assert_eq!(std::fs::read(moved.join(".git/index")).unwrap(), index);
            assert_eq!(git(&moved, &["show", ":draft.md"]), name.as_bytes());
            assert_eq!(std::fs::read(moved.join("draft.md")).unwrap(), b"working");
        }
        assert!(cfg.project_layouts[&project].roots.is_empty());
    }
    #[test]
    fn old_project_remains_primary_across_attach_move_and_detach() {
        let tmp = tempfile::tempdir().unwrap();
        let mut cfg:NookiConfig=serde_json::from_str(r#"{"config_version":1,"spaces":[{"kind":"project","id":"legacy","name":"Board","path":"missing","group_id":"g","linked_grimoire_id":"notes"}]}"#).unwrap();
        let snapshot = serde_json::to_value(&cfg.spaces).unwrap();
        for d in ["one", "two"] {
            std::fs::create_dir(tmp.path().join(d)).unwrap();
        }
        let one = tmp.path().join("one");
        std::fs::write(one.join("untouched"), "work").unwrap();
        let a = attach(&mut cfg, "legacy", &one, None).unwrap();
        assert!(attach(&mut cfg, "legacy", &one.join("."), None).is_err());
        let b = attach(&mut cfg, "legacy", &tmp.path().join("two"), None).unwrap();
        let to = tmp.path().join("moved");
        std::fs::rename(one, &to).unwrap();
        assert!(root(&cfg, &a).is_err());
        let c = attach(&mut cfg, "legacy", &to, Some(&a)).unwrap();
        assert!(root(&cfg, &a).is_err());
        assert_ne!(root(&cfg, &c).unwrap().path, root(&cfg, &b).unwrap().path);
        detach(&mut cfg, "legacy", &c).unwrap();
        detach(&mut cfg, "legacy", &b).unwrap();
        assert!(root(&cfg, &b).is_err());
        assert_eq!(
            std::fs::read_to_string(to.join("untouched")).unwrap(),
            "work"
        );
        assert_eq!(snapshot, serde_json::to_value(&cfg.spaces).unwrap());
    }
}
