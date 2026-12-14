//! Standalone HTML uses the exact same projection implementation as a
//! retained document. The binary envelope carries only already-rendered
//! scalar values, rules and host collation ranks; no parser or evaluator.
use crate::projection::{self,Rule,Scalar};
use crate::wasm_memory::packed_bytes;
use std::borrow::Cow;
use std::collections::BTreeMap;

// These are ECMAScript number primitives, not another filter engine.
// The standalone host already provides Intl.Collator ranks. It also
// provides Number and String conversions so a tiny projection-only link
// need not contain the standard library's decimal conversion tables.
#[link(wasm_import_module = "cello_host")]
extern "C" {
    fn parse_number(ptr:*const u8,len:usize)->f64;
    fn format_number(value:f64)->u64;
}

pub(crate) fn finite_number(source:&str)->Option<f64>{
    if source.is_empty(){return None;}
    let n=unsafe{parse_number(source.as_ptr(),source.len())};
    n.is_finite().then_some(n)
}

pub(crate) fn number_text(value:f64)->String{
    let packed=unsafe{format_number(value)};
    let ptr=(packed as u32) as *mut u8;
    let len=(packed>>32) as usize;
    // The host allocates through this module's allocate export and
    // transfers the exact allocation to Rust. Number strings are UTF-8.
    let bytes=unsafe{Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr,len))};
    String::from_utf8(bytes.into_vec()).expect("host number text")
}

struct Input<'a>(&'a [u8]);
impl<'a> Input<'a>{
    fn take(&mut self,len:usize)->Option<&'a [u8]>{
        let (head,tail)=self.0.split_at_checked(len)?;
        self.0=tail;Some(head)
    }
    fn byte(&mut self)->Option<u8>{Some(self.take(1)?[0])}
    fn u32(&mut self)->Option<usize>{Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?) as usize)}
    fn count(&mut self,minimum:usize)->Option<usize>{let n=self.u32()?;(n<=self.0.len()/minimum).then_some(n)}
    fn text(&mut self)->Option<&'a str>{let len=self.u32()?;std::str::from_utf8(self.take(len)?).ok()}
    fn scalar(&mut self)->Option<Scalar<'a>>{
        Some(match self.byte()?{
            0=>Scalar::Blank,
            1=>{let n=f64::from_le_bytes(self.take(8)?.try_into().ok()?);if !n.is_finite(){return None;}Scalar::Number(n)},
            2=>Scalar::Boolean(match self.byte()?{0=>false,1=>true,_=>return None}),
            3=>Scalar::Text(Cow::Borrowed(self.text()?)),
            _=>return None,
        })
    }
}
fn project_rows(bytes:&[u8])->Option<Vec<u8>>{
    let mut input=Input(bytes);
    let count=input.count(5)?;
    let mut rows=Vec::with_capacity(count);
    for _ in 0..count{
        let header=match input.byte()?{0=>false,1=>true,_=>return None};
        let count=input.count(1)?;
        let mut cells=Vec::with_capacity(count);
        for _ in 0..count{cells.push(input.scalar()?);}
        rows.push((header,cells));
    }
    let count=input.count(5)?;
    let mut rules=Vec::with_capacity(count);
    for _ in 0..count{
        let filter=input.text()?;
        let sort=match input.byte()?{0=>None,1=>Some("asc".into()),2=>Some("desc".into()),_=>return None};
        rules.push(Rule{filter:(!filter.is_empty()).then(||filter.to_owned()),sort});
    }
    let count=input.count(8)?;
    let mut ranks=BTreeMap::new();
    for _ in 0..count{let text=input.text()?.to_owned();let rank=input.u32()?;if ranks.insert(text,rank).is_some(){return None;}}
    if !input.0.is_empty(){return None;}
    let (visible,hidden)=projection::project(rows.len(),|i|rows[i].0,|i,j|Ok(rows[i].1.get(j).cloned().unwrap_or(Scalar::Blank)),&rules,Some(&ranks)).ok()?;
    let mut result=Vec::with_capacity((visible.len()+1)*4);
    result.extend_from_slice(&(hidden as u32).to_le_bytes());
    for row in visible{result.extend_from_slice(&(row as u32).to_le_bytes());}
    Some(result)
}

#[no_mangle]
pub unsafe extern "C" fn view_project_rows(ptr:*const u8,len:usize)->u64{
    if len>64*1024*1024{return 0;}
    project_rows(std::slice::from_raw_parts(ptr,len)).map_or(0,packed_bytes)
}

#[no_mangle]
pub unsafe extern "C" fn view_filter_valid(ptr:*const u8,len:usize)->u32{
    if len>1024*1024{return 0;}
    std::str::from_utf8(std::slice::from_raw_parts(ptr,len)).ok().map_or(0,|s|u32::from(projection::filter_valid(s)))
}
