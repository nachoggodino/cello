//! Single native dispatcher for editor commands. The host transports JSON;
//! all document-dependent validation, expansion and batch atomicity live here.
use crate::{document::ScalarEdit,retained::Session,Layout};
use serde_json::Value;
use crate::{document::structure::Operation,formula::structural::Axis};

type Result<T> = std::result::Result<T,&'static str>;

fn string<'a>(v:&'a Value,key:&str)->Result<&'a str>{
    v.get(key).and_then(Value::as_str).ok_or("invalid command string")
}
fn index(v:&Value,key:&str)->Result<usize>{
    v.get(key).and_then(Value::as_u64).filter(|n|*n<u32::MAX as u64)
        .and_then(|n|usize::try_from(n).ok()).ok_or("invalid command index")
}
fn optional_index(v:&Value,key:&str)->Result<Option<usize>>{
    if v.get(key).is_none(){Ok(None)}else{index(v,key).map(Some)}
}
fn optional_string<'a>(v:&'a Value,key:&str)->Result<Option<&'a str>>{
    if v.get(key).is_none(){Ok(None)}else{string(v,key).map(Some)}
}
fn boolean(v:&Value,key:&str)->Result<bool>{
    v.get(key).and_then(Value::as_bool).ok_or("invalid command boolean")
}
fn array<'a>(v:&'a Value,key:&str,max:usize)->Result<&'a [Value]>{
    v.get(key).and_then(Value::as_array).filter(|a|a.len()<=max).map(Vec::as_slice).ok_or("invalid command array")
}
fn address(v:&Value)->Result<(usize,usize,usize)>{
    Ok((index(v,"sheetIndex")?,index(v,"rowIndex")?,index(v,"colIndex")?))
}
fn nonempty(value:&str)->Result<&str>{
    if value.trim_matches(crate::semantic::ws).is_empty(){Err("invalid empty command value")}else{Ok(value)}
}

impl Session {
    pub fn command(&mut self,expected:u32,command:&Value,layout:Layout)->Result<()>{
        if expected!=self.revision(){return Err("stale revision");}
        let kind=string(command,"type")?;
        if kind=="batch"||(kind=="update-default"&&command.get("ensureHeader").is_some()){
            return self.command_transaction(expected,|candidate|{
                let mut pending=vec![command];
                let mut count=0;
                while let Some(leaf)=pending.pop(){
                    count+=1;
                    if count>1000{return Err("command limit");}
                    if string(leaf,"type")?=="batch"{
                        let children=array(leaf,"commands",1000)?;
                        if children.is_empty(){return Err("invalid empty batch");}
                        pending.extend(children.iter().rev());
                    }else{execute_leaf(candidate,leaf,layout)?;}
                }
                Ok(())
            });
        }
        execute_leaf(self,command,layout)
    }
}

fn execute_leaf(session:&mut Session,v:&Value,layout:Layout)->Result<()>{
    let revision=session.revision();
    let kind=string(v,"type")?;
    let sheet=||index(v,"sheetIndex");
    let col=||index(v,"colIndex");
    match kind {
        "update-cell"=>{
            let (s,r,c)=address(&v["address"])?;
            let mode=match string(v,"mode")?{"source"=>0,"content"=>1,"raw"=>2,_=>return Err("invalid content mode")};
            session.edit_cell(revision,s,r,c,string(v,"source")?,mode,layout)
        },
        "update-default"=>{
            let s=sheet()?;let c=col()?;let source=string(v,"source")?;
            if v.get("ensureHeader").is_some()&&boolean(v,"ensureHeader")?&&!session.has_header(s)?{
                session.edit_header(revision,s,&[0],"header","","",layout)?;
            }
            session.edit_default(session.revision(),s,c,source,layout)
        },
        "update-header"=>session.edit_header(revision,sheet()?,&[col()?],"header","",string(v,"source")?,layout),
        "toggle-column-fit"=>session.edit_header(revision,sheet()?,&[col()?],"fit","","",layout),
        "set-column-width"=>{
            let value=optional_string(v,"value")?.map(nonempty).transpose()?.unwrap_or("");
            session.edit_header(revision,sheet()?,&[col()?],"width","",value,layout)
        },
        "toggle-row-wrap"|"set-row-height"=>{
            let a=address(&v["address"])?;
            let (op,value)=if kind=="toggle-row-wrap"{("wrap","")}else{("set",optional_string(v,"value")?.map(nonempty).transpose()?.unwrap_or(""))};
            session.edit_modifiers(revision,&[a],true,op,"height",value,layout)
        },
        "update-modifiers"|"toggle-modifier"|"set-color"|"set-tone"|"set-digits"|"set-unit"=>{
            let digits;
            let (op,key,value)=match kind{
                "set-unit"=>("unit","",string(v,"value")?),
                "set-digits"=>{
                    digits=optional_index(v,"value")?.map(|n|n.to_string()).unwrap_or_default();
                    ("digits","",digits.as_str())
                },
                "update-modifiers"=>("replace","",string(v,"source")?),
                "toggle-modifier"=>{
                    let key=string(v,"key")?;
                    if !matches!(key,"bold"|"italic"|"strike"){return Err("invalid toggle modifier");}
                    ("toggle",key,"")
                },
                "set-color"=>{
                    let key=string(v,"key")?;
                    if !matches!(key,"bg"|"color"){return Err("invalid color modifier");}
                    ("set",key,string(v,"value")?)
                },
                _=>{
                    let value=string(v,"value")?;
                    if !matches!(value,"ok"|"warn"|"error"|"info"|"muted"|"accent"){return Err("invalid tone value");}
                    ("set","tone",value)
                }
            };
            let target=&v["target"];
            match string(target,"scope")?{
                "column"=>{
                    let columns=array(target,"colIndexes",1024)?.iter().map(|n|n.as_u64().filter(|n|*n<u32::MAX as u64).and_then(|n|usize::try_from(n).ok()).ok_or("invalid column index")).collect::<Result<Vec<_>>>()?;
                    if columns.is_empty(){return Err("invalid empty target");}
                    session.edit_header(revision,index(target,"sheetIndex")?,&columns,op,key,value,layout)
                },
                scope@("cell"|"row")=>{
                    let addresses=array(target,"addresses",10_000)?.iter().map(address).collect::<Result<Vec<_>>>()?;
                    if addresses.is_empty(){return Err("invalid empty target");}
                    session.edit_modifiers(revision,&addresses,scope=="row",op,key,value,layout)
                },
                _=>Err("invalid modifier scope")
            }
        },
        "remove-row"=>session.structure(revision,sheet()?,Operation::Remove(Axis::Row,index(v,"rowIndex")?),layout),
        "remove-column"=>session.structure(revision,sheet()?,Operation::Remove(Axis::Column,col()?),layout),
        "unmerge-cell"=>{
            let(s,r,c)=address(&v["address"])?;
            session.structure(revision,s,Operation::Unmerge(r,c),layout)
        },
        "merge-cell"=>{
            let(s,r,c)=address(&v["address"])?;
            session.merge_cell(revision,s,r,c,string(v,"direction")?,layout)
        },
        "set-sheet-columns"=>{
            let mode=match optional_string(v,"mode")?{None|Some("normal")=>None,Some("fit")=>Some("fit"),_=>return Err("invalid column layout")};
            session.set_sheet_layout_with_layout(revision,sheet()?,Some(mode),None,layout)
        },
        "set-sheet-rows"=>{
            let mode=match optional_string(v,"mode")?{None|Some("wrap")=>None,Some("ellipsis")=>Some("ellipsis"),_=>return Err("invalid row layout")};
            session.set_sheet_layout_with_layout(revision,sheet()?,None,Some(mode),layout)
        },
        "save-view"=>{
            let rules=crate::projection::rules_from_values(array(v,"columns",1024)?).ok_or("invalid view rules")?;
            session.save_view(revision,sheet()?,string(v,"name")?,&rules,layout)
        },
        "add-row"=>session.insert_row(revision,sheet()?,optional_index(v,"afterRowIndex")?,layout),
        "add-column"=>session.insert_column(revision,sheet()?,optional_index(v,"afterColIndex")?,layout),
        "add-sheet"=>session.append_sheet(revision,layout),
        "remove-sheet"=>session.remove_sheet(revision,sheet()?,layout),
        "rename-sheet"=>session.rename_sheet_with_layout(revision,sheet()?,nonempty(string(v,"name")?)?,layout),
        "fill-range"|"clear-range"|"paste-matrix"=>range_command(session,v,kind,layout),
        _=>Err("invalid command type")
    }
}

fn range_command(session:&mut Session,v:&Value,kind:&str,layout:Layout)->Result<()>{
    let revision=session.revision();
    let mut edits=Vec::new();
    if kind=="paste-matrix"{
        let(s,row,col)=address(&v["start"])?;
        let matrix=array(v,"matrix",10_000)?;
        if matrix.is_empty(){return Err("invalid empty matrix");}
        for (r,values) in matrix.iter().enumerate(){
            let values=values.as_array().filter(|a|!a.is_empty()).ok_or("invalid paste row")?;
            if values.len()>10_000-edits.len(){return Err("range edit limit");}
            for (c,value) in values.iter().enumerate(){
                let row=row.checked_add(r).filter(|n|*n<u32::MAX as usize).ok_or("invalid row index")?;
                let col=col.checked_add(c).filter(|n|*n<u32::MAX as usize).ok_or("invalid column index")?;
                let replacement=value.as_str().ok_or("invalid paste value")?;
                edits.push(ScalarEdit{sheet:s,row,col,replacement});
            }
        }
    }else{
        let range=&v["range"];
        let s=index(range,"sheetIndex")?;
        let (r0,r1,c0,c1)=(index(range,"startRow")?,index(range,"endRow")?,index(range,"startCol")?,index(range,"endCol")?);
        if r1<r0||c1<c0{return Err("invalid range bounds");}
        if (r1-r0+1).checked_mul(c1-c0+1).is_none_or(|n|n>10_000){return Err("range edit limit");}
        let replacement=if kind=="fill-range"{string(v,"source")?}else{""};
        for row in r0..=r1{for col in c0..=c1{edits.push(ScalarEdit{sheet:s,row,col,replacement});}}
    }
    if kind=="clear-range"&&!boolean(v,"includeModifiers")?{
        let addresses=edits.iter().map(|e|(e.sheet,e.row,e.col)).collect::<Vec<_>>();
        session.edit_modifiers(revision,&addresses,false,"clear","","",layout)
    }else{session.edit_tokens(revision,&edits,layout)}
}

/// Classification belongs at the native boundary, never in a shadow validator.
pub(crate) fn failure_reason(message:&str)->&'static str{
    if message.starts_with("invalid")||matches!(message,"sheet address"|"row address"|"column address"|"cell address"|"unsupported name"|"unsupported or duplicate saved view"|"duplicate sheet identity"|"duplicate column"|"duplicate row target"|"duplicate batch address"|"command limit"|"range edit limit"){
        "invalid-command"
    }else{"unsupported-source-region"}
}

#[cfg(test)]
mod tests{
    use super::*;
    use serde_json::json;
    #[test]
    fn compound_native_commands_are_one_revision_and_fail_atomically(){
        let source="@sheet S\n|A|B|";
        let mut session=Session::open(source.into()).unwrap();
        let command=json!({"type":"batch","commands":[{"type":"rename-sheet","sheetIndex":0,"name":"T"},{"type":"update-cell","address":{"sheetIndex":9,"rowIndex":0,"colIndex":0},"source":"X","mode":"source"}]});
        assert!(session.command(0,&command,Layout::Compact).is_err());
        assert_eq!(session.source(),source);assert_eq!(session.revision(),0);
        let command=json!({"type":"batch","commands":[{"type":"rename-sheet","sheetIndex":0,"name":"T"},{"type":"update-cell","address":{"sheetIndex":0,"rowIndex":0,"colIndex":1},"source":"X","mode":"source"}]});
        session.command(0,&command,Layout::Compact).unwrap();
        assert_eq!(session.source(),"@sheet T\n|A|X|");assert_eq!(session.revision(),1);
        assert!(session.undo(1).unwrap());assert_eq!(session.source(),source);
    }
    #[test]
    fn native_range_bounds_and_bad_tones_fail_without_mutation(){
        let source="@sheet S\n|A|B|";
        let mut s=Session::open(source.into()).unwrap();
        for command in [
            json!({"type":"fill-range","range":{"sheetIndex":0,"startRow":0,"endRow":100000,"startCol":0,"endCol":1},"source":"X"}),
            json!({"type":"set-tone","target":{"scope":"cell","addresses":[{"sheetIndex":0,"rowIndex":0,"colIndex":0}]},"value":"invalid"}),
            json!({"type":"paste-matrix","start":{"sheetIndex":0,"rowIndex":0,"colIndex":0},"matrix":[["ok","A|B"]]}),
        ]{assert!(s.command(0,&command,Layout::Compact).is_err());assert_eq!(s.source(),source);assert_eq!(s.revision(),0);}
    }
}
