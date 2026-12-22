//! The rooms whose checks a gossip hint names by the way in (1.0.0-nightly.76, hints/area.rs area_in): a check in a boss
//! room is told in the dungeon whose boss door leads there, one in a grotto in the area of the hole that leads there.
//! As area.rs rooms(): every location of the logic with all spots, Grotto Shuffle and the scrubs (and the enemy item
//! spots), the boss rooms' only when the plain logic has them; the others apart as "rooms82" (.82: told by the door too).
//! Prints JSON: {"rooms": {location: room}, "boss": [[room, area]] (BOSSES order), "grotto": [[name, area]] (GROTTOS order)}
fn q(s: &str) -> String { format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"")) }
fn main() {
    use ootrr_core::boss_shuffle::BOSSES;
    use ootrr_core::grotto_shuffle::GROTTOS;
    let d = ootrr_core::slice::data::Data::load().unwrap();
    let mut over: Vec<(&str, &str)> = ootrr_core::spots::FULL.to_vec();
    over.extend([(ootrr_core::grotto_shuffle::LOGIC_KEY, "true"), (ootrr_core::scrubs_b::logic::KEY, ootrr_core::scrubs_b::logic::ON)]);
    let w = ootrr_core::slice::logic::world_with(&d, &over).unwrap();
    let few = ootrr_core::slice::logic::world(&d).unwrap();
    let e = ootrr_core::enemy_rando::data::data().unwrap();
    let foes: Vec<(String, String)> = e.placements.iter().filter_map(|p| Some((p.drop.clone()?, p.region.clone()?))).collect();
    let all: Vec<(String, String)> = w.locs.iter().map(|l| (l.name.clone(), w.regions[l.region].name.clone())).chain(foes).collect();
    let mut rooms = std::collections::BTreeMap::new();
    // the boss rooms' checks only the settings add (grass, pots): before 1.0.0-nightly.82 area.rs rooms() left them
    // out (told by their own area); since .82 they're told by the door's dungeon too. Listed apart, for .82+ seeds
    let mut rooms82 = std::collections::BTreeMap::new();
    for (n, r) in all {
        if !(few.loc(&n).is_some() || BOSSES.iter().all(|b| b.room != r)) { rooms82.entry(n).or_insert(r); continue; }
        if BOSSES.iter().any(|b| b.room == r) || ootrr_core::grotto_shuffle::index(&r).is_some() { rooms.entry(n).or_insert(r); }
    }
    // hints/mix.rs sort_areas: a location area_in can't place is put by the seed's own world (area::atlas, the
    // region's nearest named region). Only the enemy item spots need it (1.0.0-nightly.71: "Hyrule Field Enemy 40"):
    // their regions in the world with every spot
    let rs = ootrr_core::hints::area::regions(&w);
    let mut atlas = std::collections::BTreeMap::new();
    for p in &e.placements {
        let (Some(n), Some(r)) = (p.drop.as_ref(), p.region.as_ref()) else { continue };
        if let Some(a) = w.regions.iter().position(|x| &x.name == r).and_then(|i| rs[i]) { atlas.entry(n.clone()).or_insert(a); }
    }
    let area = |t: &str| ootrr_core::hints::area::of_text(t).map(q).unwrap_or("null".into());
    let rs_: Vec<String> = rooms.iter().map(|(n, r)| format!("{}:{}", q(n), q(r))).collect();
    let bs: Vec<String> = BOSSES.iter().map(|b| format!("[{},{}]", q(b.room), area(b.dungeon))).collect();
    let gs: Vec<String> = GROTTOS.iter().map(|g| format!("[{},{}]", q(g.name), area(g.name))).collect();
    let at: Vec<String> = atlas.iter().map(|(n, a)| format!("{}:{}", q(n), q(a))).collect();
    let r82: Vec<String> = rooms82.iter().map(|(n, r)| format!("{}:{}", q(n), q(r))).collect();
    println!("{{\"rooms\":{{{}}},\"rooms82\":{{{}}},\"boss\":[{}],\"grotto\":[{}],\"atlas\":{{{}}}}}", rs_.join(","), r82.join(","), bs.join(","), gs.join(","), at.join(","));
}
