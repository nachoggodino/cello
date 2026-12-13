use cello_core_experiment::{document::parse_document_with_external, foreign::ExternalInput};
use std::io::{self, Read};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() != 3 { return Err("expected declared path, resolved path and explicit input file".into()); }
    let mut source = String::new();
    io::stdin().read_to_string(&mut source)?;
    // The host chooses the file, never the source document.
    let text = std::fs::read_to_string(&args[2])?;
    let input = ExternalInput { path: &args[0], resolved_path: &args[1], text: &text };
    let document = parse_document_with_external(&source, &[input])?;
    println!("{}", document.json());
    Ok(())
}
