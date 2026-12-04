#!/usr/bin/env bash
python3 -c "
import json
for r in json.load(open('/root/abl-assignments.json')): print(r['id'], r['task'], r['cond'])
" | xargs -P 6 -L 1 /srv/abl/harness/run-rep.sh
echo ALLDONE > /srv/abl/runs/ALLDONE
