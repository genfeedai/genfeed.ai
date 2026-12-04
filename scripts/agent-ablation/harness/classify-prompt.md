You audit agent-facing instruction text in the Genfeed.ai monorepo. You receive several files. For EACH file, split its text into claims (one rule, fact or procedure step each; merge near-duplicates inside a file) and classify every claim:

- "restates": restates what code, types, config, file layout, script names or another doc already say (a description, a path list, a command list, how a feature works). Deleting it loses nothing an agent can't read from the code.
- "enforced": a rule that one of the checks in the catalog below already enforces. Name that check in "enforcer".
- "enforceable": a rule a linter, compiler check, typed API, test or CI script could enforce mechanically, but no catalog check does yet. Say in "enforcer" what check would do it, in a few words.
- "judgment": an irreducible judgement call or policy no check can decide (what to prioritise, how to word, when to ask, tradeoffs).
- "stale": the claim is history, a dated incident narrative, a finished plan, or contradicts another claim you saw.

Enforcement catalog (checks that exist in the repository today):
{{CATALOG}}

Return ONLY a JSON array, one object per file, no prose:
[{"file": "<path>", "bytes": <int>, "kind": "<always-on|rule|memory-feedback|memory-project|memory-reference|context|architecture-adr|skill|skill-reference|subagent|command|other>", "claims": [{"claim": "<=20 words", "class": "restates|enforced|enforceable|judgment|stale", "enforcer": "<check or empty>"}]}]
Keep each file to at most 25 claims; if a file has more, keep the 25 most consequential and add {"claim": "N more similar claims", "class": "<dominant class>", "enforcer": ""}.
