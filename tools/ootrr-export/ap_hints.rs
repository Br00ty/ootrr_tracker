//! OOTRR's gossip stone hints for an Archipelago patch, as its mod build sets them up (ap/build.rs build: the
//! foreign items registered, the away names set, the seed file from check), spread over the labels.
//! Usage: ap_hints <patch.json> <labels.json>
use ootrr_core::ap::patch::Patch;
fn plain(name: &str) -> String {
    let t: String = name.chars().map(|c| if matches!(c, '{' | '}' | '\\' | '|') || c.is_control() { ' ' } else { c }).collect();
    let t: String = t.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.chars().count() <= 40 { t } else { t.chars().take(37).chain("...".chars()).collect() }
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let p: Patch = Patch::parse(&std::fs::read_to_string(&a[1]).unwrap()).unwrap();
    let foreign = p.foreign_list();
    let mut d = ootrr_core::slice::data::Data::load().unwrap();
    let before = d.items.len();
    ootrr_core::ap::item::register(&mut d, &foreign).unwrap();
    ootrr_core::slice::data::set_extra_items(d.items[before..].to_vec());
    let d = ootrr_core::slice::data::Data::load().unwrap();
    let c = ootrr_core::ap::patch::check(&d, &p).unwrap();
    ootrr_core::slice::data::set_away(ootrr_core::slice::data::Away {
        shown: p.foreign.values().map(|f| (f.label.clone(), format!("{}'s {}", plain(&f.player), plain(&f.item)))).collect(),
        items: p.remote.iter().map(|r| (r.item.clone(), format!("{}'s world", plain(&r.player)))).collect(),
        marks: Default::default(),
    });
    let said = ootrr_core::hints::pick(&d, &c.seed, ootrr_core::hints::STONES).expect("hints");
    let t = std::fs::read_to_string(&a[2]).unwrap();
    let labels: Vec<String> = ootrr_core::json::parse(&t).unwrap().as_arr().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    let spread = ootrr_core::hints::spread(&labels, &said);
    let areas = ootrr_core::hints::mix::areas(&d, &c.seed);
    let mut out = String::from("{\"stones\":[");
    for (i, s) in spread.iter().enumerate() { if i > 0 { out += ","; } out += &format!("{:?}", s.text()); }
    out += &format!("],\"hero\":{},\"fool\":{},\"won\":{}}}", areas.hero.len(), areas.fool.len(), c.won);
    println!("{out}");
}
