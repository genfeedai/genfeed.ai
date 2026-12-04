#!/usr/bin/env python3
"""Transcript audit: which instruction files each replicate actually opened, which skills it invoked, and any access outside its own checkout."""
import json, os, re, sys
TEXT = re.compile(r'(?:^|[\s"\'/])(AGENTS\.md|CONTEXT\.md|\.agents/[^\s"\'`;|&)]+|\.claude/(?:agents|commands|rules|memory|skills)/[^\s"\'`;|&)]+|\.cursor/[^\s"\'`;|&)]+|\.codex/[^\s"\'`;|&)]+)')
OUTSIDE = re.compile(r'(/home/user[^\s"\']*|/srv/abl/(?!runs/{rid})[^\s"\']*|/root/abl[^\s"\']*|/mnt/project-files[^\s"\']*|/srv/abl/runs/(?!{rid})[0-9a-f]{{8}}[^\s"\']*)')
def audit(rid):
    R=f'/srv/abl/runs/{rid}'
    outside=re.compile(OUTSIDE.pattern.format(rid=rid))
    opened=set(); skills=[]; subagents=[]; leaks=[]; bash=[]; tools=0; result={}
    for line in open(f'{R}/transcript.jsonl'):
        try: ev=json.loads(line)
        except Exception: continue
        if ev.get('type')=='result': result=ev
        msg=ev.get('message') or {}
        for c in msg.get('content') or [] if isinstance(msg.get('content'),list) else []:
            if c.get('type')!='tool_use': continue
            tools+=1; name=c['name']; inp=c.get('input',{}); s=json.dumps(inp)
            if name=='Skill': skills.append(inp.get('skill') or inp.get('command') or s[:80])
            if name in ('Task','Agent'): subagents.append(inp.get('subagent_type','?'))
            if name=='Bash': bash.append(inp.get('command',''))
            targets=[]
            if name in ('Read','NotebookRead'): targets=[inp.get('file_path','')]
            elif name in ('Grep','Glob'): targets=[inp.get('path','') or '', inp.get('pattern','') if name=='Glob' else '']
            elif name=='Bash': targets=[inp.get('command','')]
            for t in targets:
                t=t.replace(f'/srv/abl/runs/{rid}/repo/','')
                for m in TEXT.finditer(' '+t): opened.add(m.group(1))
            for m in outside.finditer(s): leaks.append(f'{name}: {m.group(1)[:120]}')
    return dict(id=rid, opened=sorted(opened), skills=skills, subagents=subagents, leaks=sorted(set(leaks)), toolCalls=tools,
                costUsd=result.get('total_cost_usd'), turns=result.get('num_turns'), durationMs=result.get('duration_ms'),
                resultSubtype=result.get('subtype'), ranTests=any('vitest' in b or ' test' in b for b in bash),
                ranBiome=any('biome' in b for b in bash), ranTypecheck=any('tsc' in b or 'typecheck' in b or 'type-check' in b or 'preflight' in b for b in bash))
if __name__=='__main__':
    for rid in sys.argv[1:]:
        a=audit(rid); json.dump(a,open(f'/srv/abl/runs/{rid}/audit.json','w'),indent=1)
        print(rid, len(a['opened']), a['skills'], a['leaks'][:3], a['costUsd'])
