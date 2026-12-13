use cello_core_experiment::{document::ScalarEdit, retained::Session, Layout};
use std::io::{self, Read};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let count: usize = std::env::args().nth(1).ok_or("count")?.parse()?;
    let mut source = String::new();
    io::stdin().read_to_string(&mut source)?;
    let mut session = Session::open(source)?;
    let mut timings = Vec::new();
    for i in 0..35 {
        let replacement = if i % 2 == 0 { "101" } else { "102" };
        let edits: Vec<_> = (1..=count).map(|row| ScalarEdit { sheet: 0,row,col: 0,replacement }).collect();
        let start = Instant::now();
        session.edit_batch(session.revision(), &edits, Layout::Compact)?;
        if i >= 5 { timings.push(start.elapsed().as_secs_f64()*1000.0); }
    }
    timings.sort_by(f64::total_cmp);
    println!("{{\"p50\":{},\"p95\":{},\"p99\":{}}}",timings[14],timings[28],timings[29]);
    Ok(())
}
