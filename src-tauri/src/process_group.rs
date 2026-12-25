//! A lifecycle guard, not a sandbox. Keep one non-inheritable handle per
//! assistant, so that stopping a .cmd launcher also stops the actual DSH
//! process and its tool children. Windows closes the handle on app exit.
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use tokio::process::Child;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

pub(super) fn attach(child: &Child) -> std::io::Result<OwnedHandle> {
    let raw = child.raw_handle().ok_or(std::io::ErrorKind::BrokenPipe)?;
    // SAFETY: the process handle remains borrowed for this call. The fresh job
    // is uniquely owned by job once the null check succeeds. Windows only reads
    // the zero-initialized job limits for the duration of SetInformationJobObject.
    unsafe {
        let ptr = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if ptr.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(ptr);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        ) == 0
            || AssignProcessToJobObject(job.as_raw_handle(), raw) == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        Ok(job)
    }
}
