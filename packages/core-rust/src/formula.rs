//! Cello reference translation. HyperFormula alone evaluates the translated
//! expression; no expression evaluation is performed in this module.
pub(crate) mod structural;
use std::collections::BTreeMap;
use std::fmt::Write;
use crate::semantic::{string,ws};

pub(crate) struct SheetIndex {
    pub name:String,
    pub first:usize,
    pub last:usize,
    pub empty:usize,
    pub columns:BTreeMap<String,usize>,
}
pub(crate) struct Translation {
    pub formulas:String,
    pub warnings:Vec<(String,String,String)>,
}
impl Translation {
    pub fn new()->Self{Self{formulas:String::from("{"),warnings:Vec::new()}}
    pub fn write_json(mut self,out:&mut String){
        self.formulas.push('}');
        out.push_str(r#","translated":"#);
        out.push_str(&self.formulas);
        out.push_str(r#","diagnostics":["#);
        for (i,(sheet,token,reference)) in self.warnings.iter().enumerate(){
            if i>0{out.push(',');}
            out.push_str(r#"{"level":"warning","severity":"warning","code":"formula-empty-reference","stage":"evaluate","category":"reference","sheet":"#);
            string(out,sheet);
            out.push_str(r#","context":{"reference":"#);string(out,token);
            out.push_str(r#"},"message":"#);
            string(out,&format!("Named reference \"{reference}\" has no data rows to resolve."));
            out.push('}');
        }
        out.push(']');
    }
    pub fn add(&mut self,sheet:usize,row:usize,col:usize,formula:&str,index:&[SheetIndex],headers:&[std::borrow::Cow<'_,str>]){
        let local=headers.iter().enumerate().filter(|(_,name)|!name.trim_matches(ws).is_empty()).map(|(i,name)|(name.to_lowercase(),i+1)).collect();
        let translated=translate(formula,sheet,index,row,&local,&mut self.warnings);
        if self.formulas.len()>1{self.formulas.push(',');}
        write!(&mut self.formulas,r#""{}:{}:{}":"#,sheet,row,col).unwrap();
        string(&mut self.formulas,&translated);
    }
}

fn start(b:u8)->bool{b.is_ascii_alphabetic()||b==b'_'}
fn word(b:u8)->bool{start(b)||b.is_ascii_digit()}
fn name_end(b:&[u8],i:usize)->Option<usize>{
    if !b.get(i).copied().is_some_and(start){return None;}
    Some(i+1+b[i+1..].iter().take_while(|&&c|word(c)).count())
}
#[derive(Clone,Copy)]
enum Span<'a>{Bare,Single(&'a str),Range(&'a str,&'a str),All}
fn reference(s:&str,i:usize)->Option<(&str,Span<'_>,usize)>{
    let b=s.as_bytes();
    let n=name_end(b,i)?;
    let token=&s[i..n];
    if b.get(n)!=Some(&b'['){return Some((token,Span::Bare,n));}
    let mut p=n+1;
    if b.get(p..p+2)==Some(b"*]"){return Some((token,Span::All,p+2));}
    let first=p;
    while b.get(p).is_some_and(u8::is_ascii_digit){p+=1;}
    if p==first{return Some((token,Span::Bare,n));}
    let a=&s[first..p];
    if b.get(p)==Some(&b']'){return Some((token,Span::Single(a),p+1));}
    if b.get(p)==Some(&b':'){
        p+=1;
        let second=p;
        while b.get(p).is_some_and(u8::is_ascii_digit){p+=1;}
        if p>second&&b.get(p)==Some(&b']'){return Some((token,Span::Range(a,&s[second..p]),p+1));}
    }
    Some((token,Span::Bare,n))
}
fn a1(token:&str)->bool{
    let letters=token.bytes().take_while(u8::is_ascii_alphabetic).count();
    (1..=3).contains(&letters)&&letters<token.len()&&token.as_bytes()[letters..].iter().all(u8::is_ascii_digit)
}
fn column(mut col:usize)->String{
    let mut chars=Vec::new();
    while col>0{col-=1;chars.push((b'A'+(col%26) as u8) as char);col/=26;}
    chars.into_iter().rev().collect()
}
fn replace(s:&str,mut f:impl FnMut(usize)->Option<(usize,String)>)->String{
    let mut out=String::with_capacity(s.len());
    let mut i=0;
    while i<s.len(){
        if let Some((end,text))=f(i){out.push_str(&text);i=end;}
        else{let ch=s[i..].chars().next().unwrap();out.push(ch);i+=ch.len_utf8();}
    }
    out
}
fn quoted_end(s:&str,i:usize)->Option<usize>{
    if s.as_bytes()[i]!=b'"'{return None;}
    let mut chars=s[i+1..].char_indices();
    while let Some((j,ch))=chars.next(){
        if ch=='"'{return Some(i+j+2);}
        if ch=='\\'{let (_,escaped)=chars.next()?;if matches!(escaped,'\r'|'\n'|'\u{2028}'|'\u{2029}'){return None;}}
    }
    None
}
fn aggregate(s:&str,i:usize,n:usize)->bool{
    if !matches!(s[..i].trim_end_matches(ws).chars().next_back(),Some('('|','))||
       !matches!(s[n..].trim_start_matches(ws).chars().next(),Some(')'|',')){return false;}
    let mut depth=0;
    for (p,ch) in s[..i].char_indices().rev(){
        match ch{
            ')'=>depth+=1,
            '(' if depth>0=>depth-=1,
            '('=>{
                let before=s[..p].trim_end_matches(ws);
                let len=before.bytes().rev().take_while(|&b|start(b)).count();
                return matches!(before[before.len()-len..].to_ascii_uppercase().as_str(),"SUM"|"AVG"|"AVERAGE"|"MIN"|"MAX"|"COUNT"|"COUNTA"|"PRODUCT");
            }
            _=>{}
        }
    }
    false
}
fn full_range(target:&SheetIndex,col:&str,qualified:bool,fallback:&str,current:&str,token:&str,warnings:&mut Vec<(String,String,String)>)->String{
    if target.first==0||target.last==0{
        let reference=if qualified{format!("{}!{token}",target.name)}else{token.into()};
        warnings.push((current.into(),token.into(),reference));
        return fallback.into();
    }
    let range=format!("{col}{}:{col}{}",target.first,target.last);
    if qualified{format!("{}!{range}",target.name)}else{range}
}
fn translate(formula:&str,sheet:usize,index:&[SheetIndex],row:usize,local:&BTreeMap<String,usize>,warnings:&mut Vec<(String,String,String)>)->String{
    let current=&index[sheet];
    let mut literals=Vec::new();
    let masked=replace(formula,|i|{let end=quoted_end(formula,i)?;literals.push(&formula[i..end]);Some((end,"\"\"".into()))});
    let normalized=replace(&masked,|i|{
        let b=masked.as_bytes();
        if i>0&&word(b[i-1])||!b.get(i..i+3).is_some_and(|s|s.eq_ignore_ascii_case(b"avg")){return None;}
        let rest=&masked[i+3..];
        let trimmed=rest.trim_start_matches(ws);
        trimmed.starts_with('(').then(|| (i+3+rest.len()-trimmed.len()+1,"AVERAGE(".into()))
    });
    let qualified=replace(&normalized,|i|{
        if !normalized[i..].starts_with("!!"){return None;}
        let (_,_,end)=reference(&normalized,i+2)?;
        Some((end,format!("{}!{}",index[0].name,&normalized[i+2..end])))
    });
    let cross=replace(&qualified,|i|{
        let n=name_end(qualified.as_bytes(),i)?;
        if qualified.as_bytes().get(n)!=Some(&b'!'){return None;}
        let (token,span,end)=reference(&qualified,n+1)?;
        let original=&qualified[i..end];
        let target=index.iter().find(|t|t.name==qualified[i..n]);
        let result=target.and_then(|t|t.columns.get(&token.to_lowercase()).map(|&col|(t,col))).filter(|_|!a1(token));
        let Some((target,c))=result else{return Some((end,original.into()));};
        let col=column(c);
        let text=match span{
            Span::Single(a)=>format!("{}!{col}{a}",target.name),
            Span::Range(a,b)=>format!("{}!{col}{a}:{col}{b}",target.name),
            Span::Bare|Span::All=>full_range(target,&col,true,original,&current.name,token,warnings),
        };
        Some((end,text))
    });
    let translated=replace(&cross,|i|{
        let (token,span,end)=reference(&cross,i)?;
        let original=&cross[i..end];
        let prev=i.checked_sub(1).map(|p|cross.as_bytes()[p]);
        let next=cross.as_bytes().get(end).copied();
        if prev.is_some_and(|b|word(b)||matches!(b,b'.'|b'!'|b'"'))||next.is_some_and(|b|word(b)||matches!(b,b'!'|b'('))||a1(token)||token.eq_ignore_ascii_case("TRUE")||token.eq_ignore_ascii_case("FALSE"){
            return Some((end,original.into()));
        }
        let Some(&c)=local.get(&token.to_lowercase()) else{return Some((end,original.into()));};
        let col=column(c);
        let text=match span{
            Span::Single(a)=>format!("{col}{a}"),
            Span::Range(a,b)=>format!("{col}{a}:{col}{b}"),
            Span::All=>full_range(current,&col,false,original,&current.name,token,warnings),
            Span::Bare if aggregate(&cross,i,end)=>{
                if row>current.first{format!("{col}{}:{col}{}",current.first,row-1)}
                else if current.first!=0{format!("{col}{}:{col}{}",current.empty,current.empty)}
                else{full_range(current,&col,false,original,&current.name,token,warnings)}
            }
            Span::Bare=>format!("{col}{row}"),
        };
        Some((end,text))
    });
    let mut literals=literals.into_iter();
    replace(&translated,|i|translated[i..].starts_with("\"\"").then(||(i+2,literals.next().unwrap_or("\"\"").into())))
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn translation_preserves_literals_and_expands_named_refs(){
        let index=[SheetIndex{name:"Data".into(),first:2,last:3,empty:4,columns:BTreeMap::from([("amount".into(),1)])}];
        let mut warnings=Vec::new();
        let local=index[0].columns.clone();
        assert_eq!(translate("=AVG(Amount)+SUM(!!Amount[*])+Amount[03]+\"Amount\"+A1",0,&index,3,&local,&mut warnings),"=AVERAGE(A2:A2)+SUM(Data!A2:A3)+A03+\"Amount\"+A1");
        assert!(warnings.is_empty());
    }
}
