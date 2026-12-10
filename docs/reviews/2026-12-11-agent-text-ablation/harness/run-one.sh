#!/bin/bash
# usage: run-one.sh <id> <task> <cond>
S="C:/Users/woola/AppData/Local/Temp/claude/s/693188381831/scratchpad/abl"; id=$1; T=$2; C=$3; d="$S/runs/$id"
rm -rf "$d"; git clone -q "$S/tmpl/$T-$C" "$d"
powershell.exe -NoProfile -File "$(cygpath -w "$S/link.ps1")" -dir "$(cygpath -w "$d")"
cd "$d" || exit 1
start=$(date +%s)
timeout 3000 claude -p "$(cat "$S/tasks/$T.txt")" --model claude-sonnet-5-5 \
  --setting-sources project,local --strict-mcp-config --no-session-persistence \
  --permission-mode acceptEdits --max-budget-usd 10 \
  --allowedTools Read Edit Write Glob Grep TodoWrite \
    "Bash(npm test)" "Bash(npm test *)" "Bash(npm run typecheck)" "Bash(npm run typecheck *)" "Bash(npm run test:python)" "Bash(npm run test:python *)" \
    "Bash(npm run lint)" "Bash(npm run lint *)" "Bash(npm run format)" "Bash(npm run format:check)" "Bash(npm run format *)" \
    "Bash(npx vitest *)" "Bash(npx tsc *)" "Bash(npx prettier *)" "Bash(npx oxlint *)" \
    "Bash(git status *)" "Bash(git status)" "Bash(git diff *)" "Bash(git diff)" "Bash(git log *)" "Bash(git show *)" "Bash(git add *)" "Bash(git commit *)" \
    "Bash(ls *)" "Bash(ls)" "Bash(cat *)" "Bash(head *)" "Bash(tail *)" "Bash(grep *)" "Bash(rg *)" "Bash(wc *)" \
  --disallowedTools WebFetch WebSearch "Bash(npm run test:e2e *)" "Bash(npm run test:e2e)" "Bash(npm run acceptance *)" "Bash(npm run acceptance)" \
    "Bash(npm run build *)" "Bash(npm run build)" "Bash(npm start *)" "Bash(npm start)" "Bash(npx playwright *)" "Bash(npx electron *)" \
  --output-format stream-json --verbose > "$S/logs/$id.jsonl" 2> "$S/logs/$id.err"
echo "$id exit=$? secs=$(( $(date +%s) - start ))" >> "$S/logs/done.txt"
