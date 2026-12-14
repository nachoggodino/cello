//! Native CLI for the canonical Rust core. Filesystem authority is restricted
//! to explicit CLI arguments; only typed calculation inputs cross the host boundary.
use cello_core_experiment::{document::{parse_document,format_verified},semantic::parse,Layout};
use std::{env,fs,io::{self,BufRead,BufReader,Read,Write},path::Path,process::{ExitCode,Command,Stdio}};

const HELP:&str="Usage: cello-rust version | parse <file.cel> | document <file.cel> | evaluate <file.cel> | validate <file.cel> | render <file.cel> | render-body <file.cel> | validate-structure <file.cel> | format <file.cel> --check | format <file.cel> -o <new-file.cel> [--compact]\nFormula evaluation requires the HyperFormula host. Native format output files must not exist.\n";

fn host_cli()->Result<std::ffi::OsString,&'static str>{
    env::var_os("CELLO_HOST_CLI").filter(|p|!p.is_empty()).ok_or("set CELLO_HOST_CLI to the Cello Node host path")
}

/// Return only computed cells and evaluation diagnostics. Rust owns the
/// output AST and validity decision, including parser diagnostics.
fn host_calculation(workbook:&cello_core_experiment::semantic::Workbook<'_>,value:&mut serde_json::Value)->Result<(),Box<dyn std::error::Error>>{
    let mut child=Command::new("node").arg(host_cli()?).arg("--internal-rust-calculation").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
    let result=(||->Result<(),Box<dyn std::error::Error>>{
        child.stdin.take().ok_or("host stdin unavailable")?.write_all(workbook.calculation_json().as_bytes())?;
        let mut bytes=Vec::new();
        child.stdout.take().ok_or("host stdout unavailable")?.take(64*1024*1024+1).read_to_end(&mut bytes)?;
        if bytes.len()>64*1024*1024{return Err("host calculation response too large".into());}
        let response:serde_json::Value=serde_json::from_slice(&bytes)?;
        let computed=cello_core_experiment::computed::decode(&serde_json::to_vec(response.get("computed").ok_or("missing computed values")?)?)?;
        for ((sheet,row,col),result) in computed{
            let cell=value.get_mut("sheets").and_then(|v|v.get_mut(sheet)).and_then(|v|v.get_mut("rows")).and_then(|v|v.get_mut(row)).and_then(|v|v.get_mut("cells")).and_then(|v|v.get_mut(col)).ok_or("invalid computed address")?;
            if cell["kind"]!="formula"{return Err("computed value for non-formula cell".into());}
            cell["computed"]=result;
        }
        let diagnostics=response.get("diagnostics").and_then(|v|v.as_array()).ok_or("invalid host diagnostics")?;
        value.get_mut("diagnostics").and_then(|v|v.as_array_mut()).ok_or("missing parser diagnostics")?.extend(diagnostics.iter().cloned());
        Ok(())
    })();
    let status=child.wait()?;
    result?;
    if !status.success(){return Err("calculation host failed".into());}
    Ok(())
}

/// Keep one host process for evaluation and shell assembly. Only formula
/// results return to Rust; source paths are never sent to the host.
fn host_render(options:&[String],workbook:&cello_core_experiment::semantic::Workbook<'_>,out:&mut impl Write)->Result<u8,Box<dyn std::error::Error>>{
    let mut child=Command::new("node").arg(host_cli()?).arg("--internal-rust-render").args(options).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
    let result=(||->Result<(),Box<dyn std::error::Error>>{
        let mut input=child.stdin.take().ok_or("host stdin unavailable")?;
        let mut output=BufReader::new(child.stdout.take().ok_or("host stdout unavailable")?);
        writeln!(input,"{}",workbook.calculation_json())?;
        input.flush()?;
        let mut message=Vec::new();
        (&mut output).take(64*1024*1024+1).read_until(b'\n',&mut message)?;
        if message.last()!=Some(&b'\n')||message.len()>64*1024*1024{return Err("invalid host computed response".into());}
        let computed=if message==b"null\n"{None}else{Some(cello_core_experiment::computed::decode(&message)?)};
        let body=workbook.render_body(computed.as_ref(),true,false)?;
        serde_json::to_writer(&mut input,&body)?;
        writeln!(input)?;
        drop(input);
        io::copy(&mut output,out)?;
        Ok(())
    })();
    let status=child.wait()?;
    if status.success(){result?;}else if let Err(error)=result{return Err(error);}
    Ok(status.code().and_then(|code|u8::try_from(code).ok()).unwrap_or(1))
}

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
    // The live file watcher remains a host integration pending native reload.
    if command=="serve"{
        let status=Command::new("node").arg(host_cli()?).args(args).status()?;
        return Ok(status.code().and_then(|code|u8::try_from(code).ok()).unwrap_or(1));
    }
    if !matches!(command,"parse"|"document"|"format"|"render-body"|"validate-structure"|"evaluate"|"validate"|"render"){return Err("unsupported native command".into());}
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
    }else if command!="render"&&!rest.is_empty(){return Err("unexpected option".into());}
    let source=fs::read_to_string(path)?;
    match command{
        "evaluate"|"validate"|"render"=>{
            let workbook=parse(&source)?;
            if command=="render"{return host_render(rest,&workbook,out);}
            let mut value:serde_json::Value=serde_json::from_str(&workbook.json())?;
            if workbook.requires_evaluation_host(){
                host_calculation(&workbook,&mut value)?;
            }
            // No formulas or ambiguous identity: avoid starting Node entirely.
            if command=="validate"{
                let diagnostics=value.get("diagnostics").ok_or("missing diagnostics")?;
                let valid=!diagnostics.as_array().ok_or("invalid diagnostics")?.iter().any(|d|d["severity"]=="error");
                serde_json::to_writer_pretty(&mut *out,&serde_json::json!({"valid":valid,"diagnostics":diagnostics}))?;
                writeln!(out)?;
                return Ok(u8::from(!valid));
            }
            serde_json::to_writer_pretty(&mut *out,&value)?;
            writeln!(out)?;
        }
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
            let formatted=format_verified(&source,if compact{Layout::Compact}else{Layout::Pretty})?;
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
