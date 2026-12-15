//! Canonical ABI. The trusted JS host owns each allocation until release.
use crate::Layout;

use crate::wasm_memory::{packed_bytes,packed_string};

#[no_mangle]
pub unsafe extern "C" fn view_filter_valid(ptr:*const u8,len:usize)->u32{
    if len>1024*1024{return 0;}
    std::str::from_utf8(std::slice::from_raw_parts(ptr,len)).ok().map_or(0,|s|u32::from(crate::projection::filter_valid(s)))
}

#[no_mangle]
pub unsafe extern "C" fn parse_native_document(ptr: *const u8, len: usize) -> u64 {
    let Ok(source) = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) else { return 0; };
    let Ok(document) = crate::document::parse_document(source) else { return 0; };
    packed_string(document.host_json())
}

/// Workbook-only projection: do not construct source locations for callers
/// that do not request them. Both projections use the same semantic parser.
#[no_mangle]
pub unsafe extern "C" fn parse_workbook(ptr: *const u8, len: usize) -> u64 {
    let Ok(source) = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) else { return 0; };
    let Ok(workbook) = crate::semantic::parse(source) else { return 0; };
    packed_string(workbook.host_json())
}

#[no_mangle]
pub unsafe extern "C" fn parse_workbook_external(ptr:*const u8,len:usize,external_ptr:*const u8,external_len:usize)->u64{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Ok(values)=crate::foreign::decode_external_inputs(std::slice::from_raw_parts(external_ptr,external_len))else{return 0;};
    let external:Vec<_>=values.external.iter().filter_map(|input|input.borrowed()).collect();
    let failures:Vec<_>=values.external.iter().filter_map(|input|input.failure()).collect();
    let Ok(workbook)=crate::semantic::parse_with_policy(source,&external,&failures,&values.policy)else{return 0;};
    packed_string(workbook.host_json())
}

/// The host explicitly supplies the already authorized file contents.
/// No filesystem or network capability is imported into WASM.
#[no_mangle]
pub unsafe extern "C" fn parse_document_external(ptr:*const u8,len:usize,external_ptr:*const u8,external_len:usize)->u64{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Ok(values)=crate::foreign::decode_external_inputs(std::slice::from_raw_parts(external_ptr,external_len))else{return 0;};
    let Ok(document)=crate::document::parse_owned_inputs(source,&values)else{return 0;};
    packed_string(document.host_json())
}

#[no_mangle]
pub unsafe extern "C" fn external_requests(ptr:*const u8,len:usize)->u64{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    crate::semantic::external_requests(source).map_or(0,packed_string)
}

/// Owned, immutable external-input revision for source-based runtime operations.
#[no_mangle]
pub unsafe extern "C" fn open_document_external(ptr:*const u8,len:usize,external_ptr:*const u8,external_len:usize)->u32{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Ok(values)=crate::foreign::decode_external_inputs(std::slice::from_raw_parts(external_ptr,external_len))else{return 0;};
    let Ok(session)=Session::open_inputs(source.to_owned(),values)else{return 0;};
    register(session)
}

use crate::retained::{Session,HistoryMode};
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;

thread_local! {
    static SESSIONS: RefCell<BTreeMap<u32, Session>> = RefCell::new(BTreeMap::new());
    static HISTORIES: RefCell<BTreeMap<u32, crate::history::History>> = RefCell::new(BTreeMap::new());
    static NEXT_HANDLE: Cell<u32> = const { Cell::new(1) };
}

#[no_mangle]
pub unsafe extern "C" fn open_document(ptr: *const u8, len: usize) -> u32 {
    let Ok(source) = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) else { return 0; };
    let Ok(session) = Session::open(source.to_owned()) else { return 0; };
    register(session)
}
#[no_mangle]
pub unsafe extern "C" fn open_document_incremental(ptr:*const u8,len:usize)->u32{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Ok(session)=Session::open_incremental(source.to_owned())else{return 0;};
    register(session)
}
fn next_handle()->u32{
    NEXT_HANDLE.with(|next|{
        let id=next.get();
        let Some(following)=id.checked_add(1)else{return 0;};
        next.set(following);id
    })
}
fn register(session:Session)->u32{
    let id=next_handle();
    if id!=0{SESSIONS.with(|sessions|sessions.borrow_mut().insert(id,session));}
    id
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
    SESSIONS.with(|sessions| sessions.borrow().get(&id).map_or(0, |session| packed_string(session.source().into_owned())))
}

#[no_mangle]
pub extern "C" fn document_workbook(id:u32,expected:u32)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).filter(|s|s.revision()==expected).map_or(0,|s|packed_string(s.workbook_json())))
}

#[no_mangle]
pub extern "C" fn document_summary(id:u32,expected:u32)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).filter(|s|s.revision()==expected).map_or(0,|s|packed_string(s.summary_json())))
}

#[no_mangle]
pub extern "C" fn document_calculation_delta(id:u32,expected:u32,base:u32)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).filter(|s|s.revision()==expected).and_then(|s|s.calculation_delta_json(base)).map_or(0,packed_string))
}

#[no_mangle]
pub extern "C" fn document_calculation(id:u32,expected:u32)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).filter(|s|s.revision()==expected).map_or(0,|s|packed_string(s.calculation_json())))
}

#[no_mangle]
pub extern "C" fn document_snapshot(id:u32,expected:u32)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).filter(|s|s.revision()==expected).and_then(|s|s.snapshot_json().ok()).map_or(0,packed_string))
}

#[no_mangle]
pub extern "C" fn document_window(id: u32, expected:u32, sheet: usize, start: usize, count: usize) -> u64 {
    SESSIONS.with(|sessions| sessions.borrow().get(&id).filter(|s|s.revision()==expected).and_then(|session| session.window(sheet, start, count)).map_or(0, packed_string))
}

#[no_mangle]
pub extern "C" fn document_visual_metadata(id:u32,expected:u32)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).filter(|s|s.revision()==expected).map_or(0,|s|packed_string(s.visual_metadata_json())))
}

/// Execute the public command algebra, with native validation and atomic batches.
#[no_mangle]
pub unsafe extern "C" fn document_command(id:u32,expected:u32,ptr:*const u8,len:usize,pretty:u32)->u64{
    if len>64*1024*1024{return 0;}
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let Ok(payload)=serde_json::from_slice::<serde_json::Value>(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let result=SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(Err("closed document"),|s|s.command(expected,&payload,layout)));
    let reply=match result{
        Ok(())=>serde_json::json!({"ok":true}),
        Err(message)=>serde_json::json!({"ok":false,"message":message,"reason":crate::command::failure_reason(message)})
    };
    packed_string(reply.to_string())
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
pub extern "C" fn document_detach_history(id:u32)->u32{
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|{s.detach_history();1}))
}

#[no_mangle]
pub extern "C" fn history_open(limit:usize)->u32{
    let Ok(history)=crate::history::History::new(limit)else{return 0;};
    let id=next_handle();
    if id!=0{HISTORIES.with(|histories|histories.borrow_mut().insert(id,history));}
    id
}
#[no_mangle]
pub extern "C" fn history_close(id:u32)->u32{
    HISTORIES.with(|histories|u32::from(histories.borrow_mut().remove(&id).is_some()))
}
#[no_mangle]
pub extern "C" fn history_clear(id:u32)->u32{
    HISTORIES.with(|histories|histories.borrow_mut().get_mut(&id).map_or(0,|h|{h.clear();1}))
}
#[no_mangle]
pub extern "C" fn history_depth(id:u32,mode:u32)->u64{
    let Some(mode)=history_mode(mode)else{return u64::MAX;};
    HISTORIES.with(|histories|histories.borrow().get(&id).map_or(u64::MAX,|h|{
        let (undo,redo)=h.depth(mode);((redo as u64)<<32)|undo as u64
    }))
}
#[no_mangle]
pub unsafe extern "C" fn history_record(id:u32,before:*const u8,before_len:usize,after:*const u8,after_len:usize,mode:u32,group:*const u8,group_len:usize,flags:u32)->u32{
    let Some(mode)=history_mode(mode)else{return 0;};
    if flags>3||before_len%2!=0||after_len%2!=0||group_len%2!=0{return 0;}
    let before=std::slice::from_raw_parts(before,before_len);
    let after=std::slice::from_raw_parts(after,after_len);
    let group=std::slice::from_raw_parts(group,group_len);
    HISTORIES.with(|histories|histories.borrow_mut().get_mut(&id).map_or(0,|h|
        u32::from(h.record(before,after,mode,flags&2!=0,(flags&1!=0).then_some(group)).is_ok())))
}
#[no_mangle]
pub unsafe extern "C" fn history_travel(id:u32,source:*const u8,len:usize,mode:u32,forward:u32)->u64{
    let Some(mode)=history_mode(mode)else{return 0;};
    if len%2!=0||forward>1{return 0;}
    let source=std::slice::from_raw_parts(source,len);
    HISTORIES.with(|histories|{
        let mut histories=histories.borrow_mut();
        let Some(history)=histories.get_mut(&id)else{return 0;};
        let Ok(Some(next))=history.preview(source,mode,forward!=0)else{return 0;};
        history.advance(forward!=0);packed_bytes(next)
    })
}

fn history_mode(mode:u32)->Option<HistoryMode>{
    match mode{0=>Some(HistoryMode::Visual),1=>Some(HistoryMode::Source),_=>None}
}

#[no_mangle]
pub extern "C" fn document_undo(id:u32,expected:u32,mode:u32)->u32{
    let Some(mode)=history_mode(mode)else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.undo_mode(expected,mode).unwrap_or(false))))
}

#[no_mangle]
pub extern "C" fn document_redo(id:u32,expected:u32,mode:u32)->u32{
    let Some(mode)=history_mode(mode)else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.redo_mode(expected,mode).unwrap_or(false))))
}

#[no_mangle]
pub extern "C" fn document_history_depth(id:u32,mode:u32)->u64{
    let Some(mode)=history_mode(mode)else{return u64::MAX;};
    SESSIONS.with(|sessions|sessions.borrow().get(&id).map_or(u64::MAX,|s|{
        let (undo,redo)=s.history_depth(mode);
        ((redo as u64)<<32)|(undo as u64)
    }))
}

#[no_mangle]
pub extern "C" fn document_set_history_limit(id:u32,limit:usize)->u32{
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.set_history_limit(limit).is_ok())))
}

#[no_mangle]
pub unsafe extern "C" fn document_set_source(id:u32,expected:u32,ptr:*const u8,len:usize,group_ptr:*const u8,group_len:usize,flags:u32)->u32{
    if flags>3{return 0;}
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Ok(group)=std::str::from_utf8(std::slice::from_raw_parts(group_ptr,group_len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|
        u32::from(s.set_source(expected,source.to_owned(),flags&2!=0,(flags&1!=0).then_some(group)).is_ok())))
}


fn projection_rules(bytes:&[u8])->Option<Vec<crate::projection::Rule>>{
    let values=serde_json::from_slice::<Vec<serde_json::Value>>(bytes).ok()?;
    crate::projection::rules_from_values(&values)
}

#[no_mangle]
pub unsafe extern "C" fn document_project(id:u32,sheet:usize,ptr:*const u8,len:usize)->u64{
    let Some(rules)=projection_rules(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.projection_json(sheet,&rules).ok()).map_or(0,packed_string))
}

#[no_mangle]
pub unsafe extern "C" fn document_project_evaluated(id:u32,sheet:usize,ptr:*const u8,len:usize)->u64{
    let Some(rules)=projection_rules(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.project_evaluated(sheet,&rules).ok()).map_or(0,packed_string))
}

#[no_mangle]
pub extern "C" fn document_project_saved(id:u32,sheet:usize,view:usize)->u64{
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.saved_projection_json(sheet,view).ok()).map_or(0,packed_string))
}

#[no_mangle]
pub extern "C" fn document_history_bytes(id:u32)->u64 {
    SESSIONS.with(|sessions|sessions.borrow().get(&id).map_or(u64::MAX,|s|s.history_bytes() as u64))
}

#[no_mangle]
pub extern "C" fn document_sort_keys(id:u32,sheet:usize,col:usize,evaluated:u32)->u64{
    if evaluated>1{return 0;}
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.sort_keys_json(sheet,col,evaluated==1).ok()).map_or(0,packed_string))
}
#[no_mangle]
pub extern "C" fn document_saved_rules(id:u32,sheet:usize,view:usize)->u64{
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.saved_rules_json(sheet,view).ok()).map_or(0,packed_string))
}
#[no_mangle]
pub unsafe extern "C" fn document_project_collated(id:u32,sheet:usize,expected:u32,ptr:*const u8,len:usize)->u64{
    let bytes=std::slice::from_raw_parts(ptr,len);
    let Ok(payload)=serde_json::from_slice::<serde_json::Value>(bytes)else{return 0;};
    let Some(values)=payload.get("rules").and_then(|x|x.as_array())else{return 0;};
    let Some(rules)=crate::projection::rules_from_values(values)else{return 0;};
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
    let evaluated=match payload.get("evaluated"){None=>false,Some(v)=>match v.as_bool(){Some(b)=>b,None=>return 0}};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.project_cached(expected,sheet,&rules,map,evaluated).ok()).map_or(0,packed_string))
}

#[no_mangle]
pub unsafe extern "C" fn format_semantic(ptr:*const u8,len:usize,pretty:u32)->u64{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let Ok(output)=crate::document::format_verified(source,layout)else{return 0;};
    packed_string(output)
}

#[no_mangle]
pub unsafe extern "C" fn format_semantic_range(ptr:*const u8,len:usize,pretty:u32,start:usize,end:usize)->u64{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    crate::document::format_verified_range(source,layout,Some((start,end))).map_or(0,packed_string)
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
pub unsafe extern "C" fn document_save_view(id:u32,expected:u32,sheet:usize,ptr:*const u8,len:usize,pretty:u32)->u32{
    if len>1024*1024{return 0;}
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let Ok(payload)=serde_json::from_slice::<serde_json::Value>(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Some(name)=payload.get("name").and_then(|v|v.as_str())else{return 0;};
    let Some(rules)=payload.get("columns").and_then(|v|v.as_array()).and_then(|v|crate::projection::rules_from_values(v))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.save_view(expected,sheet,name,&rules,layout).is_ok())))
}

#[no_mangle]
pub extern "C" fn document_set_sheet_layout(id:u32,expected:u32,sheet:usize,field:u32,value:u32,pretty:u32)->u32{
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let (columns,rows)=match (field,value){
        (0,0)=>(Some(None),None),(0,1)=>(Some(Some("fit")),None),
        (1,0)=>(None,Some(None)),(1,1)=>(None,Some(Some("ellipsis"))),
        _=>return 0
    };
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.set_sheet_layout_with_layout(expected,sheet,columns,rows,layout).is_ok())))
}

#[no_mangle]
pub unsafe extern "C" fn document_rename_sheet(id:u32,expected:u32,sheet:usize,ptr:*const u8,len:usize,pretty:u32)->u32{
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let Ok(name)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.rename_sheet_with_layout(expected,sheet,name,layout).is_ok())))
}
#[no_mangle]
pub extern "C" fn document_insert_column(id:u32,expected:u32,sheet:usize,after:u32,pretty:u32)->u32{
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let after=if after==u32::MAX{None}else{Some(after as usize)};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.insert_column(expected,sheet,after,layout).is_ok())))
}

#[no_mangle]
pub unsafe extern "C" fn document_edit_default(id:u32,expected:u32,sheet:usize,col:usize,ptr:*const u8,len:usize,pretty:u32)->u32{
    if len>1024*1024{return 0;}
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let Ok(value)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.edit_default(expected,sheet,col,value,layout).is_ok())))
}

#[no_mangle]
pub unsafe extern "C" fn document_edit_header(id:u32,expected:u32,ptr:*const u8,len:usize,pretty:u32)->u32{
    if len>1024*1024{return 0;}
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let Ok(input)=serde_json::from_slice::<serde_json::Value>(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Some(sheet)=input["sheet"].as_u64().and_then(|v|usize::try_from(v).ok())else{return 0;};
    let Some(values)=input["columns"].as_array()else{return 0;};
    if values.len()>1024{return 0;}
    let Some(columns)=values.iter().map(|v|v.as_u64().and_then(|n|usize::try_from(n).ok())).collect::<Option<Vec<_>>>()else{return 0;};
    let Some(op)=input["op"].as_str()else{return 0;};
    let key=input["key"].as_str().unwrap_or("");
    let value=input["value"].as_str().unwrap_or("");
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.edit_header(expected,sheet,&columns,op,key,value,layout).is_ok())))
}

#[no_mangle]
pub unsafe extern "C" fn document_edit_modifiers(id:u32,expected:u32,ptr:*const u8,len:usize,pretty:u32)->u32{
    if len>16*1024*1024{return 0;}
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    let Ok(input)=serde_json::from_slice::<serde_json::Value>(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let Some(addresses)=input["addresses"].as_array()else{return 0;};
    if addresses.len()>10_000{return 0;}
    let mut targets=Vec::with_capacity(addresses.len());
    for a in addresses{
        let index=|k:&str|a[k].as_u64().and_then(|v|usize::try_from(v).ok());
        let (Some(s),Some(r),Some(c))=(index("sheet"),index("row"),index("col"))else{return 0;};
        targets.push((s,r,c));
    }
    let Some(op)=input["op"].as_str()else{return 0;};
    let key=input["key"].as_str().unwrap_or("");
    let value=input["value"].as_str().unwrap_or("");
    SESSIONS.with(|sessions|{
        let mut sessions=sessions.borrow_mut();
        let Some(s)=sessions.get_mut(&id)else{return 0;};
        u32::from(s.edit_modifiers(expected,&targets,input["rowScope"].as_bool().unwrap_or(false),op,key,value,layout).is_ok())
    })
}

#[no_mangle]
pub unsafe extern "C" fn document_edit_cell(id:u32,expected:u32,sheet:usize,row:usize,col:usize,ptr:*const u8,len:usize,mode:u32,pretty:u32)->u32{
    let Ok(value)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    let layout=match pretty{0=>Layout::Compact,1=>Layout::Pretty,_=>return 0};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.edit_cell(expected,sheet,row,col,value,mode,layout).is_ok())))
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
pub extern "C" fn document_render_body(id:u32,flags:u32)->u64{
    if flags>5{return 0;}
    let mode=flags>>1;
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).and_then(|s|s.render_body(flags&1!=0,mode!=0,mode==1).ok()).map_or(0,packed_string))
}



#[no_mangle]
pub unsafe extern "C" fn document_replace(id:u32,expected:u32,ptr:*const u8,len:usize)->u32{
    let Ok(source)=std::str::from_utf8(std::slice::from_raw_parts(ptr,len))else{return 0;};
    SESSIONS.with(|sessions|sessions.borrow_mut().get_mut(&id).map_or(0,|s|u32::from(s.replace(expected,source.to_owned()).is_ok())))
}
#[no_mangle]
pub extern "C" fn document_parsed_blocks(id:u32)->u64{
    SESSIONS.with(|sessions|sessions.borrow().get(&id).map_or(u64::MAX,|s|s.parsed_blocks() as u64))
}
