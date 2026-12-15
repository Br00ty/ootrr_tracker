//! The dungeon entrance roll's fixed tables, for the tracker (entr/logic.rs pick): the doors in pool order with
//! their exits, where a blue warp lands for each door, the boss warps, which dungeon may sit behind which door
//! (layout::ages_fit, pair by pair), and the number of steps.
use ootrr_core::entr::pools::DUNGEONS;
fn q(s: &str) -> String { format!("{:?}", s) }
fn main() {
    let cat = ootrr_core::entr::data::load().unwrap();
    let mut out = String::from("{\"steps\":");
    out += &ootrr_core::entr::logic::STEPS.to_string();
    out += ",\"doors\":[";
    for (i, c) in DUNGEONS.iter().enumerate() {
        if i > 0 { out += ","; }
        let land = ootrr_core::entr::blue_warp::region(i).unwrap();
        out += &format!("[{},{},{},{},{},{}]", q(c.name), q(c.entry.0), q(c.entry.1), q(c.exit.0), q(c.exit.1), q(land));
    }
    out += "],\"warps\":[";
    for (k, (b, from)) in ootrr_core::entr::blue_warp::BOSSES.iter().zip(ootrr_core::entr::blue_warp::WARPS).enumerate() {
        if k > 0 { out += ","; }
        out += &format!("[{},{}]", q(b), q(from));
    }
    out += "],\"fit\":[";
    let n = DUNGEONS.len();
    for spot in 0..n {
        if spot > 0 { out += ","; }
        out += "[";
        for d in 0..n {
            if d > 0 { out += ","; }
            let back = cat.door(DUNGEONS[spot].back).unwrap();
            let ok = ootrr_core::entr::layout::inside(&cat, spot, d).unwrap().iter().all(|a| back.ok_for(a));
            out += if ok { "1" } else { "0" };
        }
        out += "]";
    }
    out += "]}";
    println!("{out}");
}
