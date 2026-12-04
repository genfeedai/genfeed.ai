#!/usr/bin/env python3
"""Step 1: classify every claim in the agent-facing text, in batches, with a model that has no tools."""
import json, os, subprocess, sys, concurrent.futures as cf
ROOT='/home/user/genfeed.ai'
files=subprocess.run(['git','ls-files','AGENTS.md','.agents','.claude/agents','.claude/commands','.cursor','.codex/agents','CONTEXT.md'],cwd=ROOT,capture_output=True,text=True).stdout.split()
files=[f for f in files if f.endswith(('.md','.mdc','.toml'))]
catalog=open('/srv/abl/harness/enforcement-catalog.md').read()
batches=[];cur=[];size=0
for f in files:
    b=os.path.getsize(f'{ROOT}/{f}')
    if cur and size+b>70000: batches.append(cur);cur=[];size=0
    cur.append(f);size+=b
if cur: batches.append(cur)
SYS=open('/srv/abl/harness/classify-prompt.md').read().replace('{{CATALOG}}',catalog)
def run(i,batch):
    out=f'/srv/abl/classify/batch-{i:03d}.json'
    if os.path.exists(out): return i,'cached'
    body='\n\n'.join(f'<file path="{f}" bytes="{os.path.getsize(f"{ROOT}/{f}")}">\n{open(f"{ROOT}/{f}").read()}\n</file>' for f in batch)
    p=subprocess.run(['/srv/abl/harness/cleanenv.sh','claude','-p','--model','claude-fable-5-2','--tools','','--system-prompt',SYS,'--output-format','json','--no-session-persistence'],
                     input=body,capture_output=True,text=True,cwd='/srv/x',timeout=1800)
    try:
        r=json.loads(p.stdout); txt=r['result']; cost=r.get('total_cost_usd')
        s=txt[txt.index('['):txt.rindex(']')+1]; data=json.loads(s)
        json.dump({'files':batch,'cost':cost,'items':data},open(out,'w'),indent=1)
        return i,'ok'
    except Exception as e:
        open(out+'.err','w').write(p.stdout[-5000:]+p.stderr[-2000:]); return i,f'err {e}'
print(len(files),'files',len(batches),'batches',flush=True)
with cf.ThreadPoolExecutor(4) as ex:
    for i,s in ex.map(lambda a: run(*a), enumerate(batches)): print(i,s,flush=True)
