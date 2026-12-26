#!/usr/bin/env bash
# The automatic logic update (run by .github/workflows/ootrr-logic.yml; it can also run by hand on Linux).
#
# Keeps the Nightly tracker's logic the same as OOTRR's: finds OOTRR's newest build (a nightly-builds/<version>
# branch or a v<version> release tag), and if it's newer than the one the Nightly tracker follows
# (src/channel.json on the nightly branch), builds OOTRR's export programs, rebuilds data/data.json, and
#   - applies it when only the logic changed, no changed rule touches one of our own fixes, OOTRR's logic plan
#     (slice/support.rs) is unchanged and the crosscheck matches OOTRR on every test seed (tools/logic_diff.py);
#   - otherwise leaves the tracker as it is and writes the reason to $OUT/report.md for an issue: the
#     manual update (claude/nightly-branch.md in the project) is needed.
# Writes $OUT/status (none | new | applied | manual | failed), $OUT/version and $OUT/report.md.
#
#   tools/logic_auto.sh <tracker checkout on the nightly branch> <work folder>
set -euo pipefail
T=$(cd "$1" && pwd); W=$(mkdir -p "$2" && cd "$2" && pwd); OUT="$W/out"; mkdir -p "$OUT"
echo none > "$OUT/status"; : > "$OUT/report.md"
O="$W/ootrr"
cur=$(python3 -c "import json;print(json.load(open('$T/src/channel.json'))['ootrr'])")

# OOTRR's builds, newest last (the tracker's own version order: a release after its nightlies)
git ls-remote --heads --tags https://github.com/ootrando/ootrr.git > "$W/refs.txt"
new=$(node -e '
const Seed = require(process.argv[1]); const fs = require("fs");
const vs = fs.readFileSync(process.argv[2], "utf8").split("\n").map((l) => {
  const m = /refs\/(?:heads\/nightly-builds\/|tags\/v)(\d+\.\d+\.\d+(?:-nightly\.\d+\.\d+)?)$/.exec(l.trim()); return m && m[1]; }).filter(Boolean);
vs.sort((a, b) => Seed.olderThan(`ootrr-core ${a}`, `ootrr-core ${b}`) ? -1 : Seed.olderThan(`ootrr-core ${b}`, `ootrr-core ${a}`) ? 1 : 0);
console.log(vs[vs.length - 1] || "");' "$T/src/seed.js" "$W/refs.txt")
echo "$new" > "$OUT/version"
if [ -z "$new" ] || [ "$new" = "$cur" ] || node -e 'const S=require(process.argv[1]);process.exit(S.olderThan(`ootrr-core ${process.argv[3]}`,`ootrr-core ${process.argv[2]}`)?0:1)' "$T/src/seed.js" "$cur" "$new"; then
  echo "Nightly tracker follows OOTRR $cur; newest is ${new:-?}: nothing to do."; exit 0
fi
echo "OOTRR $new is out (the Nightly tracker follows $cur)."
# DETECT_ONLY=1: only say whether there is a newer build (status "new"), for the workflow to check its issues first
if [ "${DETECT_ONLY:-}" = 1 ]; then echo new > "$OUT/status"; exit 0; fi

fail() { echo failed > "$OUT/status"; printf '%s\n' "$@" >> "$OUT/report.md"; exit 0; }
manual() { echo manual > "$OUT/status"; printf '%s\n' "$@" >> "$OUT/report.md"; exit 0; }

# OOTRR at the new build, with the old one's too for the logic plan check
spec_of() { case "$1" in *-nightly.*) echo "refs/heads/nightly-builds/$1" ;; *) echo "refs/tags/v$1" ;; esac; }
rm -rf "$O"; git init -q "$O"; git -C "$O" remote add origin https://github.com/ootrando/ootrr.git
git -C "$O" fetch -q --filter=blob:none origin "+$(spec_of "$new"):refs/auto/new" "+$(spec_of "$cur"):refs/auto/old" || fail "Couldn't fetch OOTRR $new or $cur."
git -C "$O" checkout -q --detach refs/auto/new
plan_changed=0
git -C "$O" diff --quiet refs/auto/old refs/auto/new -- randomizer/core/src/slice/support.rs || plan_changed=1

# OOTRR's export programs (the tracker's, from tools/ootrr-export) and its CLI
mkdir -p "$O/randomizer/core/examples"
cp "$T"/tools/ootrr-export/{tracker_export,settings_schema,vanilla_dump,tracker_check,plan_switches,entr_export,hint_areas,settings_dump,enemy_static,rebuild_check,twin_keys,hint_rooms,altar_dump}.rs "$O/randomizer/core/examples/"
( cd "$O" && cargo build -q -p ootrr-core --examples && cargo build -q -p ootrr ) > "$W/build.log" 2>&1 || fail "OOTRR $new didn't build:" '```' "$(tail -30 "$W/build.log")" '```'
# (CARGO_TARGET_DIR: the workflow keeps the build there between runs)
TD="${CARGO_TARGET_DIR:-$O/target}"; E="$TD/debug/examples"; CLI="$TD/debug/ootrr"

# rebuild the data
cp "$T/data/data.json" "$W/data_old.json"
mkdir -p "$T/tools/out"
( cd "$O" && "$E/tracker_export" > "$T/tools/out/logic.json" && "$E/settings_schema" > "$T/tools/out/schema.json" && python3 "$T/tools/loc_names.py" "$T/tools/out/logic.json" > "$W/names.txt" && "$E/vanilla_dump" < "$W/names.txt" > "$T/tools/out/vanilla_gen.json" && "$E/hint_areas" < "$W/names.txt" > "$T/tools/out/hint_areas.json" && "$E/entr_export" > "$T/tools/out/entr_roll.json" && "$E/enemy_static" > "$T/tools/out/enemy_static.json" && "$E/twin_keys" > "$T/tools/out/twin_keys.json" && { "$E/hint_rooms" > "$T/tools/out/hint_rooms.json" || rm -f "$T/tools/out/hint_rooms.json"; } ) || fail "OOTRR $new's exports failed."
( cd "$T" && python3 tools/pool_matrix.py "$CLI" > "$W/pools.log" 2>&1 && python3 tools/build_data.py "$O/data" > "$W/build_data.log" 2>&1 ) || fail "Rebuilding the data failed:" '```' "$(tail -20 "$W"/build_data.log "$W"/pools.log 2>/dev/null)" '```'

# logic only, and none of our fixes touched?
set +e; ( cd "$T" && python3 tools/logic_diff.py "$W/data_old.json" data/data.json src/seed.js ) > "$W/diff.md"; diffok=$?; set -e
{ echo "## OOTRR $new: logic changes"; echo; cat "$W/diff.md"; } >> "$OUT/report.md"
if [ "$plan_changed" = 1 ]; then echo "- OOTRR's logic plan (\`randomizer/core/src/slice/support.rs\`) changed: compare it with \`Seed.logicSwitches\`." >> "$OUT/report.md"; fi
if [ $diffok != 0 ] || [ "$plan_changed" = 1 ]; then ( cd "$T" && git checkout -q -- data/data.json ); manual; fi

# the crosscheck: the tracker's logic against OOTRR's own per-seed world (rebuild_check: with the seed's enemy rules) on every
# test seed, made with the new build
S="$W/seeds"; rm -rf "$S"; mkdir -p "$S"; cp "$T"/tools/seeds/*.json "$S/"
( cd "$S" && "$CLI" generate default 7 default.ootrr && "$CLI" generate keysanity 7 keysanity.ootrr && "$CLI" generate races 7 night7.ootrr \
  && for j in *.json; do "$CLI" generate "$j" 7 "${j%.json}.ootrr"; done ) > "$W/seeds.log" 2>&1 || { ( cd "$T" && git checkout -q -- data/data.json ); fail "Making the test seeds with OOTRR $new failed:" '```' "$(tail -20 "$W/seeds.log")" '```'; }
if ! ( cd "$T" && REBUILD="$E/rebuild_check" node tools/crosscheck.js "$S" "$E/tracker_check" "$E/plan_switches" ) > "$W/crosscheck.log" 2>&1; then
  ( cd "$T" && git checkout -q -- data/data.json )
  manual "" "The crosscheck doesn't match OOTRR $new:" '```' "$(grep -v ' 0 only\|switches match\|^all match' "$W/crosscheck.log" | tail -40)" '```'
fi
# the settings decoder: every setting of every test seed read as OOTRR reads it
if ! ( cd "$T" && node tools/settings_check.js "$E/settings_dump" "$S"/*.ootrr ) > "$W/settings.log" 2>&1; then
  ( cd "$T" && git checkout -q -- data/data.json )
  manual "" "The tracker reads some settings differently from OOTRR $new:" '```' "$(tail -40 "$W/settings.log")" '```'
fi
# the Temple of Time altar's Medallion lines (Seed.altarLines) against OOTRR's own text
if ! ( cd "$T" && node tools/altar_check.js "$E/altar_dump" "$S"/*.ootrr ) > "$W/altar.log" 2>&1; then
  ( cd "$T" && git checkout -q -- data/data.json )
  manual "" "The tracker's Temple of Time altar differs from OOTRR $new:" '```' "$(tail -40 "$W/altar.log")" '```'
fi

# apply: the new data, the seeds made with it (the previous ones kept in tools/seeds/old), the version
tag="auto-$(echo "$cur" | tr -c 'A-Za-z0-9.\n' '-')"; mkdir -p "$T/tools/seeds/old/$tag"
cp "$T"/tools/seeds/*.ootrr "$T/tools/seeds/old/$tag/"; cp "$S"/*.ootrr "$T/tools/seeds/"
python3 - "$T/src/channel.json" "$new" <<'PY'
import json, sys
p, v = sys.argv[1], sys.argv[2]; j = json.load(open(p)); j['ootrr'] = v
open(p, 'w').write(json.dumps(j, indent=2) + '\n')
PY
( cd "$T" && python3 tools/assemble.py )
echo applied > "$OUT/status"
{ echo; echo "Crosscheck: $(tail -1 "$W/crosscheck.log")."; } >> "$OUT/report.md"
echo "Applied OOTRR $new's logic."
