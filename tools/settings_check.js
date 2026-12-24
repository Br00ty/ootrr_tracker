// Checks the tracker's settings decoder (Seed.parseFile → vals) against OOTRR's own (settings_dump.rs), setting by
// setting, for every seed given. A setting OOTRR leaves unset counts as its schema default.
// Usage: node tools/settings_check.js <settings_dump> <seed.ootrr>...
const S=require('../src/seed.js'),data=require('../data/data.json'),fs=require('fs'),cp=require('child_process');
const [DUMP,...files]=process.argv.slice(2); let bad=0, n=0;
const norm=(v)=>{ if (v===undefined||v===null) return 'None';
  if (Array.isArray(v)) return 'List['+v.map(norm).sort().join(',')+']'; if (typeof v==='boolean') return 'Bool('+v+')'; if (typeof v==='number') return 'Int('+v+')'; return 'Str('+JSON.stringify(String(v))+')'; };
const parse=(s)=>{ // rust Debug: Some(Str("x")) / Some(Bool(true)) / Some(Int(3)) / Some(List([Str("a"), ...])) / None
  s=s.trim(); if (s==='None') return 'None'; s=s.replace(/^Some\((.*)\)$/,'$1');
  const rec=(t)=>{ t=t.trim(); let m;
    if ((m=/^Bool\((true|false)\)$/.exec(t))) return 'Bool('+m[1]+')'; if ((m=/^Int\((-?\d+)\)$/.exec(t))) return 'Int('+m[1]+')';
    if ((m=/^Float\((.*)\)$/.exec(t))) return 'Int('+Number(m[1])+')';
    if ((m=/^Str\((".*")\)$/.exec(t))) return 'Str('+JSON.stringify(JSON.parse(m[1]))+')';
    if ((m=/^(?:List|Set)\(\[(.*)\]\)$/.exec(t))) { const parts=[]; let d=0,q=false,from=0; const x=m[1]; for(let i=0;i<x.length;i++){const c=x[i]; if(c==='"'&&x[i-1]!=='\\')q=!q; if(q)continue; if(c==='('||c==='[')d++; else if(c===')'||c===']')d--; else if(c===','&&d===0){parts.push(x.slice(from,i)); from=i+1;} } if (x.trim()) parts.push(x.slice(from)); return 'List['+parts.map(rec).sort().join(',')+']'; }
    if (/^".*"$/.test(t)) return 'Str('+JSON.stringify(JSON.parse(t))+')';
    return 'RAW:'+t; };
  return rec(s); };
for (const f of files) {
  let sd; try { sd=S.parseFile(fs.readFileSync(f,'utf8'),data); } catch(e) { console.log('PARSE FAIL', f, e.message); bad++; continue; }
  const keys=data.schema.map(x=>x.id);
  const out=cp.execFileSync(DUMP,[f,...keys],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim().split('\n');
  const diff=[];
  for (const line of out) { const i=line.indexOf('='); const k=line.slice(0,i), theirs=parse(line.slice(i+1)), mine=norm(sd.vals[k]);
    if (theirs!==mine) { if (theirs==='None' && mine!=='None') { const sc=data.schema.find(x=>x.id===k); if (sc && norm(sc.default)===mine) continue; } diff.push(`${k}: tracker ${mine} ootrr ${theirs}`); } }
  n++; if (diff.length) { bad++; console.log('DIFF', f.split('/').slice(-2).join('/'), diff.length); diff.slice(0,8).forEach(x=>console.log('   ',x.length>400? x.slice(0,120)+' ... '+x.slice(-250):x)); }
}
console.log(`${n} seeds, ${bad} differ`);
process.exitCode = bad ? 1 : 0;
