// Prints the decoded settings of a seed (name=value), for tools checking the tracker's decoder.
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let seed: String = std::fs::read_to_string(&a[1]).unwrap();
    let j = ootrr_core::json::parse(&seed).unwrap();
    let text: &str = j.get("settings").unwrap().as_str().unwrap();
    let l = ootrr_core::settings::Settings::decode(text).unwrap();
    for w in &l.warnings { eprintln!("warning: {w}"); }
    for k in a[2..].iter() { println!("{k}={:?}", l.settings.get(k)); }
}
