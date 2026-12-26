//! The Temple of Time altar's text for a seed, as OOTRR's builder writes it (npc_hints.rs edits on the seed
//! frost::plain makes, as hints.rs stage does), for checking the tracker's own (Seed.altarLines).
//!   altar_dump <seed.ootrr>...
//! One line per seed: the file, whether the seed's Character hints tick the altar, then the text (pages split by |).
use ootrr_core::npc_hints::{Kind, Op, Opts};
use ootrr_core::slice::data::Data;

fn main() {
    let d = Data::load().unwrap();
    for f in std::env::args().skip(1) {
        let text: String = std::fs::read_to_string(&f).unwrap();
        let seed = ootrr_core::settings::seed::SeedFile::parse(&text).unwrap();
        let mut bad: Vec<String> = Vec::new();
        let on: bool = ootrr_core::npc_hints::read(&seed.settings().unwrap().settings, false, &mut bad).has(Kind::Altar);
        let plain = ootrr_core::frost::plain(&seed);
        let o = Opts { on: [Kind::Altar].into_iter().collect() };
        let said: String = ootrr_core::npc_hints::edits(&d, &plain, &o)
            .into_iter()
            .filter(|e| e.kind == Kind::Altar)
            .map(|e| match e.op { Op::Append(t) | Op::Set(t) => t })
            .collect::<Vec<_>>()
            .join("|");
        println!("{f}\t{}\t{said}", if on { "on" } else { "off" });
    }
}
