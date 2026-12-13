use cello_core_experiment::semantic::parse;
use std::hint::black_box;
use std::io::{self, Read};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut source = String::new();
    io::stdin().read_to_string(&mut source)?;
    match std::env::args().nth(1).as_deref() {
        Some("parse") => match parse(&source) {
            Ok(book) => println!("{}", book.json()),
            Err(reason) => {
                eprintln!("{reason}");
                std::process::exit(2);
            }
        },
        Some("bench") => {
            for _ in 0..5 { black_box(parse(black_box(&source))?); }
            let mut timings = Vec::new();
            for _ in 0..30 {
                let start = Instant::now();
                let book = black_box(parse(black_box(&source))?);
                timings.push(start.elapsed().as_secs_f64() * 1000.0);
                black_box(book.cell_count());
                drop(book);
            }
            timings.sort_by(f64::total_cmp);
            println!("{{\"p50\":{},\"p95\":{},\"p99\":{}}}", timings[14], timings[28], timings[29]);
        }
        _ => return Err("expected parse or bench".into()),
    }
    Ok(())
}
