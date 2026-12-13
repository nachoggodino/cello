//! Safe static HTML body emission. No scripting, network or filesystem authority.
use crate::projection::Scalar;
use std::borrow::Cow;
pub(crate) fn escape(value:&str)->String{
    let mut out=String::with_capacity(value.len());
    for c in value.chars(){
        match c{'&'=>out.push_str("&amp;"),'<'=>out.push_str("&lt;"),'>'=>out.push_str("&gt;"),'"'=>out.push_str("&quot;"),'\''=>out.push_str("&#39;"),_=>out.push(c)}
    }
    out
}
pub(crate) fn scalar_text(value:Scalar<'_>)->String{
    match value{
        Scalar::Blank=>String::new(),
        Scalar::Number(n)=>ryu_js::Buffer::new().format(n).to_owned(),
        Scalar::Boolean(b)=>b.to_string(),
        Scalar::Text(s)=>s.into_owned(),
    }
}
/// Match the existing ordered inline markup rules over already escaped text.
fn replace_wrapped(source:&str,marker:&str,open:&str,close:&str)->String{
    let mut out=String::with_capacity(source.len());
    let mut rest=source;
    while let Some(start)=rest.find(marker){
        out.push_str(&rest[..start]);
        let after=&rest[start+marker.len()..];
        if let Some(end)=after.find(marker){
            let middle=&after[..end];
            if !middle.is_empty()&&!middle.contains(marker.chars().next().unwrap()){
                out.push_str(open);out.push_str(middle);out.push_str(close);
                rest=&after[end+marker.len()..];
                continue;
            }
        }
        // Advance one marker character, preserving overlapping candidates.
        out.push_str(&rest[start..start+1]);rest=&rest[start+1..];
    }
    out.push_str(rest);out
}
/// Plain text and HTML share the same ordered inline marker scanner.
pub(crate) fn plain_text(raw:&str)->Cow<'_,str>{
    for prefix in ["## ","# ","### "]{
        if let Some(rest)=raw.strip_prefix(prefix){return Cow::Borrowed(rest);}
    }
    let mut text=Cow::Borrowed(raw);
    for marker in ["*","_","~~"]{
        if text.contains(marker){text=Cow::Owned(replace_wrapped(&text,marker,"",""));}
    }
    text
}
pub(crate) fn inline(raw:&str)->String{
    for (prefix,class) in [("## ","cello-h1"),("# ","cello-h2"),("### ","cello-h3")]{
        if let Some(rest)=raw.strip_prefix(prefix){return format!("<span class=\"{class}\">{}</span>",escape(rest));}
    }
    let html=replace_wrapped(&escape(raw),"*","<span class=\"cello-bold\">","</span>");
    let html=replace_wrapped(&html,"_","<span class=\"cello-italic\">","</span>");
    replace_wrapped(&html,"~~","<del>","</del>")
}
