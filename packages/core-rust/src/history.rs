//! Canonical reversible history, independent of parsing and source ownership.
//! Native documents supply UTF-8 bytes; browser hosts supply lossless UTF-16LE.
//! Only changed fragments are retained. The complete input is never stored.
use std::collections::VecDeque;

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum HistoryMode { Visual, Source }

pub(crate) struct Change {
    offset:usize,
    before:Vec<u8>,
    after:Vec<u8>,
}
impl Change {
    pub(crate) fn between(before:&[u8],after:&[u8])->Self{
        let start=before.iter().zip(after).take_while(|(a,b)|a==b).count();
        let suffix=before[start..].iter().rev().zip(after[start..].iter().rev()).take_while(|(a,b)|a==b).count();
        Self{offset:start,before:before[start..before.len()-suffix].to_vec(),after:after[start..after.len()-suffix].to_vec()}
    }
    pub(crate) fn apply(&self,source:&[u8],forward:bool)->Result<Vec<u8>,&'static str>{
        let (old,new)=if forward{(&self.before,&self.after)}else{(&self.after,&self.before)};
        let end=self.offset.checked_add(old.len()).ok_or("history offset")?;
        if source.get(self.offset..end)!=Some(old.as_slice()){return Err("history source mismatch");}
        let mut next=Vec::with_capacity(source.len()-old.len()+new.len());
        next.extend_from_slice(&source[..self.offset]);next.extend_from_slice(new);next.extend_from_slice(&source[end..]);
        Ok(next)
    }
}

pub(crate) struct History {
    past:VecDeque<Change>,
    future:Vec<Change>,
    mode:Option<HistoryMode>,
    group:Option<Vec<u8>>,
    limit:usize,
}
impl History {
    pub(crate) fn new(limit:usize)->Result<Self,&'static str>{
        if limit==0{return Err("invalid history limit");}
        Ok(Self{past:VecDeque::new(),future:Vec::new(),mode:None,group:None,limit})
    }
    pub(crate) fn clear(&mut self){
        self.past.clear();self.future.clear();self.mode=None;self.group=None;
    }
    pub(crate) fn depth(&self,mode:HistoryMode)->(usize,usize){
        if self.mode==Some(mode){(self.past.len(),self.future.len())}else{(0,0)}
    }
    pub(crate) fn set_limit(&mut self,limit:usize)->Result<(),&'static str>{
        if limit==0{return Err("invalid history limit");}
        self.limit=limit;
        while self.past.len()>limit{self.past.pop_front();}
        if self.future.len()>limit{self.future.drain(..self.future.len()-limit);}
        Ok(())
    }
    pub(crate) fn bytes(&self)->usize{
        self.past.iter().chain(&self.future).map(|c|c.before.len()+c.after.len()).sum()
    }
    fn push(&mut self,change:Change){
        if self.past.len()==self.limit{self.past.pop_front();}
        self.past.push_back(change);
    }
    pub(crate) fn record(&mut self,before:&[u8],after:&[u8],mode:HistoryMode,merge:bool,group:Option<&[u8]>)->Result<(),&'static str>{
        // Equal snapshots are allowed when transferring an existing grouped
        // history entry; normal document publication excludes no-op edits.
        let compose=mode==HistoryMode::Source&&self.mode==Some(mode)&&merge&&group.is_some()
            &&self.group.as_deref()==group&&!self.past.is_empty();
        let change=if compose{
            let original=self.past.back().unwrap().apply(before,false)?;
            Change::between(&original,after)
        }else{Change::between(before,after)};
        if self.mode!=Some(mode){self.clear();}
        if compose{self.past.pop_back();}
        self.push(change);
        self.future.clear();
        self.mode=Some(mode);
        self.group=group.map(|g|g.to_vec());
        Ok(())
    }
    /// Preview without consuming an entry; native sessions validate the
    /// reparsed candidate before advancing the history cursor.
    pub(crate) fn preview(&self,source:&[u8],mode:HistoryMode,forward:bool)->Result<Option<Vec<u8>>,&'static str>{
        if self.mode!=Some(mode){return Ok(None);}
        let change=if forward{self.future.last()}else{self.past.back()};
        change.map(|c|c.apply(source,forward)).transpose()
    }
    pub(crate) fn advance(&mut self,forward:bool){
        if forward{let change=self.future.pop().expect("previewed redo");self.push(change);}
        else{self.future.push(self.past.pop_back().expect("previewed undo"));}
        self.group=None;
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn exact_arbitrary_bytes_and_grouped_noop(){
        let mut h=History::new(2).unwrap();
        let a=[0x3d,0xd8,0x00,0xde];
        let b=[0x3d,0xd8];
        h.record(&a,&b,HistoryMode::Source,false,Some(b"typing")).unwrap();
        h.record(&b,&a,HistoryMode::Source,true,Some(b"typing")).unwrap();
        assert_eq!(h.depth(HistoryMode::Source),(1,0));
        assert_eq!(h.preview(&a,HistoryMode::Source,false).unwrap(),Some(a.to_vec()));
        h.advance(false);
        assert_eq!(h.preview(&a,HistoryMode::Source,true).unwrap(),Some(a.to_vec()));
    }
}
