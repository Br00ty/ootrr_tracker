//! An Archipelago patch (patch.json text) → the seed file OOTRR builds from it, with the dungeon doors and shop deals
//! (ap::patch::check). Usage: ap_seed <patch.json> <out.ootrr>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let t: String = std::fs::read_to_string(&a[1]).unwrap();
    let p = ootrr_core::ap::patch::Patch::parse(&t).unwrap();
    let d = ootrr_core::slice::data::Data::load().unwrap();
    let c = ootrr_core::ap::patch::check(&d, &p).unwrap();
    eprintln!("won: {} notes: {:?}", c.won, c.notes);
    c.seed.write(&std::path::PathBuf::from(&a[2])).unwrap();
}
