#!/usr/bin/env bash
# make-rep.sh <task t1|t2> <cond A|B|C> <out>  (golden tree /srv/abl/trees/golden-<task> must exist)
set -euo pipefail
TASK=$1; COND=$2; OUT=$3
MAIN=/home/user/genfeed.ai
INSTR_REF=${INSTR_REF:-claude/project-thread-i750se}
GOLDEN=/srv/abl/trees/golden-$TASK
case $TASK in t1) BASE=5f614fe3^;; t2) BASE=7c88ab54^;; esac
rm -rf "$OUT"; mkdir -p "$OUT"
git -C $MAIN archive "$BASE" | tar -x -C "$OUT"
cd "$OUT"
rm -rf AGENTS.md .agents .claude/agents .claude/commands .claude/rules .claude/memory .codex/agents .codex/memory .codex/skills .cursor CONTEXT.md
git -C $MAIN archive "$INSTR_REF" AGENTS.md .agents .claude/agents .claude/commands .claude/rules .claude/memory .codex/agents .codex/memory .codex/skills .cursor CONTEXT.md | tar -x -C "$OUT"
case $COND in
  A) ;;
  B) rm -rf .agents/skills .claude/agents .claude/commands .codex/agents .codex/skills ;;
  C) rm -rf .agents .claude/agents .claude/commands .claude/rules .claude/memory .codex/agents .codex/memory .codex/skills .cursor CONTEXT.md
     cp /srv/abl/harness/AGENTS.minimal.md AGENTS.md ;;
esac
# installed dependencies and generated clients: hard links to the golden install (identical in every condition)
for d in $(cd "$GOLDEN" && find . -name node_modules -prune -type d -not -path './node_modules/*' | sed 's|^\./||') packages/prisma/generated; do
  mkdir -p "$(dirname "$d")"; cp -al "$GOLDEN/$d" "$d"
done
# what `bun install`'s postinstall does for Claude Code: link .agents/skills into .claude/skills
if [ -d .agents/skills ]; then bash scripts/setup-skills.sh >/dev/null; fi
git init -q -b work
git -c user.name=ablation -c user.email=ablation@localhost add -A
GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z' git -c user.name=ablation -c user.email=ablation@localhost commit -q -m base
test -z "$(git status --porcelain)" || { echo "dirty tree"; git status --porcelain | head; exit 1; }
