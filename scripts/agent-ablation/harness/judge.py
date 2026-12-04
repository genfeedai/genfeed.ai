#!/usr/bin/env python3
import json, os, subprocess, sys, secrets, random, concurrent.futures as cf
SYS=open('/srv/abl/harness/judge-prompt.md').read()
rows=json.load(open('/root/abl-assignments.json'))
random.shuffle(rows)
def judge(r):
    R=f"/srv/abl/runs/{r['id']}"; out=f'{R}/judge.json'
    if os.path.exists(out): return r['id'],'cached'
    diff=open(f'{R}/diff.patch').read()
    label=secrets.token_hex(3)
    body=f"Candidate {label}\n\n<issue>\n{open('/srv/abl/harness/'+r['task']+'.md').read()}\n</issue>\n\n<diff>\n{diff[:120000] or '(empty diff)'}\n</diff>"
    p=subprocess.run(['/srv/abl/harness/cleanenv.sh','claude','-p','--model','claude-fable-5-2','--tools','','--system-prompt',SYS,'--output-format','json','--no-session-persistence'],input=body,capture_output=True,text=True,cwd='/srv/x',timeout=1200)
    try:
        t=json.loads(p.stdout)['result']; j=json.loads(t[t.index('{'):t.rindex('}')+1]); j['label']=label
        json.dump(j,open(out,'w'),indent=1); return r['id'],'ok'
    except Exception as e:
        open(out+'.err','w').write(p.stdout[-3000:]+p.stderr[-2000:]); return r['id'],f'err {e}'
ids=set(sys.argv[1:])
todo=[r for r in rows if (not ids or r['id'] in ids) and os.path.exists(f"/srv/abl/runs/{r['id']}/status")]
with cf.ThreadPoolExecutor(4) as ex:
    for i,s in ex.map(judge,todo): print(i,s,flush=True)
