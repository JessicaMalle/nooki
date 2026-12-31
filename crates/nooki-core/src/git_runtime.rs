//! Only the desktop application sets a runtime. CLI tools and unit tests use PATH.
use std::{path::PathBuf, process::Command, sync::OnceLock};
static ROOT: OnceLock<PathBuf> = OnceLock::new();

pub fn set_bundle(root: PathBuf) {
    let _ = ROOT.set(root);
}
pub fn command() -> Command {
    let mut cmd = if let Some(root) = ROOT.get() {
        let mut git = Command::new(root.join(if cfg!(windows) {
            "cmd/git.exe"
        } else {
            "bin/git"
        }));
        if !cfg!(windows) {
            git.env("GIT_EXEC_PATH", root.join("libexec/git-core"))
                .env("GIT_TEMPLATE_DIR", root.join("share/git-core/templates"));
            let certs = root.join("ssl/cacert.pem");
            if certs.is_file() {
                git.env("GIT_SSL_CAINFO", certs);
            }
        }
        git
    } else {
        Command::new("git")
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never");
    cmd
}

pub fn path() -> String {
    let base = std::env::var_os("PATH").unwrap_or_default();
    let mut paths = Vec::new();
    if let Some(root) = ROOT.get() {
        paths.push(root.join(if cfg!(windows) { "cmd" } else { "bin" }));
        if cfg!(windows) {
            paths.push(root.join("usr/bin"));
        }
    }
    paths.extend(std::env::split_paths(&base).filter(|p| p.is_absolute()));
    #[cfg(windows)]
    for key in ["ProgramFiles", "LOCALAPPDATA"] {
        if let Some(dir) = std::env::var_os(key) {
            let path = PathBuf::from(dir);
            paths.push(path.join("GitHub CLI"));
            paths.push(path.join("Programs/GitHub CLI"));
            paths.push(path.join("Microsoft/WinGet/Links"));
        }
    }
    #[cfg(not(windows))]
    {
        if let Some(home) = dirs::home_dir() {
            paths.push(home.join(".local/bin"));
        }
        paths
            .extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
    }
    std::env::join_paths(paths)
        .unwrap_or(base)
        .to_string_lossy()
        .into_owned()
}
