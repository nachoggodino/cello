#[no_mangle]
pub extern "C" fn allocate(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// Caller must provide exactly the pointer and length returned by allocate or format.
#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

pub(crate) fn packed_string(output: String) -> u64 {packed_bytes(output.into_bytes())}
pub(crate) fn packed_bytes(output:Vec<u8>)->u64{
    let output = output.into_boxed_slice();
    let len = output.len() as u64;
    let ptr = Box::into_raw(output) as *mut u8 as u32;
    (len << 32) | u64::from(ptr)
}

