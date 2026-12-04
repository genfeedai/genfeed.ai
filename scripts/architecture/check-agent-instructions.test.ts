import { describe, expect, it } from 'vitest';
import {
  ABLATION_MEDIANS,
  auditRepository,
  backtickRepoPaths,
  filesImportingUiSdkWebCss,
  findForbiddenSchemaFields,
  keptConditions,
  mentionedScripts,
  PRUNE_RULE,
  repositoryRoot,
  trackedPrunedPaths,
} from './check-agent-instructions';

describe('agent instruction prune rule', () => {
  it('states the registered margin', () => {
    expect(PRUNE_RULE).toContain('median');
    expect(PRUNE_RULE).toContain('at least 2 points');
    expect(PRUNE_RULE).toContain('smaller set');
  });

  it('keeps a larger set only when it wins by the margin', () => {
    expect(keptConditions({ A: 19, B: 19, C: 20 })).toEqual(['C']);
    expect(keptConditions({ A: 19, B: 18, C: 17 })).toEqual(['C']);
    expect(keptConditions({ A: 15, B: 16, C: 14 })).toEqual(['B', 'C']);
    expect(keptConditions({ A: 18, B: 16, C: 16 })).toEqual(['A', 'B', 'C']);
  });

  it('matches the recorded result', () => {
    expect(keptConditions(ABLATION_MEDIANS)).toEqual(['C']);
  });

  it('finds a pruned path a tracked file brings back', () => {
    expect(
      trackedPrunedPaths([
        '.agents/memory/MEMORY.md',
        '.claude/memory',
        '.claude/settings.json',
        'CLAUDE.md',
        'docs/architecture/ADR-DEPLOYMENT-MODES.md',
      ]),
    ).toEqual(['.agents', '.claude/memory', 'CLAUDE.md']);
  });
});

describe('agent instruction extractors', () => {
  it('ignores a script an instruction forbids', () => {
    expect(
      mentionedScripts('bun run preflight\nNever `bun run build`\n`dev:debug`'),
    ).toEqual(['dev:debug', 'preflight']);
  });

  it('keeps real repo paths and drops globs and placeholders', () => {
    expect(
      backtickRepoPaths(
        '`scripts/dev/portless-env.ts` `packages/*` `apps/server/<app>/x.ts`',
      ),
    ).toEqual(['scripts/dev/portless-env.ts']);
  });

  it('flags a soft-delete column and ignores a comment', () => {
    expect(
      findForbiddenSchemaFields(
        'model User {\n  deletedAt DateTime?\n  // authProviderId String\n}\n',
      ),
    ).toEqual(['deletedAt']);
  });

  it('flags a ui-sdk stylesheet import and ignores a comment that forbids it', () => {
    expect(
      filesImportingUiSdkWebCss(
        new Map([
          ['apps/web/src/app.css', '@import "@ui-sdk/core/web.css";'],
          ['apps/web/src/main.ts', "import '@ui-sdk/core/web.css';"],
          [
            'apps/web/app/styles.css',
            '/* `@ui-sdk/core/web.css` is not imported */\n@layer ui-sdk;',
          ],
          [
            'scripts/architecture/check-agent-instructions.ts',
            "return code.includes('@ui-sdk/core/web.css');",
          ],
          ['AGENTS.md', 'Do not import `@ui-sdk/core/web.css`.'],
        ]),
      ),
    ).toEqual(['apps/web/src/app.css', 'apps/web/src/main.ts']);
  });
});

describe('repository agent instructions', () => {
  it('holds on this repository', () => {
    const audit = auditRepository(repositoryRoot());

    expect(audit.violations).toEqual([]);
    expect(audit.alwaysOnBytes).toBeGreaterThan(0);
  });
});
