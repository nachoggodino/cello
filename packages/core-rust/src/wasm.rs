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

use crate::retained::Session;
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;

thread_local! {
    static SESSIONS: RefCell<BTreeMap<u32, Session>> = RefCell::new(BTreeMap::new());
    static NEXT_HANDLE: Cell<u32> = const { Cell::new(1) };
}

fn packed_string(output: String) -> u64 {
    let output = output.into_bytes().into_boxed_slice();
    let len = output.len() as u64;
    let ptr = Box::into_raw(output) as *mut u8 as u32;
    (len << 32) | u64::from(ptr)
}

#[no_mangle]
pub unsafe extern "C" fn open_document(ptr: *const u8, len: usize) -> u32 {
    let Ok(source) = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) else { return 0; };
    let Ok(session) = Session::open(source.to_owned()) else { return 0; };
    NEXT_HANDLE.with(|next| {
        let id = next.get();
        let Some(following) = id.checked_add(1) else { return 0; };
        next.set(following);
        SESSIONS.with(|sessions| sessions.borrow_mut().insert(id, session));
        id
    })
}

#[no_mangle]
pub extern "C" fn close_document(id: u32) -> u32 {
    SESSIONS.with(|sessions| u32::from(sessions.borrow_mut().remove(&id).is_some()))
}

#[no_mangle]
pub extern "C" fn document_revision(id: u32) -> u64 {
    SESSIONS.with(|sessions| sessions.borrow().get(&id).map_or(u64::MAX, |session| u64::from(session.revision())))
}

#[no_mangle]
pub extern "C" fn document_source(id: u32) -> u64 {
    SESSIONS.with(|sessions| sessions.borrow().get(&id).map_or(0, |session| packed_string(session.source().to_owned())))
}

#[no_mangle]
pub extern "C" fn document_window(id: u32, sheet: usize, start: usize, count: usize) -> u64 {
    SESSIONS.with(|sessions| sessions.borrow().get(&id).and_then(|session| session.window(sheet, start, count)).map_or(0, packed_string))
}

#[no_mangle]
pub unsafe extern "C" fn document_edit_scalar(id: u32, expected: u32, sheet: usize, row: usize, col: usize, ptr: *const u8, len: usize, pretty: u32) -> u32 {
    let Ok(value) = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) else { return 0; };
    let layout = match pretty { 0 => Layout::Compact, 1 => Layout::Pretty, _ => return 0 };
    SESSIONS.with(|sessions| {
        let mut sessions = sessions.borrow_mut();
        let Some(session) = sessions.get_mut(&id) else { return 0; };
        u32::from(session.edit(expected, sheet, row, col, value, layout).is_ok())
    })
}

#[no_mangle]
pub unsafe extern "C" fn document_edit_batch(id: u32, expected: u32, ptr: *const u8, len: usize, pretty: u32) -> u32 {
    edit_batch(id,expected,ptr,len,pretty,false)
}
#[no_mangle]
pub unsafe extern "C" fn document_edit_token_batch(id:u32,expected:u32,ptr:*const u8,len:usize,pretty:u32)->u32{
    edit_batch(id,expected,ptr,len,pretty,true)
}
unsafe fn edit_batch(id:u32,expected:u32,ptr:*const u8,len:usize,pretty:u32,token:bool)->u32{
    use crate::document::ScalarEdit;
    if len>64*1024*1024{return 0;}
    let Ok(input) = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) else { return 0; };
    let layout = match pretty { 0 => Layout::Compact, 1 => Layout::Pretty, _ => return 0 };
    let mut edits = Vec::new();
    for line in input.split_terminator('\n') {
        if edits.len() >= 10_000 { return 0; }
        let mut parts = line.splitn(4, '\t');
        let Some(sheet) = parts.next().and_then(|x| x.parse().ok()) else { return 0; };
        let Some(row) = parts.next().and_then(|x| x.parse().ok()) else { return 0; };
        let Some(col) = parts.next().and_then(|x| x.parse().ok()) else { return 0; };
        let Some(replacement) = parts.next() else { return 0; };
        edits.push(ScalarEdit { sheet, row, col, replacement });
    }
    SESSIONS.with(|sessions| {
        let mut sessions = sessions.borrow_mut();
        let Some(session) = sessions.get_mut(&id) else { return 0; };
        u32::from(if token {session.edit_tokens(expected,&edits,layout)} else {session.edit_batch(expected,&edits,layout)}.is_ok())
    })
}

#[no_mangle]
pub extern "C" fn document_undo(id: u32, expected: u32) -> u32 {
    SESSIONS.with(|sessions| sessions.borrow_mut().get_mut(&id).map_or(0, |s| u32::from(s.undo(expected).unwrap_or(false))))
}

#[no_mangle]
pub extern "C" fn document_redo(id: u32, expected: u32) -> u32 {
    SESSIONS.with(|sessions| sessions.borrow_mut().get_mut(&id).map_or(0, |s| u32::from(s.redo(expected).unwrap_or(false))))
}


fn projection_rules(bytes:&[u8])->Option<Vec<crate::projection::Rule>>{
    let values=serde_json::from_slice::<Vec<serde_json::Value>>(bytes).ok()?;
    if values.len()>1024{return None;}
    let mut rules=Vec::with_capacity(values.len());
    for v in values{
        let obj=v.as_object()?;
        let get=|key:&str|match obj.get(key){None=>Ok(None),Some(v)=>v.as_str().map(|s|Some(s.to_owned())).ok_or(())};
        let (Ok(filter),Ok(sort))=(get("filter"),get("sort"))else{return None;};
        rules.push(crate::projection::Rule{filter,sort});
    }
    Some(rules)
}

#[no_mangle]
pub unsafe extern "C" fn document_project(id:u32,sheet:usize,ptr:*const u8,len:usize)->u64{
    let Some(rules)=projection_rules(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow().get(&id).and_then(|s|s.projection_json(sheet,&rules).ok()).map_or(0,packed_string))
}

#[no_mangle]
pub unsafe extern "C" fn document_project_evaluated(id:u32,sheet:usize,ptr:*const u8,len:usize)->u64{
    let Some(rules)=projection_rules(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.project_evaluated(sheet,&rules).ok()).map_or(0,packed_string))
}

#[no_mangle]
pub extern "C" fn document_project_saved(id:u32,sheet:usize,view:usize)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).and_then(|s|s.saved_projection_json(sheet,view).ok()).map_or(0,packed_string))
}

#[no_mangle]
pub extern "C" fn document_history_bytes(id:u32)->u64 {
    SESSIONS.with(|sessions|sessions.borrow().get(&id).map_or(u64::MAX,|s|s.history_bytes() as u64))
}

#[no_mangle]
pub extern "C" fn document_sort_keys(id:u32,sheet:usize,col:usize)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).and_then(|s|s.sort_keys_json(sheet,col).ok()).map_or(0,packed_string))
}
#[no_mangle]
pub extern "C" fn document_saved_rules(id:u32,sheet:usize,view:usize)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).and_then(|s|s.saved_rules_json(sheet,view).ok()).map_or(0,packed_string))
}
#[no_mangle]
pub unsafe extern "C" fn document_project_collated(id:u32,sheet:usize,expected:u32,ptr:*const u8,len:usize)->u64{
    let bytes=std::slice::from_raw_parts(ptr,len);
    let Ok(payload)=serde_json::from_slice::<serde_json::Value>(bytes)else{return 0;};
    let Some(values)=payload.get("rules").and_then(|x|x.as_array())else{return 0;};
    if values.len()>1024{return 0;}
    let mut rules=Vec::with_capacity(values.len());
    for v in values{
        let Some(obj)=v.as_object()else{return 0;};
        let get=|key:&str|match obj.get(key){None=>Ok(None),Some(v)=>v.as_str().map(|s|Some(s.to_owned())).ok_or(())};
        let (Ok(filter),Ok(sort))=(get("filter"),get("sort"))else{return 0;};
        rules.push(crate::projection::Rule{filter,sort});
    }
    let map=match payload.get("ranks"){
        None|Some(serde_json::Value::Null)=>None,
        Some(serde_json::Value::Object(ranks))=>{
            if ranks.len()>100_000{return 0;}
            let mut map=std::collections::BTreeMap::new();
            for (key,value) in ranks{
                let Some(rank)=value.as_u64().and_then(|n|usize::try_from(n).ok())else{return 0;};
                map.insert(key.clone(),rank);
            }
            Some(map)
        }
        _=>return 0,
    };
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.project_cached(expected,sheet,&rules,map).ok()).map_or(0,packed_string))
}

#[no_mangle]
pub unsafe extern "C" fn format_semantic(ptr:*const u8,len:usize,pretty:u32)->u64{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let Ok(output)=crate::document::format_native(source,layout,None)else{return 0;};
    packed_string(output)
}

#[no_mangle]
pub extern "C" fn document_insert_row(id:u32,expected:u32,sheet:usize,after:u32,pretty:u32)->u32{
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let after=if after==u32::MAX{None}else{Some(after as usize)};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.insert_row(expected,sheet,after,layout).is_ok())))
}


#[no_mangle]
pub unsafe extern "C" fn document_set_computed(id:u32,expected:u32,ptr:*const u8,len:usize)->u32{
    let Ok(values)=crate::computed::decode(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.set_computed(expected,values).is_ok())))
}

#[no_mangle]
pub unsafe extern "C" fn document_rename_sheet(id:u32,expected:u32,sheet:usize,ptr:*const u8,len:usize)->u32{
    let Ok(name)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.rename_sheet(expected,sheet,name).is_ok())))
}
#[no_mangle]
pub extern "C" fn document_insert_column(id:u32,expected:u32,sheet:usize,after:u32,pretty:u32)->u32{
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let after=if after==u32::MAX{None}else{Some(after as usize)};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.insert_column(expected,sheet,after,layout).is_ok())))
}

#[no_mangle]
pub unsafe extern "C" fn document_edit_token(id:u32,expected:u32,sheet:usize,row:usize,col:usize,ptr:*const u8,len:usize,pretty:u32)->u32{
    let Ok(value)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.edit_tokens(expected,&[crate::document::ScalarEdit{sheet,row,col,replacement:value}],layout).is_ok())))
}

#[no_mangle]
pub extern "C" fn document_append_sheet(id:u32,expected:u32,pretty:u32)->u32{
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.append_sheet(expected,layout).is_ok())))
}
#[no_mangle]
pub extern "C" fn document_remove_sheet(id:u32,expected:u32,sheet:usize,pretty:u32)->u32{
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.remove_sheet(expected,sheet,layout).is_ok())))
}

#[no_mangle]
pub extern "C" fn document_render_body(id:u32,evaluated:u32)->u64{
    if evaluated>1{return 0;}
    SESSIONS.with(|sessions|sessions.borrow().get(&id).and_then(|s|s.render_static_body(evaluated==1).ok()).map_or(0,packed_string))
}

thread_local!{
    static ROW_BLOCKS:std::cell::RefCell<std::collections::BTreeMap<u32,crate::row_blocks::RowBlocks>>=std::cell::RefCell::new(std::collections::BTreeMap::new());
    static NEXT_ROW_BLOCK:std::cell::Cell<u32>=const{std::cell::Cell::new(1)};
}
#[no_mangle]
pub unsafe extern "C" fn row_blocks_open(ptr:*const u8,len:usize)->u32{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Ok(document)=crate::row_blocks::RowBlocks::open(source)else{return 0;};
    NEXT_ROW_BLOCK.with(|counter|{
        let id=counter.get();
        let Some(next)=id.checked_add(1)else{return 0;};
        ROW_BLOCKS.with(|docs|docs.borrow_mut().insert(id,document));
        counter.set(next);
        id
    })
}
#[no_mangle]
pub extern "C" fn row_blocks_close(id:u32)->u32{
    ROW_BLOCKS.with(|docs|u32::from(docs.borrow_mut().remove(&id).is_some()))
}
#[no_mangle]
pub extern "C" fn row_blocks_revision(id:u32)->u64{
    ROW_BLOCKS.with(|docs|docs.borrow().get(&id).map_or(u64::MAX,|d|u64::from(d.revision())))
}
#[no_mangle]
pub unsafe extern "C" fn row_blocks_replace(id:u32,expected:u32,ptr:*const u8,len:usize)->u32{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    ROW_BLOCKS.with(|docs|docs.borrow_mut().get_mut(&id).map_or(0,|d|u32::from(d.replace(expected,source).is_ok())))
}
#[no_mangle]
pub extern "C" fn row_blocks_window(id:u32,start:usize,count:usize)->u64{
    ROW_BLOCKS.with(|docs|docs.borrow().get(&id).and_then(|d|d.window(start,count).ok()).map_or(0,packed_string))
}
#[no_mangle]
pub extern "C" fn row_blocks_parsed_count(id:u32)->u64{
    ROW_BLOCKS.with(|docs|docs.borrow().get(&id).map_or(u64::MAX,|d|d.parsed_blocks() as u64))
}
