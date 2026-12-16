//! OOTRR's gossip stone hints for a seed file (hints::pick, 40 stones), one line each, in pick order; then the
//! Way of the Hero and foolish areas. Usage: hint_mix <seed.ootrr>
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let raw = ootrr_core::settings::seed::SeedFile::read(&std::path::PathBuf::from(&a[1])).unwrap();
    // the seed as the mod build hands it to the hints (slice/edit.rs: frost::prepare; hints.rs stage: frost::plain,
    // since 1.0.0-nightly.43 an Ice Trap's spot reads as a Rupee (1))
    // (slice/edit.rs build_for_with: keyrings shown as their dungeon's small key before the build, nightly .53+)
    let _rings = ootrr_core::key_rings::enter(&raw);
    let seed = ootrr_core::frost::plain(&ootrr_core::key_rings::prepare(&ootrr_core::frost::prepare(&ootrr_core::key_rings::prepare(&raw)).unwrap().0));
    // the data as the mod build has it (slice/edit.rs build_data): treasure, the Bombchu Bag, the Child's Wallet
    let d = ootrr_core::slice::data::Data::load().unwrap();
    let d = if std::env::var("HINT_PLAIN").is_ok() { d } else {
        let p = ootrr_core::slice::support::plan(&raw.settings().unwrap().settings).unwrap();
        let d = ootrr_core::bombchu_bag::pool::with(ootrr_core::slice::treasure::with(d, p.treasure), p.bag);
        ootrr_core::child_wallet::with(d, p.child_wallet)
    };
    let areas = ootrr_core::hints::mix::areas(&d, &seed);
    let why: String = match ootrr_core::slice::starts::rebuild(&d, &seed) {
        Err(e) => format!("rebuild: {e}"),
        Ok((w, place)) => match ootrr_core::spoiler::playthrough(&w, &place) { Err(e) => format!("playthrough: {e}"), Ok(sp) => { let names: Vec<String> = sp.required.iter().map(|l| format!("{}={}", w.locs[*l].name, place.get(*l).map(|i| w.items.names[i].clone()).unwrap_or_default())).collect(); format!("ok, {} required: {}", sp.required.len(), names.join(" | ")) } },
    };
    let said = ootrr_core::hints::pick(&d, &seed, ootrr_core::hints::STONES).expect("hints");
    let labels: Vec<String> = match a.get(2) {
        Some(f) => { let t = std::fs::read_to_string(f).unwrap(); ootrr_core::json::parse(&t).unwrap().as_arr().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect() }
        None => Vec::new(),
    };
    let spread = ootrr_core::hints::spread(&labels, &said);
    let mut out = String::from("{\"stones\":[");
    for (i, s) in spread.iter().enumerate() { if i > 0 { out += ","; } out += &format!("{:?}", s.text()); }
    out += "],\"said\":[";
    for (i, s) in said.iter().enumerate() { if i > 0 { out += ","; } out += &format!("{:?}", s.text()); }
    out += "],\"hero\":[";
    for (i, s) in areas.hero.iter().enumerate() { if i > 0 { out += ","; } out += &format!("{:?}", s); }
    out += "],\"fool\":[";
    for (i, s) in areas.fool.iter().enumerate() { if i > 0 { out += ","; } out += &format!("{:?}", s); }
    out += &format!("],\"why\":{:?}}}", why);
    println!("{out}");
}
