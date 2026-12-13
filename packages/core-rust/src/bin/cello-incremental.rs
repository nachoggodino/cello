use cello_core_experiment::{incremental::IncrementalDocument,document::parse_document};
use std::{io::{self,Read},time::Instant,hint::black_box};

fn main()->Result<(),Box<dyn std::error::Error>>{
    let mut input=String::new();
    io::stdin().read_to_string(&mut input)?;
    let sources:Vec<String>=serde_json::from_str(&input)?;
    if sources.len()<2{return Err("need source and replacement".into());}
    let mut doc=IncrementalDocument::open(&sources[0])?;
    for source in &sources[1..]{
        doc.replace(doc.revision(),source)?;
        let actual:serde_json::Value=serde_json::from_str(&doc.json()?)?;
        let expected:serde_json::Value=serde_json::from_str(&parse_document(source)?.json())?;
        if actual!=expected{return Err("incremental document mismatch".into());}
    }
    let mut full=Vec::new();let mut incremental=Vec::new();
    let mut parsed=0;
    let mut blocks=0;
    for i in 0..35{
        let source=&sources[i%2];
        let t=Instant::now();
        black_box(parse_document(source)?);
        if i>=5{full.push(t.elapsed().as_secs_f64()*1000.0);}
        let t=Instant::now();
        doc.replace(doc.revision(),source)?;
        if i>=5{incremental.push(t.elapsed().as_secs_f64()*1000.0);parsed+=doc.parsed_sheets();blocks+=doc.parsed_blocks();}
    }
    full.sort_by(f64::total_cmp);incremental.sort_by(f64::total_cmp);
    println!("{}",serde_json::json!({"fullMs":full[14],"incrementalMs":incremental[14],"averageParsedSheets":parsed as f64/30.0,"sheets":doc.sheet_count(),"blocks":doc.block_count(),"averageParsedBlocks":blocks as f64/30.0}));
    Ok(())
}
