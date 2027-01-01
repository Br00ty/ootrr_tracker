//! The enemy rules OOTRR's per-seed world adds when no enemy changes kind (slice/generate.rs world_for with no picks
//! and no extra gates): the souls' gate terms (slice/enemy_rules.rs terms_mode_for) for each souls grouping, and the
//! Shuffle Enemy Items spots (enemy_insanity pick::add, apply::spots_mode) for each mode and souls grouping.
//! Prints JSON: {"terms": {mode: [{gate, term, age, locations, exits}]}, "gated": {mode: [...]}, "gate_sets": {mix: [gate ids]} (Enemy Gates on), "items": {insanity: {souls: [{name, region, rule}]}}}
use ootrr_core::enemy_souls::Mode as Souls;
use ootrr_core::slice::support::Mode as Ins;
fn q(s: &str) -> String { let mut o = String::from("\""); for c in s.chars() { match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), '\n' => o.push_str("\\n"), _ => o.push(c) } } o.push('"'); o }
fn main() {
    let d = ootrr_core::slice::data::Data::load().unwrap();
    let ed = ootrr_core::enemy_rando::data::data().unwrap();
    let w = ootrr_core::slice::logic::world(&d).unwrap();
    let souls = [("off", Souls::Off), ("enemies", Souls::Enemies), ("regional", Souls::Regional)];
    let mut out = String::from("{\"terms\":{");
    let mut first = true;
    for (n, m) in souls.iter().skip(1) {
        let t = ootrr_core::slice::enemy_rules::terms_mode_for(&[], Some(&[]), ed, *m).unwrap();
        if !first { out.push(','); } first = false;
        out.push_str(&format!("{}:[", q(n)));
        let rows: Vec<String> = t.iter().map(|t| format!("{{\"gate\":{},\"term\":{},\"age\":{},\"locations\":[{}],\"exits\":[{}]}}", q(&t.gate), q(&t.term), q(&format!("{:?}", t.age)),
            t.locations.iter().map(|l| q(l)).collect::<Vec<_>>().join(","),
            t.exits.iter().map(|(a, b)| format!("[{},{}]", q(a), q(b))).collect::<Vec<_>>().join(","))).collect();
        out.push_str(&rows.join(","));
        out.push(']');
    }
    // 1.0.0-nightly.94 Enemy Gates (barriers, and chests hidden until the guards are beaten): the terms with the gates
    // on, as generate.rs gated_spec makes them (plan_picks for the guards, difficulty gate_list active). The guards don't
    // depend on the seed (checked: three seeds, same terms). Which gates are on depends on difficulty.rs fitting's
    // inputs: Kokiri Forest open, Mido gone (forest not closed and skip_child_zelda), the Market exit (start adult, Door
    // of Time not open, souls on) and the entrance shuffle (off / dungeons / wide). Every mix of them is worked out:
    // "gated": {mode: [term with its gate]} (each gate once; a gate whose terms differ between mixes stops the export),
    // "gate_sets": {"<mode>|<forest open>|<mido gone>|<market>|<entrances>": [gate ids on]}
    out.push_str("},\"gated\":{");
    let mut sets: Vec<String> = Vec::new();
    for (i, (n, m)) in souls.iter().enumerate() {
        let mut seen: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
        let mut rows: Vec<String> = Vec::new();
        for forest in ["open", "closed"] {
            for skip in [false, true] {
                for market in [false, true] {
                    if market && *m == Souls::Off { continue; }
                    if skip && forest == "closed" { continue; } // OOTRR refuses Skip Zelda with a closed forest
                    for ent in ["off", "dungeons", "overworld"] {
                        use ootrr_core::settings::model::Value as V;
                        let mut s = ootrr_core::settings::Settings::default();
                        s.set("enemy_gates", V::Bool(true)).unwrap();
                        s.set("open_forest", V::s(forest)).unwrap();
                        s.set("skip_child_zelda", V::Bool(skip)).unwrap();
                        s.set("shuffle_entrances", V::s(ent)).unwrap();
                        if market { s.set("starting_age", V::s("adult")).unwrap(); s.set("door_of_time_condition", V::s("vanilla")).unwrap(); }
                        if *m != Souls::Off {
                            s.set("shuffle_enemy_souls", V::Bool(true)).unwrap();
                            s.set("enemy_souls_mode", V::s(if *m == Souls::Regional { "regional" } else { "enemies" })).unwrap();
                        }
                        let p = ootrr_core::slice::support::plan(&s).unwrap();
                        let picks = ootrr_core::slice::generate::plan_picks(&p, "tracker", &[]).unwrap();
                        let active: Vec<u8> = p.difficulty.gate_list().into_iter().map(|g| g.id).collect();
                        let t = ootrr_core::slice::enemy_rules::terms_mode_for(&picks, Some(&active), ed, p.enemy_souls_mode).unwrap();
                        let mut on: Vec<String> = Vec::new();
                        for t in &t {
                            let row = format!("{{\"gate\":{},\"term\":{},\"age\":{},\"locations\":[{}],\"exits\":[{}]}}", q(&t.gate), q(&t.term), q(&format!("{:?}", t.age)),
                                t.locations.iter().map(|l| q(l)).collect::<Vec<_>>().join(","),
                                t.exits.iter().map(|(a, b)| format!("[{},{}]", q(a), q(b))).collect::<Vec<_>>().join(","));
                            let key = format!("{}#{}", t.gate, t.locations.join("|"));
                            match seen.get(&key) {
                                Some(r) if *r != row => panic!("gate {} differs between mixes:\n{r}\n{row}", t.gate),
                                Some(_) => {}
                                None => { seen.insert(key, row.clone()); rows.push(row); }
                            }
                            if t.gate.starts_with("extra/") && !on.contains(&t.gate) { on.push(t.gate.clone()); }
                        }
                        sets.push(format!("{}:[{}]", q(&format!("{n}|{}|{}|{market}|{}", forest == "open", forest != "closed" && skip, if ent == "off" { "off" } else if ent == "dungeons" { "dungeons" } else { "wide" })),
                            on.iter().map(|g| q(g)).collect::<Vec<_>>().join(",")));
                    }
                }
            }
        }
        if i > 0 { out.push(','); }
        out.push_str(&format!("{}:[{}]", q(n), rows.join(",")));
    }
    out.push_str("},\"gate_sets\":{");
    out.push_str(&sets.join(","));
    out.push_str("},\"items\":{");
    let modes = [("overworld", Ins::Overworld), ("dungeons", Ins::Dungeons), ("all", Ins::All)];
    for (i, (mn, mm)) in modes.iter().enumerate() {
        if i > 0 { out.push(','); }
        let mut left = std::collections::BTreeMap::new();
        let counted = ootrr_core::enemy_insanity::pick::add(ed, &w, *mm, &mut left).1;
        out.push_str(&format!("{}:{{", q(mn)));
        for (j, (sn, sm)) in souls.iter().enumerate() {
            if j > 0 { out.push(','); }
            let sp = ootrr_core::enemy_insanity::apply::spots_mode(ed, &counted, &[], *sm).unwrap();
            let rows: Vec<String> = sp.iter().zip(counted.iter()).map(|(s, p)| format!("{{\"name\":{},\"region\":{},\"rule\":{},\"hash\":{},\"map\":{},\"pos\":[{},{},{}],\"age\":{}}}", q(&s.name), q(&s.region), q(&s.rule), p.hash.map(|h| format!("\"{h}\"")).unwrap_or("null".into()), q(&p.map), p.item_spot.unwrap_or(p.pos)[0], p.item_spot.unwrap_or(p.pos)[1], p.item_spot.unwrap_or(p.pos)[2], q(&format!("{:?}", p.age)))).collect();
            out.push_str(&format!("{}:[{}]", q(sn), rows.join(",")));
        }
        out.push('}');
    }
    out.push_str("}}");
    println!("{out}");
}
