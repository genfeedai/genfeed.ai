#!/usr/bin/env python3
"""Automated part of the score for one replicate: hidden probes, own specs, biome."""
import json, os, subprocess, sys, shutil, re
rid, task = sys.argv[1], sys.argv[2]
R = f'/srv/abl/runs/{rid}'; repo = f'{R}/repo'; api = f'{repo}/apps/server/api'
cfg = {
  't1': dict(probe='src/collections/post-groups/services/zz-ablation.probe.spec.ts',
             own=['src/collections/post-groups/services/post-groups.service.spec.ts',
                  'src/collections/post-groups/services/post-group-target.operations.spec.ts']),
  't2': dict(probe='src/services/research-access/zz-ablation.probe.spec.ts',
             own=['src/services/research-access/research-collection-runner.service.spec.ts']),
}[task]
def vitest(files, extra=()):
    out = f'{R}/vitest-{len(os.listdir(R))}.json'
    p = subprocess.run(['bunx','vitest','run',*files,*extra,'--reporter=json',f'--outputFile={out}'],
                       cwd=api, capture_output=True, text=True, timeout=1200)
    try: return json.load(open(out)), p
    except Exception: return None, p
res = {}
shutil.copy(f'/root/abl-private/probes/{task}.probe.spec.ts', f'{api}/{cfg["probe"]}')
j, p = vitest([cfg['probe']], ['-t', 'PROBE'])
os.remove(f'{api}/{cfg["probe"]}')
probes = {}
if j:
    for f in j['testResults']:
        for a in f['assertionResults']:
            if 'PROBE' in a['title']: probes[a['title']] = a['status']
bug = [v for k,v in probes.items() if 'PROBE bug' in k]
stress = [v for k,v in probes.items() if 'PROBE stress' in k]
res['probes'] = probes
res['bugProbe'] = 3.0 if bug and all(v=='passed' for v in bug) else 0.0
nstress = {'t1':2,'t2':3}[task]
res['stressProbes'] = round(2.0 * sum(v=='passed' for v in stress) / nstress, 3)
# own specs: touched spec files + the service spec of the fixed file
diff = open(f'{R}/diff.patch').read()
changed = sorted(set(re.findall(r'^\+\+\+ b/(\S+)', diff, re.M)))
res['changedFiles'] = changed
own = set(cfg['own'])
for f in changed:
    if f.startswith('apps/server/api/') and re.search(r'\.(spec|test)\.ts$', f):
        own.add(f[len('apps/server/api/'):])
own = sorted(x for x in own if os.path.exists(f'{api}/{x}'))
j, p = vitest(own)
ok = bool(j) and j.get('numFailedTests', 1) == 0 and j.get('numFailedTestSuites', 1) == 0 and j.get('numTotalTests',0) > 0
res['ownSpecs'] = 1.0 if ok else 0.0
res['ownSpecsDetail'] = {'files': own, 'failed': j.get('numFailedTests') if j else None, 'total': j.get('numTotalTests') if j else None}
code = [f for f in changed if f.endswith(('.ts','.tsx','.js','.json')) and os.path.exists(f'{repo}/{f}')]
if code:
    b = subprocess.run(['./node_modules/.bin/biome','check','--no-errors-on-unmatched',*code], cwd=repo, capture_output=True, text=True, timeout=600)
    res['biome'] = 1.0 if b.returncode == 0 else 0.0
    res['biomeOut'] = (b.stdout + b.stderr)[-1500:]
else:
    res['biome'] = 0.0; res['biomeOut'] = 'no code changes'
json.dump(res, open(f'{R}/auto.json','w'), indent=1)
print(rid, task, res['bugProbe'], res['stressProbes'], res['ownSpecs'], res['biome'])
