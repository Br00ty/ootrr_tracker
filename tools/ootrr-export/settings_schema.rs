//! Prints ootrr's settings schema for the OOTRR tracker: settings::export::schema_json, plus each
//! setting's wire value (the value a settings string assumes when the setting is left out).
use ootrr_core::json::Json;
use ootrr_core::settings::{export::schema_json, presets::builtin, schema};
fn main() {
    let sch = schema();
    let mut j: Json = schema_json(sch, &builtin().expect("presets"));
    if let Json::Obj(top) = &mut j {
        for (k, v) in top.iter_mut() {
            if k != "settings" { continue; }
            if let Json::Arr(list) = v {
                for (s, o) in sch.settings.iter().zip(list.iter_mut()) {
                    o.put("wire", s.wire_value().to_json());
                    // 1.0.0-nightly.44: a "ticked" multi writes the boxes left unticked, not the ticked ones
                    if s.ticked { o.put("ticked", Json::Bool(true)); }
                    // 1.0.0-nightly.69: a choice's code in settings strings, where it isn't its place in the list
                    if let Json::Obj(fields) = o { for (k, v) in fields.iter_mut() { if k != "choices" { continue; } if let Json::Arr(cs) = v {
                        for (c, cj) in s.choices.iter().zip(cs.iter_mut()) { if let Some(w) = c.wire { cj.put("wire", Json::Int(w as i64)); } }
                    } } }
                }
            }
        }
    }
    println!("{}", j.pretty());
}
