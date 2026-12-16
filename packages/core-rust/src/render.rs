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

const COLORS: &[&str] = &["aliceblue", "antiquewhite", "aqua", "aquamarine", "azure", "beige", "bisque", "black", "blanchedalmond", "blue", "blueviolet", "brown", "burlywood", "cadetblue", "chartreuse", "chocolate", "coral", "cornflowerblue", "cornsilk", "crimson", "cyan", "darkblue", "darkcyan", "darkgoldenrod", "darkgray", "darkgreen", "darkgrey", "darkkhaki", "darkmagenta", "darkolivegreen", "darkorange", "darkorchid", "darkred", "darksalmon", "darkseagreen", "darkslateblue", "darkslategray", "darkslategrey", "darkturquoise", "darkviolet", "deeppink", "deepskyblue", "dimgray", "dimgrey", "dodgerblue", "firebrick", "floralwhite", "forestgreen", "fuchsia", "gainsboro", "ghostwhite", "gold", "goldenrod", "gray", "green", "greenyellow", "grey", "honeydew", "hotpink", "indianred", "indigo", "ivory", "khaki", "lavender", "lavenderblush", "lawngreen", "lemonchiffon", "lightblue", "lightcoral", "lightcyan", "lightgoldenrodyellow", "lightgray", "lightgreen", "lightgrey", "lightpink", "lightsalmon", "lightseagreen", "lightskyblue", "lightslategray", "lightslategrey", "lightsteelblue", "lightyellow", "lime", "limegreen", "linen", "magenta", "maroon", "mediumaquamarine", "mediumblue", "mediumorchid", "mediumpurple", "mediumseagreen", "mediumslateblue", "mediumspringgreen", "mediumturquoise", "mediumvioletred", "midnightblue", "mintcream", "mistyrose", "moccasin", "navajowhite", "navy", "oldlace", "olive", "olivedrab", "orange", "orangered", "orchid", "palegoldenrod", "palegreen", "paleturquoise", "palevioletred", "papayawhip", "peachpuff", "peru", "pink", "plum", "powderblue", "purple", "rebeccapurple", "red", "rosybrown", "royalblue", "saddlebrown", "salmon", "sandybrown", "seagreen", "seashell", "sienna", "silver", "skyblue", "slateblue", "slategray", "slategrey", "snow", "springgreen", "steelblue", "tan", "teal", "thistle", "tomato", "turquoise", "violet", "wheat", "white", "whitesmoke", "yellow", "yellowgreen"];

pub(crate) fn named_color(value:&str)->bool{COLORS.contains(&value)}
fn color(value:&str)->Option<String>{
    let value=value.trim_matches(crate::semantic::ws);
    if let Some(hex)=value.strip_prefix('#'){
        if matches!(hex.len(),3|4|6|8)&&hex.bytes().all(|b|b.is_ascii_hexdigit()){return Some(value.to_owned());}
    }
    let lower=value.to_lowercase();
    named_color(&lower).then_some(lower)
}
pub(crate) fn style_rules(modifier:&crate::semantic::Modifier,styles:&mut Vec<String>,tones:&mut Vec<String>){
    let key=modifier.key.as_str();
    let value=modifier.value.as_deref().unwrap_or("");
    let mut add_color=|property:&str,value:&str|{
        if let Some(value)=color(value){styles.push(format!("{property}:{value}"));}
    };
    match key{
        "bg"=>add_color("background",value),
        "bgfg"=>{let (bg,fg)=value.split_once(':').unwrap_or((value,""));add_color("background",bg);add_color("color",fg);}
        "color"=>add_color("color",value),
        k if k.starts_with('#')||named_color(k)=>add_color("color",k),
        "bold"=>styles.push("font-weight:700".into()),
        "italic"=>styles.push("font-style:italic".into()),
        "strike"=>styles.push("text-decoration:line-through".into()),
        "tone" if matches!(value,"ok"|"warn"|"error"|"info"|"muted"|"accent")=>tones.push(format!("cello-tone-{value}")),
        _=>{}
    }
}

fn decimal_value(s:&str)->Option<f64>{
    let mut dot=false;
    let mut digits=0;
    for b in s.bytes(){
        if b.is_ascii_digit(){digits+=1;}
        else if b==b'.'&&!dot&&digits>0{dot=true;}
        else{return None;}
    }
    if digits==0||s.ends_with('.') {return None;}
    crate::semantic::finite_number(s)
}
fn number(n:f64)->String{ryu_js::Buffer::new().format(n).to_owned()}
pub(crate) fn width_token(raw:&str)->Option<String>{
    let raw=raw.trim_matches(crate::semantic::ws).to_lowercase();
    let preset=match raw.as_str(){"fit"=>return None,"xshort"=>3,"short"=>6,"normal"=>12,"large"=>36,"xlarge"=>60,"xxlarge"=>120,_=>0};
    if preset>0{return Some(format!("{preset}ch"));}
    for unit in ["ch","px"]{
        if let Some(v)=raw.strip_suffix(unit).and_then(decimal_value){return Some(format!("{}{unit}",number(v)));}
    }
    Some(decimal_value(&raw).map_or_else(||"12ch".into(),|v|format!("{}ch",number(v))))
}
pub(crate) fn height_token(raw:&str)->Option<(String,Option<String>)>{
    let raw=raw.trim_matches(crate::semantic::ws).to_lowercase();
    if raw=="auto"{return None;}
    if let Some(v)=raw.strip_suffix("px").and_then(decimal_value){return Some((format!("{}px",number(v)),None));}
    let lines=decimal_value(&raw).unwrap_or(1.0);
    Some((format!("{}px",number(lines*20.0)),Some(number(lines))))
}

/// ECMAScript toFixed: round the exact IEEE-754 value, ties away from
/// zero, rather than a decimal approximation or Rust's ties-to-even format.
fn fixed(value:f64,places:usize)->Result<String,&'static str>{
    if places>100{return Err("numeric display precision");}
    if !value.is_finite()||value.abs()>=1e21{return Ok(number(value));}
    let bits=value.abs().to_bits();
    let exponent=((bits>>52)&0x7ff) as i32;
    let mantissa=(bits&((1u64<<52)-1))|if exponent==0{0}else{1u64<<52};
    let power=if exponent==0{-1074}else{exponent-1023-52};
    // A dyadic n/2^k is exactly n*5^k / 10^k. Base 1e9 limbs keep
    // even subnormal inputs bounded and avoid a big-integer dependency.
    let (mut digits,scale)=if mantissa==0{("0".to_owned(),0usize)}
    else if power>=0{(((mantissa as u128)<<power).to_string(),0)}
    else{
        let scale=(-power) as usize;
        let mut limbs=vec![mantissa%1_000_000_000,mantissa/1_000_000_000];
        if limbs[1]==0{limbs.pop();}
        for _ in 0..scale{
            let mut carry=0;
            for limb in &mut limbs{
                let next=*limb*5+carry;*limb=next%1_000_000_000;carry=next/1_000_000_000;
            }
            if carry>0{limbs.push(carry);}
        }
        let mut digits=limbs.pop().unwrap().to_string();
        for limb in limbs.iter().rev(){use std::fmt::Write;write!(digits,"{limb:09}").unwrap();}
        (digits,scale)
    };
    if scale>places{
        let remove=scale-places;
        if remove>digits.len(){digits="0".into();}
        else{
            let end=digits.len()-remove;
            let round=digits.as_bytes()[end]>=b'5';
            digits.truncate(end);
            if digits.is_empty(){digits.push('0');}
            if round{
                let mut bytes=digits.into_bytes();
                let mut carry=true;
                for d in bytes.iter_mut().rev(){
                    if *d==b'9'{*d=b'0';}else{*d+=1;carry=false;break;}
                }
                if carry{bytes.insert(0,b'1');}
                digits=String::from_utf8(bytes).unwrap();
            }
        }
    }else{digits.extend(std::iter::repeat_n('0',places-scale));}
    if places>0{
        if digits.len()<=places{digits=format!("{}{}","0".repeat(places+1-digits.len()),digits);}
        digits.insert(digits.len()-places,'.');
    }
    if value<0.0{digits.insert(0,'-');}
    Ok(digits)
}
pub(crate) fn display(value:Scalar<'_>,modifiers:&[&crate::semantic::Modifier])->Result<String,&'static str>{
    let Scalar::Number(n)=value else{return Ok(scalar_text(value));};
    if !n.is_finite(){return Ok(number(n));}
    let(mut currency,mut percent,mut decimals)=("",false,None);
    for m in modifiers{
        match m.key.as_str(){
            "€"|"$"|"£"=>currency=m.key.as_str(),
            "%"=>percent=true,
            key=>if let Some(d)=key.strip_suffix('d').filter(|s|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_digit())).and_then(|s|s.parse::<usize>().ok()).filter(|d|*d<=9_007_199_254_740_991u64 as usize){decimals=Some(d);}
        }
    }
    let scaled=if percent{n*100.0}else{n};
    let text=if let Some(places)=decimals{fixed(scaled,places)?}else{number(scaled)};
    Ok(format!("{currency}{text}{}",if percent{"%"}else{""}))
}

#[cfg(test)]
mod presentation_tests{
    use super::*;
    #[test]
    fn exact_decimal_rounding_and_css(){
        for (n,p,want) in [(2.5,0,"3"),(-2.5,0,"-3"),(1.005,2,"1.00"),(2.675,2,"2.67"),(-0.001,2,"-0.00"),(-0.0,2,"0.00"),(1e-300,3,"0.000"),(9.999,2,"10.00")]{
            assert_eq!(fixed(n,p).unwrap(),want);
        }
        assert_eq!(color("#aAbBcc"),Some("#aAbBcc".into()));
        assert_eq!(color(" RED "),Some("red".into()));
        assert_eq!(color("red; background:url(x)"),None);
        assert_eq!(width_token("large"),Some("36ch".into()));
        assert_eq!(height_token("2.5"),Some(("50px".into(),Some("2.5".into()))));
    }
}

pub(crate) fn view_bar(views:&[(&str,bool,String)],disabled:bool)->String{
    use std::fmt::Write;
    let default=views.iter().position(|v|v.1);
    let active=default.is_some()&&!disabled;
    let disabled_attr=if disabled{" disabled"}else{""};
    let mut html=format!(r#"<div class="cello-viewbar"><button type="button" class="cello-view-button{}" aria-label="Filter &amp; sort" title="Filter &amp; sort" aria-pressed="{active}"{disabled_attr}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3h12l-4.7 5.3v3.8l-2.6 1.3V8.3L2 3z"/></svg></button>"#,if active{" active"}else{""});
    {
        write!(html,r#"<select class="cello-view-select" aria-label="Saved view" title="Saved view"{disabled_attr}><option value="">All rows</option>"#).unwrap();
        for (i,(name,_,rules)) in views.iter().enumerate(){
            let name=escape(name);
            write!(html,r#"<option value="{name}" data-rules="{}"{}>{name}</option>"#,escape(rules),if default==Some(i){" selected"}else{""}).unwrap();
        }
        html.push_str("</select>");
    }
    if disabled{html.push_str(r#"<span class="cello-view-warning">Filters unavailable: vertical merges</span>"#);}
    html.push_str(r#"<span class="cello-view-count"></span></div>"#);
    if !disabled{html.push_str(r#"<div class="cello-filter-popover" role="dialog" aria-label="Filter and sort column" hidden><label><span class="cello-filter-label">Filter</span><input type="text" placeholder="Contains, *wildcard*, >100"></label><span class="cello-filter-error" role="status" hidden>Enter a number after a comparison operator.</span><span class="cello-filter-actions" role="group" aria-label="Sort direction"><button type="button" data-sort="">No sort</button><button type="button" data-sort="asc">A–Z</button><button type="button" data-sort="desc">Z–A</button></span></div>"#);}
    html
}
pub(crate) fn column_filter(col:usize,label:&str)->String{
    format!(r#"<span class="cello-column-index-inner"><span>{label}</span><button type="button" class="cello-column-filter" data-col="{col}" data-label="{label}" aria-label="Set filter and sort for column {label}" title="Filter and sort column {label}" aria-expanded="false" aria-haspopup="dialog"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3h12l-4.7 5.3v3.8l-2.6 1.3V8.3L2 3z"/></svg></button></span>"#)
}
