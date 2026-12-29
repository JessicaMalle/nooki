//! Create with a protected OWNER RIGHTS DACL before any remote data is written.
use std::{
    fs::File,
    io,
    os::windows::{ffi::OsStrExt, io::FromRawHandle},
    path::Path,
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::{LocalFree, GENERIC_READ, GENERIC_WRITE, INVALID_HANDLE_VALUE},
    Security::{
        Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW, SECURITY_ATTRIBUTES,
    },
    Storage::FileSystem::{
        CreateFileW, GetDiskFreeSpaceExW, GetVolumeInformationByHandleW, CREATE_NEW,
        FILE_ATTRIBUTE_NORMAL, FILE_SHARE_DELETE,
    },
    System::SystemServices::FILE_PERSISTENT_ACLS,
};
fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}
pub(super) fn available(parent: &Path) -> io::Result<u64> {
    let mut free = 0;
    // SAFETY: NUL-terminated path, valid output, optional outputs omitted.
    if unsafe { GetDiskFreeSpaceExW(wide(parent).as_ptr(), &mut free, null_mut(), null_mut()) } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(free)
}
pub(super) struct PrivateFile(tempfile::NamedTempFile);
impl PrivateFile {
    pub fn new_in(path: &Path) -> io::Result<Self> {
        let temp = tempfile::Builder::new().make_in(path, |path| {
            let mut sd = null_mut();
            let sddl: Vec<u16> = "D:P(A;;FA;;;OW)".encode_utf16().chain([0]).collect();
            // SAFETY: valid NUL-terminated strings. The descriptor stays alive for
            // CreateFileW, then LocalFree releases it even on a failed create.
            unsafe {
                if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    sddl.as_ptr(),
                    1,
                    &mut sd,
                    null_mut(),
                ) == 0
                {
                    return Err(io::Error::last_os_error());
                }
                let attrs = SECURITY_ATTRIBUTES {
                    nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                    lpSecurityDescriptor: sd,
                    bInheritHandle: 0,
                };
                let handle = CreateFileW(
                    wide(path).as_ptr(),
                    GENERIC_READ | GENERIC_WRITE,
                    FILE_SHARE_DELETE,
                    &attrs,
                    CREATE_NEW,
                    FILE_ATTRIBUTE_NORMAL,
                    null_mut(),
                );
                let error = io::Error::last_os_error();
                LocalFree(sd);
                if handle == INVALID_HANDLE_VALUE {
                    return Err(error);
                }
                Ok(File::from_raw_handle(handle))
            }
        })?;
        let mut flags = 0;
        use std::os::windows::io::AsRawHandle;
        // SAFETY: temp owns the handle and the only requested output is flags.
        if unsafe {
            GetVolumeInformationByHandleW(
                temp.as_file().as_raw_handle(),
                null_mut(),
                0,
                null_mut(),
                null_mut(),
                &mut flags,
                null_mut(),
                0,
            )
        } == 0
            || flags & FILE_PERSISTENT_ACLS == 0
        {
            return Err(io::Error::other(
                "Volume sans ACL persistantes vérifiables.",
            ));
        }
        Ok(Self(temp))
    }
    pub fn as_file(&self) -> &File {
        self.0.as_file()
    }
    pub fn persist_noclobber(self, dest: &Path) -> io::Result<()> {
        self.0.persist_noclobber(dest).map_err(|err| err.error)?;
        Ok(())
    }
}
