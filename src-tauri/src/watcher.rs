use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use nooki_core::models::SpaceKind;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

const INTERNAL_WRITE_SUPPRESS_WINDOW: Duration = Duration::from_millis(900);

#[derive(Debug, Clone, Serialize)]
pub struct SpaceFsEvent {
    pub space_id: String,
    pub kind: String, // "docs" | "notes" | "dump" | "git"
    pub paths: Vec<String>,
}

struct WatchedSpace {
    watcher: RecommendedWatcher,
    _root: PathBuf,
    watched_dirs: HashSet<PathBuf>,
    last_internal_write: Arc<Mutex<Option<Instant>>>,
}

#[derive(Default)]
pub struct MultiSpaceWatcher {
    spaces: Mutex<HashMap<String, WatchedSpace>>,
    window_bindings: Mutex<HashMap<String, String>>,
}

fn is_ignored_dir(path: &Path) -> bool {
    path.components().any(|component| {
        matches!(
            component,
            Component::Normal(name)
                if name == "node_modules"
                    || name == "target"
                    || name == "dist"
                    || name == ".venv"
                    || name == "coverage"
        )
    })
}

fn is_temp_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.ends_with(".tmp") || n == ".DS_Store")
        .unwrap_or(false)
}

#[cfg(test)]
fn classify_event_path(
    root: &Path,
    path: &Path,
    space_kind: SpaceKind,
) -> Option<(String, String)> {
    classify_event_path_with_private_board(root, None, path, space_kind)
}

fn classify_event_path_with_private_board(
    root: &Path,
    private_board_dir: Option<&Path>,
    path: &Path,
    space_kind: SpaceKind,
) -> Option<(String, String)> {
    if is_ignored_dir(path) || is_temp_file(path) {
        return None;
    }
    if let Some(priv_dir) = private_board_dir {
        if let Ok(rel_priv) = path.strip_prefix(priv_dir) {
            let rel_str = rel_priv.to_string_lossy().replace('\\', "/");
            if rel_str == "board.json"
                || (rel_str.starts_with("tickets/") && rel_str.ends_with(".md"))
            {
                return Some(("tickets".to_string(), rel_str));
            }
            return None;
        }
    }
    let rel = path
        .strip_prefix(root)
        .ok()?
        .to_string_lossy()
        .replace('\\', "/");
    if rel.is_empty() {
        return None;
    }
    if rel == ".nooki/board.json" || (rel.starts_with(".nooki/tickets/") && rel.ends_with(".md")) {
        return Some(("tickets".to_string(), rel));
    }
    if rel.starts_with(".git/") {
        if rel == ".git/HEAD" || rel == ".git/index" || rel.starts_with(".git/refs/") {
            return Some(("git".to_string(), rel));
        }
        return None;
    }

    let is_md = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("md"))
        .unwrap_or(false);
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");

    match space_kind {
        SpaceKind::Project => {
            if is_md || file_name == "docnook.json" {
                Some(("docs".to_string(), rel))
            } else {
                Some(("git".to_string(), rel))
            }
        }
        SpaceKind::Grimoire => {
            if is_md || file_name == ".notenook.json" {
                Some(("notes".to_string(), rel))
            } else {
                None
            }
        }
        SpaceKind::Sanctuary => {
            if is_md || file_name == ".notenook.json" {
                Some(("dump".to_string(), rel))
            } else {
                None
            }
        }
    }
}

impl MultiSpaceWatcher {
    /// Suppresses watcher echoes triggered by Nooki's own atomic writes on a specific space.
    pub fn mark_internal_write(&self, space_id: &str) {
        if let Ok(guard) = self.spaces.lock() {
            if let Some(entry) = guard.get(space_id) {
                if let Ok(mut ts) = entry.last_internal_write.lock() {
                    *ts = Some(Instant::now());
                }
            }
        }
    }

    /// Ensures an additional directory (e.g. newly created `.nooki/` or private board dir)
    /// is actively watched for the given space.
    pub fn ensure_path_watched(&self, space_id: &str, dir: &Path) {
        if !dir.is_dir() {
            return;
        }
        if let Ok(mut guard) = self.spaces.lock() {
            if let Some(entry) = guard.get_mut(space_id) {
                if entry.watched_dirs.insert(dir.to_path_buf()) {
                    let _ = entry.watcher.watch(dir, RecursiveMode::Recursive);
                }
            }
        }
    }

    /// Binds a window label to watch a specific space (multiple windows can watch different spaces
    /// or share the same watched space simultaneously).
    pub fn watch_space_for_window(
        &self,
        app: AppHandle,
        window_label: String,
        space_id: String,
        space_path: &Path,
        space_kind: SpaceKind,
    ) -> Result<(), String> {
        if !space_path.is_dir() {
            return Ok(());
        }

        let old_space_id = {
            let mut bindings = self
                .window_bindings
                .lock()
                .map_err(|_| "Verrou bindings watcher corrompu".to_string())?;
            bindings.insert(window_label, space_id.clone())
        };

        if let Some(old_id) = old_space_id {
            if old_id != space_id {
                self.prune_if_unused(&old_id);
            }
        }

        let mut spaces = self
            .spaces
            .lock()
            .map_err(|_| "Verrou watcher corrompu".to_string())?;
        if spaces.contains_key(&space_id) {
            return Ok(());
        }

        let suppress_ref = Arc::new(Mutex::new(None::<Instant>));
        let suppress_worker = Arc::clone(&suppress_ref);
        let (sender, receiver) = mpsc::channel::<(String, String)>();
        let worker_app = app.clone();
        let worker_space_id = space_id.clone();

        thread::spawn(move || {
            while let Ok(first) = receiver.recv() {
                let mut by_kind: HashMap<String, HashSet<String>> = HashMap::new();
                by_kind.entry(first.0).or_default().insert(first.1);
                loop {
                    match receiver.recv_timeout(Duration::from_millis(600)) {
                        Ok((k, p)) => {
                            by_kind.entry(k).or_default().insert(p);
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {
                            let is_self_echo = suppress_worker
                                .lock()
                                .ok()
                                .and_then(|g| *g)
                                .map(|ts| ts.elapsed() < INTERNAL_WRITE_SUPPRESS_WINDOW)
                                .unwrap_or(false);
                            if !is_self_echo {
                                for (kind, path_set) in by_kind {
                                    let paths: Vec<String> = path_set.into_iter().collect();
                                    let payload = SpaceFsEvent {
                                        space_id: worker_space_id.clone(),
                                        kind: kind.clone(),
                                        paths,
                                    };
                                    let _ = worker_app.emit("nooki:space-fs-changed", &payload);
                                    if kind == "docs" {
                                        let _ = worker_app.emit("docs-changed", &worker_space_id);
                                    } else if kind == "tickets" {
                                        let _ = worker_app
                                            .emit("nooki:tickets-updated", &worker_space_id);
                                    }
                                }
                            }
                            break;
                        }
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                }
            }
        });

        let private_board_opt = nooki_core::config::nooki_config_dir()
            .ok()
            .map(|d| d.join("boards").join(&space_id));
        let root_owned = space_path.to_path_buf();
        let priv_owned = private_board_opt.clone();
        let mut watcher =
            notify::recommended_watcher(move |res: Result<Event, notify::Error>| match res {
                Ok(event) => {
                    for p in &event.paths {
                        if let Some(classified) = classify_event_path_with_private_board(
                            &root_owned,
                            priv_owned.as_deref(),
                            p,
                            space_kind,
                        ) {
                            let _ = sender.send(classified);
                        }
                    }
                }
                Err(error) => eprintln!("Erreur watcher Nooki: {error}"),
            })
            .map_err(|e| format!("Impossible d'initialiser le watcher: {e}"))?;

        let mut watched_dirs = HashSet::new();
        match space_kind {
            SpaceKind::Project => {
                let _ = watcher.watch(space_path, RecursiveMode::NonRecursive);
                let docs_dir = space_path.join("docs");
                if docs_dir.is_dir() {
                    let _ = watcher.watch(&docs_dir, RecursiveMode::Recursive);
                    watched_dirs.insert(docs_dir);
                }
                let nooki_dir = space_path.join(".nooki");
                if nooki_dir.is_dir() {
                    let _ = watcher.watch(&nooki_dir, RecursiveMode::Recursive);
                    watched_dirs.insert(nooki_dir);
                }
                if let Some(ref priv_dir) = private_board_opt {
                    if priv_dir.is_dir() {
                        let _ = watcher.watch(priv_dir, RecursiveMode::Recursive);
                        watched_dirs.insert(priv_dir.clone());
                    }
                }
                let git_dir = space_path.join(".git");
                if git_dir.is_dir() {
                    let _ = watcher.watch(&git_dir, RecursiveMode::NonRecursive);
                }
            }
            SpaceKind::Grimoire | SpaceKind::Sanctuary => {
                watcher
                    .watch(space_path, RecursiveMode::Recursive)
                    .map_err(|e| format!("Impossible de surveiller le vault: {e}"))?;
                watched_dirs.insert(space_path.to_path_buf());
            }
        }

        spaces.insert(
            space_id,
            WatchedSpace {
                watcher,
                _root: space_path.to_path_buf(),
                watched_dirs,
                last_internal_write: suppress_ref,
            },
        );
        Ok(())
    }

    pub fn unwatch_window(&self, window_label: &str) {
        let removed_space = self
            .window_bindings
            .lock()
            .ok()
            .and_then(|mut map| map.remove(window_label));
        if let Some(space_id) = removed_space {
            self.prune_if_unused(&space_id);
        }
    }

    /// Suspends the filesystem watcher for a space (e.g. before renaming its folder on disk)
    /// and returns the window labels that were watching it so they can be cleanly resumed.
    pub fn suspend_space_watch(&self, space_id: &str) -> Vec<String> {
        let bound_windows: Vec<String> = self
            .window_bindings
            .lock()
            .ok()
            .map(|b| {
                b.iter()
                    .filter(|(_, sid)| sid.as_str() == space_id)
                    .map(|(w, _)| w.clone())
                    .collect()
            })
            .unwrap_or_default();

        if let Ok(mut spaces) = self.spaces.lock() {
            spaces.remove(space_id);
        }
        bound_windows
    }

    /// Re-attaches watchers on a space's path for all previously bound windows.
    pub fn resume_space_watch(
        &self,
        app: AppHandle,
        window_labels: &[String],
        space_id: &str,
        space_path: &Path,
        space_kind: SpaceKind,
    ) {
        for label in window_labels {
            let _ = self.watch_space_for_window(
                app.clone(),
                label.clone(),
                space_id.to_string(),
                space_path,
                space_kind,
            );
        }
    }

    pub fn stop_all(&self) {
        if let Ok(mut b) = self.window_bindings.lock() {
            b.clear();
        }
        if let Ok(mut s) = self.spaces.lock() {
            s.clear();
        }
    }

    fn prune_if_unused(&self, space_id: &str) {
        let still_used = self
            .window_bindings
            .lock()
            .ok()
            .map(|b| b.values().any(|v| v == space_id))
            .unwrap_or(false);
        if !still_used {
            if let Ok(mut spaces) = self.spaces.lock() {
                spaces.remove(space_id);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::classify_event_path;
    use nooki_core::models::SpaceKind;
    use std::path::Path;

    #[test]
    fn classifies_project_grimoire_and_sanctuary_events_safely() {
        let root = Path::new("/repo");
        assert_eq!(
            classify_event_path(root, Path::new("/repo/docs/guide.md"), SpaceKind::Project)
                .map(|(k, _)| k)
                .as_deref(),
            Some("docs")
        );
        assert_eq!(
            classify_event_path(root, Path::new("/repo/.git/HEAD"), SpaceKind::Project)
                .map(|(k, _)| k)
                .as_deref(),
            Some("git")
        );
        assert!(classify_event_path(
            root,
            Path::new("/repo/node_modules/a/b.md"),
            SpaceKind::Project
        )
        .is_none());
        assert_eq!(
            classify_event_path(root, Path::new("/repo/thoughts/1.md"), SpaceKind::Sanctuary)
                .map(|(k, _)| k)
                .as_deref(),
            Some("dump")
        );
        assert_eq!(
            classify_event_path(
                root,
                Path::new("/repo/.nooki/tickets/NK-001.md"),
                SpaceKind::Project
            )
            .map(|(k, _)| k)
            .as_deref(),
            Some("tickets")
        );
        assert_eq!(
            classify_event_path(
                root,
                Path::new("/repo/.nooki/board.json"),
                SpaceKind::Project
            )
            .map(|(k, _)| k)
            .as_deref(),
            Some("tickets")
        );
    }
}
