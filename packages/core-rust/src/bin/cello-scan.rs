use cello_core_experiment::scanner::scan;
use std::io::{self, Read, Write};

fn main() -> io::Result<()> {
    let mut source = String::new();
    io::stdin().read_to_string(&mut source)?;
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());
    for line in scan(&source) {
        write!(out, "{} {}", line.start, line.end)?;
        for pipe in line.pipes {
            write!(out, " {}", pipe)?;
        }
        writeln!(out)?;
    }
    Ok(())
}
