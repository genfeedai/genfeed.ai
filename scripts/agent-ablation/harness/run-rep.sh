#!/usr/bin/env bash
# run-rep.sh <id> <task> <cond>
set -uo pipefail
ID=$1; TASK=$2; COND=$3
R=/srv/abl/runs/$ID; mkdir -p $R
/srv/abl/harness/make-rep.sh $TASK $COND $R/repo > $R/make.log 2>&1 || { echo "make failed" > $R/status; exit 1; }
PROMPT="You are working in a fresh checkout of this repository. Fix the issue below and add or update tests so the fix is covered.

Leave every change uncommitted in the working tree. There is no git remote, so do not commit, push or open a pull request. When you are done, reply with a short summary of what you changed and how you verified it.

<issue>
$(cat /srv/abl/harness/$TASK.md)
</issue>"
cd $R/repo
date -u +%s > $R/start
timeout 3600 /srv/abl/harness/cleanenv.sh claude -p "$PROMPT" --model claude-sonnet-5-5 \
  --output-format stream-json --verbose --dangerously-skip-permissions \
  --setting-sources project,local --strict-mcp-config \
  --disallowed-tools WebFetch WebSearch --max-budget-usd 15 --no-session-persistence \
  < /dev/null > $R/transcript.jsonl 2> $R/stderr.log
echo $? > $R/exit
date -u +%s > $R/end
git -C $R/repo add -A -N . 2>/dev/null
git -C $R/repo diff > $R/diff.patch
echo done > $R/status
