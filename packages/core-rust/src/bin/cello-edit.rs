use cello_core_experiment::{document::{format_native, update_scalar}, Layout};
use std::hint::black_box;
use std::io::{self, Read};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let layout = match args.get(1).map(String::as_str) {
        Some("compact") => Layout::Compact,
        Some("pretty") => Layout::Pretty,
        _ => return Err("layout".into()),
    };
    let mut source = String::new();
    io::stdin().read_to_string(&mut source)?;
    let command = args.first().ok_or("command")?;
    let op = |source: &str, replacement: &str| -> Result<String, &'static str> {
        if command.contains("format") { format_native(source, layout, None) }
        else { update_scalar(source, 0, 1, 0, replacement, layout) }
    };
    if command.starts_with("bench-") {
        let mut current = source;
        for i in 0..5 { let next = op(&current, if i % 2 == 0 { "101" } else { "102" })?; if command.contains("edit") { current = next; } }
        let mut timings = Vec::new();
        for i in 0..30 {
            let start = Instant::now();
            let next = black_box(op(black_box(&current), if i % 2 == 0 { "102" } else { "101" })?);
            timings.push(start.elapsed().as_secs_f64() * 1000.0);
            if command.contains("edit") { current = next; }
        }
        timings.sort_by(f64::total_cmp);
        println!("{{\"p50\":{},\"p95\":{},\"p99\":{}}}", timings[14], timings[28], timings[29]);
    } else {
        print!("{}", op(&source, args.get(2).map(String::as_str).unwrap_or("101"))?);
    }
    Ok(())
}
