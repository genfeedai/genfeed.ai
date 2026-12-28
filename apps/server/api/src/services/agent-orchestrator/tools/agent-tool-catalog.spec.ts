import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURATED_ACTION_CATALOG,
  getToolsForSurface,
  isActionOnSurface,
} from '@genfeedai/actions';

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const EXECUTOR_PATH = resolve(HERE, 'agent-tool-executor.service.ts');
const DISPATCH_ROUTES_PATH = resolve(HERE, 'agent-tool-dispatch.routes.ts');
const WORK_OBJECT_HANDLER_PATH = resolve(HERE, 'agent-work-object.service.ts');
const INSTAGRAM_HANDLER_PATH = resolve(
  HERE,
  'agent-instagram-inspiration-tool-handler.service.ts',
);
const X_ACTIONS_HANDLER_PATH = resolve(
  HERE,
  'agent-x-actions-tool-handler.service.ts',
);
const GENERATION_SETTINGS_HANDLER_PATH = resolve(
  HERE,
  'agent-generation-settings-tool-handler.service.ts',
);
const THREAD_HANDLER_PATH = resolve(
  HERE,
  'agent-thread-tool-handler.service.ts',
);
const STORYBOARD_HANDLER_PATH = resolve(
  HERE,
  'agent-storyboard-tool-handler.service.ts',
);
const AD_VERSIONS_HANDLER_PATH = resolve(
  HERE,
  'agent-ad-versions-tool-handler.service.ts',
);
const LIBRARY_HANDLER_PATH = resolve(
  HERE,
  'agent-library-tool-handler.service.ts',
);
const NEWSLETTER_HANDLER_PATH = resolve(
  HERE,
  'agent-newsletter-tool-handler.service.ts',
);

function collectToolNameCaseMembers(filePath: string): Set<string> {
  const sourceFile = ts.createSourceFile(
    filePath,
    readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const members = new Set<string>();

  const visit = (node: ts.Node): void => {
    if (ts.isCaseClause(node) && ts.isStringLiteral(node.expression)) {
      const statement = node.parent.parent;
      if (
        ts.isSwitchStatement(statement) &&
        ts.isIdentifier(statement.expression) &&
        statement.expression.text === 'toolName'
      ) {
        members.add(node.expression.text);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return members;
}

describe('curated Agent action catalog', () => {
  it('lists exactly the actions reviewed for Agent', () => {
    const expected = CURATED_ACTION_CATALOG.filter((entry) =>
      isActionOnSurface(entry, 'agent'),
    ).map((entry) => entry.name);
    const actual = getToolsForSurface('agent').map((tool) => tool.name);

    expect(actual).toEqual(expected);
  });

  it('maps every Agent action to a concrete execution route', () => {
    const memberNames = new Set([
      ...collectToolNameCaseMembers(EXECUTOR_PATH),
      ...collectToolNameCaseMembers(DISPATCH_ROUTES_PATH),
      ...collectToolNameCaseMembers(WORK_OBJECT_HANDLER_PATH),
      ...collectToolNameCaseMembers(INSTAGRAM_HANDLER_PATH),
      ...collectToolNameCaseMembers(X_ACTIONS_HANDLER_PATH),
      ...collectToolNameCaseMembers(GENERATION_SETTINGS_HANDLER_PATH),
      ...collectToolNameCaseMembers(THREAD_HANDLER_PATH),
      ...collectToolNameCaseMembers(STORYBOARD_HANDLER_PATH),
      ...collectToolNameCaseMembers(AD_VERSIONS_HANDLER_PATH),
      ...collectToolNameCaseMembers(LIBRARY_HANDLER_PATH),
      ...collectToolNameCaseMembers(NEWSLETTER_HANDLER_PATH),
    ]);
    const executorNames = memberNames;
    const missing = getToolsForSurface('agent')
      .map((tool) => tool.name)
      .filter((name) => !executorNames.has(name));

    expect(missing).toEqual([]);
  });
});
