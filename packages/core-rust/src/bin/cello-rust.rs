//! Experimental native CLI. Filesystem authority is restricted to explicit CLI
//! arguments: a CEL declaration never implicitly reads another file.
use cello_core_experiment::{document::{parse_document,format_native},semantic::parse,Layout};
use std::{env,fs,io::{self,Write},path::Path,process::ExitCode};

const HELP:&str="Usage: cello-rust version | parse <file.cel> | document <file.cel> | render-body <file.cel> | validate-structure <file.cel> | format <file.cel> --check | format <file.cel> -o <new-file.cel> [--compact]\nExperimental native subset; formulas are not evaluated. Output files must not exist.\n";

fn run(args:&[String],out:&mut impl Write)->Result<u8,Box<dyn std::error::Error>>{
    match args {
        []=>{out.write_all(HELP.as_bytes())?;return Ok(1);}
        [help] if matches!(help.as_str(),"help"|"--help"|"-h")=>{out.write_all(HELP.as_bytes())?;return Ok(0);}
        [version] if matches!(version.as_str(),"version"|"--version"|"-v")=>{
            let pkg:serde_json::Value=serde_json::from_str(include_str!("../../../../package.json"))?;
            writeln!(out,"{}",pkg["version"].as_str().ok_or("missing project version")?)?;
            return Ok(0);
        }
        _=>{}
    }
    let command=args.first().ok_or("missing command")?.as_str();
    // Formula-aware operations use the existing Node CLI explicitly. No
    // implicit shell, lookup of a source-provided command or second evaluator.
    if matches!(command,"evaluate"|"validate"|"render"|"serve"){
        let cli=env::var_os("CELLO_HOST_CLI").filter(|p|!p.is_empty()).ok_or("set CELLO_HOST_CLI to the existing Cello Node CLI path")?;
        let status=std::process::Command::new("node").arg(cli).args(args).status()?;
        return Ok(status.code().and_then(|code|u8::try_from(code).ok()).unwrap_or(1));
    }
    if !matches!(command,"parse"|"document"|"format"|"render-body"|"validate-structure"){return Err("unsupported native command".into());}
    let path=args.get(1).ok_or("missing input file")?;
    if path.starts_with('-'){return Err("missing input file".into());}
    let rest=&args[2..];
    let mut compact=false;
    let mut check=false;
    let mut destination:Option<&str>=None;
    if command=="format"{
        let mut i=0;
        while i<rest.len(){
            match rest[i].as_str(){
                "--compact" if !compact=>compact=true,
                "--check" if !check=>check=true,
                "-o"|"--out" if destination.is_none()=>{
                    i+=1;
                    let dest=rest.get(i).ok_or("missing output file")?;
                    if dest.starts_with('-'){return Err("invalid output file".into());}
                    destination=Some(dest);
                }
                _=>return Err("unsupported or duplicate format option".into()),
            }
            i+=1;
        }
        if check==destination.is_some(){return Err("use exactly one of --check or -o; in-place writes are disabled in this experiment".into());}
    }else if !rest.is_empty(){return Err("unexpected option".into());}
    let source=fs::read_to_string(path)?;
    match command{
        "parse"=>{
            let workbook=parse(&source)?;
            // Emit the same JSON data contract as the TypeScript CLI.
            let value:serde_json::Value=serde_json::from_str(&workbook.json())?;
            serde_json::to_writer_pretty(&mut *out,&value)?;
            writeln!(out)?;
        }
        "document"=>{
            let document=parse_document(&source)?;
            let value:serde_json::Value=serde_json::from_str(&document.json())?;
            serde_json::to_writer_pretty(&mut *out,&value)?;
            writeln!(out)?;
        }
        "render-body"=>{
            writeln!(out,"{}",parse(&source)?.render_static_body(None)?)?;
        }
        "validate-structure"=>{
            let value:serde_json::Value=serde_json::from_str(&parse(&source)?.json())?;
            let diagnostics=value.get("diagnostics").ok_or("missing diagnostics")?;
            let valid=!diagnostics.as_array().ok_or("invalid diagnostics")?.iter().any(|d|d["severity"]=="error");
            serde_json::to_writer_pretty(&mut *out,&serde_json::json!({"valid":valid,"diagnostics":diagnostics}))?;
            writeln!(out)?;
            return Ok(u8::from(!valid));
        }
        "format"=>{
            let formatted=format_native(&source,if compact{Layout::Compact}else{Layout::Pretty},None)?;
            // Formatting is never allowed to change the semantic AST.
            if parse(&source)?!=parse(&formatted)?{return Err("format semantic postcondition failed".into());}
            if check{
                let changed=formatted!=source;
                writeln!(out,"{}: {}",if changed{"Needs formatting"}else{"Already formatted"},fs::canonicalize(path)?.display())?;
                return Ok(u8::from(changed));
            }
            let dest=Path::new(destination.ok_or("missing destination")?);
            // create_new rejects existing files and symlinks, including the input.
            let mut file=fs::OpenOptions::new().write(true).create_new(true).open(dest)?;
            if let Err(error)=file.write_all(formatted.as_bytes()).and_then(|_|file.sync_all()){
                drop(file);
                let _=fs::remove_file(dest);
                return Err(error.into());
            }
            writeln!(out,"Wrote {}",fs::canonicalize(dest)?.display())?;
        }
        _=>unreachable!(),
    }
    Ok(0)
}

fn main()->ExitCode{
    let args:Vec<_>=env::args().skip(1).collect();
    let stdout=io::stdout();
    let mut out=io::BufWriter::with_capacity(64*1024,stdout.lock());
    match run(&args,&mut out).and_then(|code|{out.flush()?;Ok(code)}){Ok(code)=>ExitCode::from(code),Err(error)=>{eprintln!("{error}");ExitCode::FAILURE}}
}
