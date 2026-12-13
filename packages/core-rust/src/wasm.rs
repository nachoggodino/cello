//! Small experimental ABI. The trusted JS host owns each allocation until release.
use crate::{format_plain, Layout};

#[no_mangle]
pub extern "C" fn allocate(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// Caller must provide exactly the pointer and length returned by allocate or format.
#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

/// Returns packed output pointer (low 32 bits) and length (high 32 bits), or zero.
/// Input must be a live allocation of the specified length. Output is independently owned.
#[no_mangle]
pub unsafe extern "C" fn format(ptr: *const u8, len: usize, pretty: u32) -> u64 {
    let bytes = std::slice::from_raw_parts(ptr, len);
    let Ok(source) = std::str::from_utf8(bytes) else {
        return 0;
    };
    let layout = match pretty {
        0 => Layout::Compact,
        1 => Layout::Pretty,
        _ => return 0,
    };
    let Ok(output) = format_plain(source, layout) else {
        return 0;
    };
    let output = output.into_bytes().into_boxed_slice();
    let len = output.len() as u64;
    let ptr = Box::into_raw(output) as *mut u8 as u32;
    (len << 32) | u64::from(ptr)
}

#[no_mangle]
pub unsafe extern "C" fn parse_native_document(ptr: *const u8, len: usize) -> u64 {
    let Ok(source) = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) else { return 0; };
    let Ok(document) = crate::document::parse_document(source) else { return 0; };
    let output = document.json().into_bytes().into_boxed_slice();
    let len = output.len() as u64;
    let ptr = Box::into_raw(output) as *mut u8 as u32;
    (len << 32) | u64::from(ptr)
}
