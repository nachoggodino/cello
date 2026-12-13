use cello_core_experiment::{format_plain, Layout};
use std::hint::black_box;
use std::io::{self, Read};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let command = args.next().ok_or("expected format or bench")?;
    let layout = match args.next().as_deref() {
        Some("compact") => Layout::Compact,
        Some("pretty") => Layout::Pretty,
        _ => return Err("expected compact or pretty".into()),
    };
    let mut source = String::new();
    io::stdin().read_to_string(&mut source)?;
    match command.as_str() {
        "format" => print!("{}", format_plain(&source, layout)?),
        "bench" => {
            let count: usize = args.next().ok_or("expected sample count")?.parse()?;
            if count == 0 {
                return Err("sample count must be positive".into());
            }
            for _ in 0..5 {
                black_box(format_plain(black_box(&source), layout)?);
            }
            let mut timings = Vec::with_capacity(count);
            for _ in 0..count {
                let start = Instant::now();
                let result = black_box(format_plain(black_box(&source), layout)?);
                timings.push(start.elapsed().as_secs_f64() * 1000.0);
                drop(result);
            }
            timings.sort_by(f64::total_cmp);
            let percentile = |p: f64| timings[((count as f64 * p).ceil() as usize).saturating_sub(1)];
            println!(
                "{{\"p50\":{},\"p95\":{},\"p99\":{}}}",
                percentile(0.50),
                percentile(0.95),
                percentile(0.99)
            );
        }
        _ => return Err("unknown command".into()),
    }
    Ok(())
}
