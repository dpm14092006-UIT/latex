use std::io;

fn main() -> io::Result<()> {
    vietlatex_store::serve(io::stdin().lock(), io::stdout().lock())
}
