//! For a seed: OOTRR's own rebuilt world for it (slice/starts.rs rebuild, as rebuild_check), printed for the
//! locations and regions named, so a crosscheck difference can be traced to the rule that makes it.
//!   rule_dump <seed.ootrr> <name>[|<name>...] [<items as rebuild_check>]
//! For a location: its region and rule. For a region: every exit into it (from, rule) and out of it.
//! With items: whether each named region is reached as child / adult, and each location's access.
use ootrr_core::rules::{Age, Node};
use ootrr_core::search::Search;
use ootrr_core::slice::data::Data;
use ootrr_core::world::World;

fn show(w: &World, n: &Node) -> String {
    let it = |i: &usize| w.items.names.get(*i).cloned().unwrap_or_else(|| format!("#{i}"));
    let list = |v: &Vec<usize>| v.iter().map(it).collect::<Vec<_>>().join(", ");
    match n {
        Node::Const(v) => format!("{v:?}").replace("Bool(", "").replace(')', ""),
        Node::Has(i, c) => if *c == 1 { it(i) } else { format!("{}*{c}", it(i)) },
        Node::Item(i) => it(i),
        Node::Any(v) => format!("any({})", list(v)),
        Node::All(v) => format!("all({})", list(v)),
        Node::Distinct(v) => format!("distinct({})", list(v)),
        Node::Age => "age".to_string(),
        Node::AgeIs(a) => format!("is_{}", a.name()),
        Node::Tod(f, s) => format!("tod{f}({})", show(w, s)),
        Node::Not(x) => format!("not {}", show(w, x)),
        Node::Neg(x) => format!("-{}", show(w, x)),
        Node::And(v) => format!("({})", v.iter().map(|x| show(w, x)).collect::<Vec<_>>().join(" and ")),
        Node::Or(v) => format!("({})", v.iter().map(|x| show(w, x)).collect::<Vec<_>>().join(" or ")),
        Node::Cmp(c, a, b) => format!("({} {c:?} {})", show(w, a), show(w, b)),
        Node::Bin(o, a, b) => format!("({} {o:?} {})", show(w, a), show(w, b)),
        Node::If(c, a, b) => format!("(if {} then {} else {})", show(w, c), show(w, a), show(w, b)),
        Node::List(v) => format!("[{}]", v.iter().map(|x| show(w, x)).collect::<Vec<_>>().join(", ")),
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let text: String = std::fs::read_to_string(&a[1]).unwrap();
    let sf = ootrr_core::settings::seed::SeedFile::parse(&text).unwrap();
    let d = Data::load().unwrap();
    let (w, p) = ootrr_core::slice::starts::rebuild(&d, &sf).unwrap();
    let names: Vec<&str> = a[2].split('|').filter(|x| !x.is_empty()).collect();
    let s: Option<Search> = a.get(3).map(|items| {
        let j = ootrr_core::json::parse(&text).unwrap();
        let placed: Vec<String> = j.get("placements").unwrap().as_obj().unwrap().iter().map(|(k, _)| k.clone()).collect();
        let mut s = Search::new(&w);
        for it in items.split(',').filter(|x| !x.is_empty()) {
            let (n, c) = it.split_once('*').unwrap_or((it, "1"));
            s.add(w.item(n).unwrap_or_else(|| panic!("item {n}")), c.parse().unwrap());
        }
        let mut keep = ootrr_core::world::Placement::new(w.locs.len());
        for l in &w.real { if placed.contains(&w.locs[*l].name) { continue; } if let Some(i) = p.get(*l) { keep.put(*l, i); } }
        s.settle(&keep, true);
        s
    });
    let reach = |r: usize| s.as_ref().map(|s| format!("  [child {} adult {}]", s.region_reached(r, Some(Age::Child)), s.region_reached(r, Some(Age::Adult)))).unwrap_or_default();
    for n in names {
        if let Some(l) = w.loc(n) {
            let lo = &w.locs[l];
            let acc = s.as_ref().map(|s| format!("  [access {}]", s.loc_access(l))).unwrap_or_default();
            println!("LOC {n}{acc}\n  in {}{}\n  rule {}", w.regions[lo.region].name, reach(lo.region), show(&w, &lo.rule.node));
        } else if let Some(r) = w.region(n) {
            println!("REGION {n}{}", reach(r));
            for e in &w.exits { if e.to == r { println!("  <- {}{}: {}", w.regions[e.from].name, reach(e.from), show(&w, &e.rule.node)); } }
            for &e in &w.regions[r].exits { let e = &w.exits[e]; println!("  -> {}: {}", w.regions[e.to].name, show(&w, &e.rule.node)); }
        } else {
            println!("?? {n}");
        }
    }
}
