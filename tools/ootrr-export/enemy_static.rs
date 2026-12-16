//! The enemy rules OOTRR's per-seed world adds when no enemy changes kind (slice/generate.rs world_for with no picks
//! and no extra gates): the souls' gate terms (slice/enemy_rules.rs terms_mode_for) for each souls grouping, and the
//! Shuffle Enemy Items spots (enemy_insanity pick::add, apply::spots_mode) for each mode and souls grouping.
//! Prints JSON: {"terms": {mode: [{gate, term, locations, exits}]}, "items": {insanity: {souls: [{name, region, rule}]}}}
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
        let rows: Vec<String> = t.iter().map(|t| format!("{{\"gate\":{},\"term\":{},\"locations\":[{}],\"exits\":[{}]}}", q(&t.gate), q(&t.term),
            t.locations.iter().map(|l| q(l)).collect::<Vec<_>>().join(","),
            t.exits.iter().map(|(a, b)| format!("[{},{}]", q(a), q(b))).collect::<Vec<_>>().join(","))).collect();
        out.push_str(&rows.join(","));
        out.push(']');
    }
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
