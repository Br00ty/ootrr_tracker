//! The save rows and flags OOTRR's own Archipelago client watches for the spots the tracker reads differently since
//! 1.0.0-nightly.71: each shuffled breakable's gold twin pickup (pot_slice/twin.rs pick_hash: the pickup's row is set
//! when the item is taken; the breakable's own row only when the game's actor breaks afterwards) and each enemy item
//! spot's flag (enemy_insanity/check.rs). As ap/export.rs Detect::of.
//! Prints JSON: {"pickups": {location: [row hash, ...]}, "enemies": {location: [flag, ...]}}
fn q(s: &str) -> String { format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"")) }
fn main() {
    let d = ootrr_core::slice::data::Data::load().unwrap();
    let mut out = String::from("{\"pickups\":{");
    let mut first = true;
    for l in &d.pots.locs {
        let hs: Vec<String> = l.refs.iter().map(|r| q(&ootrr_core::pot_slice::twin::pick_hash(r.hash).to_string())).collect();
        if hs.is_empty() { continue; }
        if !first { out.push(','); } first = false;
        out.push_str(&format!("{}:[{}]", q(&l.name), hs.join(",")));
    }
    out.push_str("},\"enemies\":{");
    let ed = ootrr_core::enemy_rando::data::data().unwrap();
    let names: std::collections::BTreeSet<&str> = ed.placements.iter().filter_map(|p| p.drop.as_deref()).collect();
    let mut first = true;
    for n in names {
        let f = ootrr_core::enemy_insanity::check::flags_in(ed, n);
        if f.is_empty() { continue; }
        if !first { out.push(','); } first = false;
        out.push_str(&format!("{}:[{}]", q(n), f.iter().map(|x| q(x)).collect::<Vec<_>>().join(",")));
    }
    out.push_str("}}");
    println!("{out}");
}
