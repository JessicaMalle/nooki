//! In-process SFTP v3 peer with no POSIX rename extension.
use super::{inspect, publish, stage};
use russh_sftp::{
    client::SftpSession,
    protocol::{
        Attrs, FileAttributes, Handle, OpenFlags, SftpHandle, SftpString, Status, StatusCode,
    },
    server::{self, Handler},
};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use tokio::io::AsyncWriteExt;

#[derive(Clone, Copy, PartialEq)]
enum Fault {
    Write,
    Permissions,
    NoRename,
    Disconnected,
}
struct Peer {
    opens: Arc<AtomicUsize>,
    fault: Fault,
}
fn ok(id: u32) -> Status {
    Status {
        id,
        status_code: StatusCode::Ok,
        error_message: String::new(),
        language_tag: String::new(),
    }
}
fn attrs(id: u32) -> Attrs {
    let mut attrs = FileAttributes::empty();
    attrs.permissions = Some(0o100600);
    attrs.uid = Some(1);
    attrs.gid = Some(1);
    attrs.mtime = Some(1);
    attrs.size = Some(4);
    Attrs { id, attrs }
}

impl Handler for Peer {
    type Error = StatusCode;
    fn unimplemented(&self) -> StatusCode {
        StatusCode::Failure
    }
    async fn open(
        &mut self,
        id: u32,
        name: SftpString,
        flags: OpenFlags,
        attrs: FileAttributes,
    ) -> Result<Handle, StatusCode> {
        self.opens.fetch_add(1, Ordering::SeqCst);
        assert!(name.as_bytes().starts_with(b"/home/test/.nooki-"));
        assert!(flags.contains(OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE));
        assert_eq!(attrs.permissions, Some(0o600));
        Ok(Handle {
            id,
            handle: "temporary".to_owned().into(),
        })
    }
    async fn close(&mut self, id: u32, _: SftpHandle) -> Result<Status, StatusCode> {
        Ok(ok(id))
    }
    async fn write(
        &mut self,
        id: u32,
        _: SftpHandle,
        _: u64,
        _: Vec<u8>,
    ) -> Result<Status, StatusCode> {
        if self.fault == Fault::Write {
            return Err(StatusCode::Failure);
        }
        Ok(ok(id))
    }
    async fn lstat(&mut self, id: u32, _: SftpString) -> Result<Attrs, StatusCode> {
        Ok(attrs(id))
    }
    async fn fstat(&mut self, id: u32, _: SftpHandle) -> Result<Attrs, StatusCode> {
        Ok(attrs(id))
    }
    async fn fsetstat(
        &mut self,
        id: u32,
        _: SftpHandle,
        _: FileAttributes,
    ) -> Result<Status, StatusCode> {
        if self.fault == Fault::Permissions {
            return Err(StatusCode::PermissionDenied);
        }
        Ok(ok(id))
    }
}

#[tokio::test]
async fn failed_publications_never_open_the_original_for_writing() {
    for fault in [
        Fault::Write,
        Fault::Permissions,
        Fault::NoRename,
        Fault::Disconnected,
    ] {
        let opens = Arc::new(AtomicUsize::new(0));
        let (client, server) = tokio::io::duplex(8192);
        let peer = Peer {
            opens: opens.clone(),
            fault,
        };
        tokio::spawn(server::run(server, peer));
        let session = SftpSession::new(client).await.unwrap();
        let path = "/home/test/original";
        let old = inspect(&session, path).await.unwrap();
        let (temp, mut file) = stage(&session, path).await.unwrap();
        if fault == Fault::Disconnected {
            session.close().await.unwrap();
        }
        let result = async {
            file.write_all(b"edit").await.map_err(|e| e.to_string())?;
            publish(&session, path, &temp, file, old, 4).await
        }
        .await;
        let error = result.unwrap_err();
        if fault == Fault::NoRename {
            assert!(error.contains("atomique"), "{error}");
        }
        assert_eq!(opens.load(Ordering::SeqCst), 1);
    }
}
