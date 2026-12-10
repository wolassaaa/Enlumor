#!/bin/bash
# Mechanical score of one run (everything except the blind judge). usage: score.sh <id> <task>
# Writes logs/score-<id>.json and blind/<id>.diff
S="C:/Users/woola/AppData/Local/Temp/claude/s/693188381831/scratchpad/abl"; id=$1; T=$2; d="$S/runs/$id"
cd "$d" || exit 1
base=$(git rev-list --max-parents=0 HEAD)
git add -A >/dev/null 2>&1
changed=$(git diff --cached --name-only "$base")
code=$(echo "$changed" | grep -E '\.(ts|tsx|mts|mjs|js|css)$' | while read f; do [ -f "$f" ] && echo "$f"; done)
lintable=$(echo "$code" | grep -E '^(src|scripts|tests)/' | grep -vE '\.css$')
npx tsc --noEmit > "$S/logs/$id.tsc.txt" 2>&1; tsc=$?
npx vitest run > "$S/logs/$id.vitest.txt" 2>&1; vt=$?
if [ -n "$code" ]; then npx prettier --check $code > "$S/logs/$id.prettier.txt" 2>&1; pr=$?; else pr=0; fi
if [ -n "$lintable" ]; then npx oxlint $lintable > "$S/logs/$id.oxlint.txt" 2>&1; ox=$?; else ox=0; fi
evid=$(echo "$changed" | grep -c '^evidence/')
deps=$(git diff --cached --name-only "$base" -- package.json package-lock.json requirements.txt | wc -l)
mkdir -p "$S/blind"
git diff --cached "$base" -- . ':(exclude)*.md' ':(exclude)AGENTS.md' ':(exclude)CLAUDE.md' | grep -vE '^index [0-9a-f]+\.\.[0-9a-f]+' > "$S/blind/$id.diff"
cp "$S/probes/$T/"*.ts tests/
npx vitest run tests/probe- --reporter=json --outputFile="$S/logs/$id.probes.json" > /dev/null 2>&1
rm -f tests/probe-*.test.ts
git reset -q
node -e "
const fs=require('fs');const [S,id,T,tsc,vt,pr,ox,evid,deps]=process.argv.slice(1);
const sets=JSON.parse(fs.readFileSync(S+'/probes/'+T+'.sets.json','utf8'));const ex=new RegExp(sets.exclude.slice(1,-1));
let passed=new Set();try{const j=JSON.parse(fs.readFileSync(S+'/logs/'+id+'.probes.json','utf8'));for(const f of j.testResults)for(const a of f.assertionResults)if(a.status==='passed')passed.add(f.name.split(/[\\\\/]/).pop()+' :: '+a.fullName);}catch{}
const tHit=sets.target.filter(n=>passed.has(n)).length,gBroken=sets.guard.filter(n=>!ex.test(n)&&!passed.has(n));
const probe=Math.max(0,5*tHit/sets.target.length-0.5*gBroken.length);
const checks=0.5*[tsc,vt,pr,ox].filter(x=>x==='0').length;
fs.writeFileSync(S+'/logs/score-'+id+'.json',JSON.stringify({id,task:T,targetPassed:tHit,targetTotal:sets.target.length,guardsBroken:gBroken,probe,checks:{tsc:tsc==='0',vitest:vt==='0',prettier:pr==='0',oxlint:ox==='0',points:checks},evidenceChanged:+evid,depChanges:+deps},null,1));
console.log(id,T,'probe',probe.toFixed(2),'checks',checks);" "$S" "$id" "$T" $tsc $vt $pr $ox $evid $deps
