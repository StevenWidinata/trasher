#!/usr/bin/env bash
# Train next to other programs: step aside when memory runs short, go on when there is room.
# Usage: bash train_patient.sh --model ... --name ...
export PYTHONUTF8=1
py=.venv/Scripts/python
while :; do
  $py threads.py
  $py -u train_v2.py "$@" --resume
  code=$?
  [ $code -eq 3 ] || exit $code
done
