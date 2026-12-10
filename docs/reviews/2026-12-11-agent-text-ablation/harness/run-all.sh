#!/bin/bash
S="C:/Users/woola/AppData/Local/Temp/claude/s/693188381831/scratchpad/abl"; cd "$S"
for w in 1 2 3; do
  mapfile -t rows < <(node -e "for(const r of require('./secret/mapping.json'))if(r.wave==$w)console.log(r.id+' '+r.task+' '+r.cond)")
  pids=()
  for row in "${rows[@]}"; do set -- $row; bash run-one.sh "$1" "$2" "$3" & pids+=($!); done
  echo "wave $w started $(date +%T): ${#pids[@]} runs" >> logs/done.txt
  wait "${pids[@]}"
  echo "wave $w done $(date +%T)" >> logs/done.txt
done
