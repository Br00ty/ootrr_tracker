//! For a seed and an inventory: which placed locations OOTRR's own rebuilt world for that seed reaches
//! (slice/starts.rs rebuild: the generator's world, with the seed's own enemy placements), as tracker_check does
//! for the plain logic.
use std::collections::BTreeMap;
use ootrr_core::slice::data::Data;
use ootrr_core::search::Search;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let text: String = std::fs::read_to_string(&a[1]).unwrap();
    let sf = ootrr_core::settings::seed::SeedFile::parse(&text).unwrap();
    let j = ootrr_core::json::parse(&text).unwrap();
    let placed: Vec<String> = j.get("placements").unwrap().as_obj().unwrap().iter().map(|(k, _)| k.clone()).collect();
    let d = Data::load().unwrap();
    let (w, p) = ootrr_core::slice::starts::rebuild(&d, &sf).unwrap();
    let mut s = Search::new(&w);
    for it in a.get(2).map(|x| x.split(',').filter(|x| !x.is_empty()).collect::<Vec<_>>()).unwrap_or_default() {
        let (n, c) = it.split_once('*').unwrap_or((it, "1"));
        s.add(w.item(n).unwrap_or_else(|| panic!("item {n}")), c.parse().unwrap());
    }
    // only the inventory: the seed's own placements are not collected (as tracker_check)
    let mut keep = ootrr_core::world::Placement::new(w.locs.len());
    for l in &w.real { let n = &w.locs[*l].name; if placed.contains(n) { continue; } if let Some(i) = p.get(*l) { keep.put(*l, i); } }
    s.settle(&keep, true);
    let mut out: BTreeMap<String, bool> = BTreeMap::new();
    for n in &placed { if let Some(l) = w.loc(n) { out.insert(n.clone(), s.loc_access(l)); } }
    for (n, v) in out { if v { println!("{n}"); } }
}
