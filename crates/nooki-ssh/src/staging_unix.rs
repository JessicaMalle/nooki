//! Keep staging, publication and cleanup relative to the same directory handle.
use rustix::{
    fd::OwnedFd,
    fs::{linkat, open, openat, unlinkat, AtFlags, Mode, OFlags},
};
use std::{
    fs::File,
    io,
    os::unix::fs::MetadataExt,
    path::{Component, Path},
};

pub(super) struct PrivateFile {
    parent: OwnedFd,
    file: File,
    name: String,
}

impl PrivateFile {
    pub fn new_in(path: &Path) -> io::Result<Self> {
        let flags = OFlags::CLOEXEC | OFlags::DIRECTORY | OFlags::RDONLY | OFlags::NOFOLLOW;
        let mut parent = open("/", flags, Mode::empty())?;
        if !path.is_absolute() {
            return Err(io::Error::other("Chemin relatif refusé."));
        }
        for c in path.components() {
            match c {
                Component::RootDir => continue,
                Component::Normal(name) => parent = openat(&parent, name, flags, Mode::empty())?,
                _ => return Err(io::Error::other("Chemin non canonique.")),
            }
        }
        let name = format!(".nooki-{}", uuid::Uuid::new_v4().simple());
        let file = openat(
            &parent,
            &name,
            OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW,
            Mode::RUSR | Mode::WUSR,
        )?;
        Ok(Self {
            parent,
            file: file.into(),
            name,
        })
    }

    pub fn as_file(&self) -> &File {
        &self.file
    }

    #[allow(clippy::unnecessary_cast)] // device and inode widths vary across Unix targets
    pub fn persist_noclobber(self, dest: &Path) -> io::Result<()> {
        let dir = dest
            .parent()
            .ok_or_else(|| io::Error::other("Destination invalide."))?
            .metadata()?;
        let handle = rustix::fs::fstat(&self.parent)?;
        let staged = rustix::fs::statat(&self.parent, &self.name, AtFlags::SYMLINK_NOFOLLOW)?;
        let original = self.file.metadata()?;
        if dir.dev() != handle.st_dev as u64
            || dir.ino() != handle.st_ino as u64
            || original.dev() != staged.st_dev as u64
            || original.ino() != staged.st_ino as u64
            || original.nlink() != 1
            || original.mode() & 0o077 != 0
        {
            return Err(io::Error::other(
                "Destination ou fichier temporaire modifié.",
            ));
        }
        let name = dest
            .file_name()
            .ok_or_else(|| io::Error::other("Nom invalide."))?;
        linkat(
            &self.parent,
            &self.name,
            &self.parent,
            name,
            AtFlags::empty(),
        )?;
        Ok(())
    }
}
impl Drop for PrivateFile {
    fn drop(&mut self) {
        let _ = unlinkat(&self.parent, &self.name, AtFlags::empty());
    }
}

#[test]
fn redirected_parent_cannot_publish() {
    let dir = tempfile::tempdir().unwrap();
    let dir_path = dir.path().canonicalize().unwrap();
    let parent = dir_path.join("downloads");
    let other = dir_path.join("other");
    std::fs::create_dir(&parent).unwrap();
    let file = PrivateFile::new_in(&parent).unwrap();
    std::fs::rename(&parent, &other).unwrap();
    std::fs::create_dir(&parent).unwrap();
    assert!(file.persist_noclobber(&parent.join("report")).is_err());
    assert_eq!(std::fs::read_dir(other).unwrap().count(), 0);
    assert_eq!(std::fs::read_dir(parent).unwrap().count(), 0);
}
