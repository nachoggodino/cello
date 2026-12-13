//! Deliberately bounded numeric evaluator. Unsupported functions, precision,
//! coercions and references fail closed, rather than invent spreadsheet results.
use std::collections::{BTreeMap,BTreeSet};

pub enum Input<'a>{ Number(f64), Formula(&'a str,&'a [std::borrow::Cow<'a,str>]), Blank, Other }
pub type Address=(usize,usize);

fn exact(n:f64)->Result<f64,&'static str>{
    if n.is_finite() && n.abs()<=1_000_000_000.0 && (n*1024.0).fract()==0.0 {Ok(if n==0.0{0.0}else{n})}
    else {Err("numeric precision outside experimental domain")}
}
pub struct Engine<'a,F:Fn(Address)->Input<'a>>{
    input:F,
    rows:usize,
    first_data:usize,
    memo:BTreeMap<Address,f64>,
    active:BTreeSet<Address>,
    prefix:BTreeMap<(usize,usize),f64>,
    budget:usize,
}
impl<'a,F:Fn(Address)->Input<'a>> Engine<'a,F>{
    pub fn new(input:F,rows:usize,first_data:usize)->Self{
        Self{input,rows,first_data,memo:BTreeMap::new(),active:BTreeSet::new(),prefix:BTreeMap::new(),budget:5_000_000}
    }
    fn tick(&mut self)->Result<(),&'static str>{
        self.budget=self.budget.checked_sub(1).ok_or("formula work limit")?;
        Ok(())
    }
    pub fn value(&mut self,address:Address)->Result<f64,&'static str>{
        self.tick()?;
        if let Some(v)=self.memo.get(&address){return Ok(*v);}
        if address.0>=self.rows{return Err("reference outside sheet");}
        match (self.input)(address){
            Input::Number(n)=>exact(n),
            Input::Formula(formula,headers)=>{
                if self.active.len()>=128 || !self.active.insert(address){return Err("formula cycle or depth limit");}
                let result=(||{
                    if formula.len()>4096 || !formula.is_ascii(){return Err("unsupported formula text");}
                    let body=formula.strip_prefix('=').ok_or("formula marker")?;
                    let mut parser=Parser{body,pos:0,depth:0,address,headers,engine:self};
                    let value=parser.expression()?;
                    parser.space();
                    if parser.pos!=body.len(){return Err("unsupported formula syntax");}
                    exact(value)
                })();
                self.active.remove(&address);
                let value=result?;
                self.memo.insert(address,value);
                Ok(value)
            }
            _=>Err("unsupported numeric reference or coercion"),
        }
    }
    fn range_value(&mut self,address:Address)->Result<f64,&'static str>{
        match (self.input)(address){
            Input::Blank|Input::Other=>Ok(0.0),
            _=>self.value(address),
        }
    }
    fn preceding_sum(&mut self,col:usize,end:usize)->Result<f64,&'static str>{
        if end<=self.first_data{return Ok(0.0);}
        let start=self.first_data;
        let (mut cursor,mut total)=self.prefix.range((col,start)..=(col,end)).next_back().map(|(&(c,i),&v)|{debug_assert_eq!(c,col);(i,v)}).unwrap_or((start,0.0));
        while cursor<end{
            self.tick()?;
            total=exact(total+self.range_value((cursor,col))?)?;
            cursor+=1;
            self.prefix.insert((col,cursor),total);
        }
        Ok(total)
    }
    fn explicit_sum(&mut self,a:Address,b:Address)->Result<f64,&'static str>{
        if a.0>b.0 || a.1>b.1 || b.0>=self.rows || b.1>=1024{return Err("invalid sum range");}
        let mut total=0.0;
        for row in a.0..=b.0{
            for col in a.1..=b.1{self.tick()?;total=exact(total+self.range_value((row,col))?)?;}
        }
        Ok(total)
    }
}
struct Parser<'s,'a,F:Fn(Address)->Input<'a>>{
    body:&'a str,pos:usize,depth:usize,address:Address,
    headers:&'a [std::borrow::Cow<'a,str>],engine:&'s mut Engine<'a,F>,
}
impl<'a,F:Fn(Address)->Input<'a>> Parser<'_,'a,F>{
    fn space(&mut self){while self.body.as_bytes().get(self.pos).is_some_and(|c|c.is_ascii_whitespace()){self.pos+=1;}}
    fn take(&mut self,ch:u8)->bool{self.space();if self.body.as_bytes().get(self.pos)==Some(&ch){self.pos+=1;true}else{false}}
    fn expression(&mut self)->Result<f64,&'static str>{
        let mut v=self.term()?;
        loop{
            if self.take(b'+'){v=exact(v+self.term()?)?;}
            else if self.take(b'-'){v=exact(v-self.term()?)?;}
            else{return Ok(v);}
        }
    }
    fn term(&mut self)->Result<f64,&'static str>{
        let mut v=self.atom()?;
        loop{
            if self.take(b'*'){v=exact(v*self.atom()?)?;}
            else if self.take(b'/'){
                let d=self.atom()?;
                if d==0.0{return Err("division by zero");}
                let result=exact(v/d)?;
                if result*d!=v{return Err("inexact division");}
                v=result;
            }else{return Ok(v);}
        }
    }
    fn atom(&mut self)->Result<f64,&'static str>{
        self.engine.tick()?;
        if self.depth>=64{return Err("expression depth limit");}
        self.depth+=1;
        let result=self.atom_inner();
        self.depth-=1;
        result
    }
    fn atom_inner(&mut self)->Result<f64,&'static str>{
        if self.take(b'+'){return self.atom();}
        if self.take(b'-'){return exact(-self.atom()?);}
        if self.take(b'('){
            let v=self.expression()?;
            if !self.take(b')'){return Err("missing closing parenthesis");}
            return Ok(v);
        }
        self.space();
        let start=self.pos;
        if self.body.as_bytes().get(start).is_some_and(|c|c.is_ascii_digit()||*c==b'.'){
            while self.body.as_bytes().get(self.pos).is_some_and(|c|c.is_ascii_digit()||*c==b'.'){self.pos+=1;}
            return exact(self.body[start..self.pos].parse::<f64>().map_err(|_|"invalid numeric literal")?);
        }
        let name=self.identifier()?;
        if self.take(b'('){
            if !name.eq_ignore_ascii_case("SUM"){return Err("unsupported function");}
            let token=self.identifier()?;
            let result=if let Some(a)=a1(token){
                let b=if self.take(b':'){a1(self.identifier()?).ok_or("invalid range")?}else{a};
                self.engine.explicit_sum(a,b)?
            }else{
                let col=self.named(token)?;
                self.engine.preceding_sum(col,self.address.0)?
            };
            if !self.take(b')'){return Err("unsupported SUM arguments");}
            return Ok(result);
        }
        let addr=if let Some(a)=a1(name){a}else{(self.address.0,self.named(name)?)};
        self.engine.value(addr)
    }
    fn identifier(&mut self)->Result<&'a str,&'static str>{
        self.space();
        let start=self.pos;
        if !self.body.as_bytes().get(start).is_some_and(|c|c.is_ascii_alphabetic()||*c==b'_'){return Err("expected reference");}
        while self.body.as_bytes().get(self.pos).is_some_and(|c|c.is_ascii_alphanumeric()||*c==b'_'){self.pos+=1;}
        Ok(&self.body[start..self.pos])
    }
    fn named(&self,name:&str)->Result<usize,&'static str>{
        if name.eq_ignore_ascii_case("TRUE")||name.eq_ignore_ascii_case("FALSE"){return Err("unsupported boolean coercion");}
        self.headers.iter().rposition(|h|h.eq_ignore_ascii_case(name)).ok_or("unknown named reference")
    }
}
fn a1(token:&str)->Option<Address>{
    let letters=token.bytes().take_while(|c|c.is_ascii_alphabetic()).count();
    if !(1..=3).contains(&letters)||letters==token.len(){return None;}
    let col=token[..letters].bytes().fold(0usize,|acc,c|acc*26+usize::from(c.to_ascii_uppercase()-b'A'+1));
    let row=token[letters..].parse::<usize>().ok()?.checked_sub(1)?;
    Some((row,col-1))
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn bounds_and_precedence(){
        let mut e=Engine::new(|(row,_)|match row{0=>Input::Formula("=2+3*4",&[]),1=>Input::Formula("=A1/2",&[]),2=>Input::Formula("=A3",&[]),_=>Input::Formula("=1/3",&[])},4,0);
        assert_eq!(e.value((0,0)),Ok(14.0));
        assert_eq!(e.value((1,0)),Ok(7.0));
        assert!(e.value((2,0)).is_err());
        assert!(e.value((3,0)).is_err());
    }
}

pub type NumericResults=BTreeMap<(usize,usize,usize),f64>;

pub fn results_json(values:&NumericResults)->Result<String,&'static str>{
    let mut out=String::from("[");
    use std::fmt::Write as _;
    for (i,(&(sheet,row,col),&value)) in values.iter().enumerate(){
        if i>0{out.push(',');}
        write!(out,r#"{{"sheet":{sheet},"row":{row},"col":{col},"value":{value}}}"#).map_err(|_|"formula serialization")?;
    }
    out.push(']');
    Ok(out)
}
