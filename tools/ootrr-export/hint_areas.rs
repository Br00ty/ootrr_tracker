// Every location's hint area (OOTRR hints/area.rs area_of), for the tracker's stone hints.
// Location names on stdin, one per line; JSON {name: area} on stdout (locations with no area left out).
use std::io::Read;
fn main() {
    let d = ootrr_core::slice::data::Data::load().expect("data");
    let mut s = String::new();
    std::io::stdin().read_to_string(&mut s).unwrap();
    let mut out = String::from("{");
    let mut first = true;
    for n in s.lines().map(str::trim).filter(|l| !l.is_empty()) {
        if let Some(a) = ootrr_core::hints::area::area_of(&d, n) {
            if !first { out.push(','); }
            first = false;
            out.push_str(&format!("{:?}:{:?}", n, a));
        }
    }
    out.push('}');
    println!("{out}");
}
