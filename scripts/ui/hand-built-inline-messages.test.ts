import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import inlineMessages from './hand-built/areas/inline-messages';
import type { HandBuiltSource } from './hand-built/core';

function scan(body: string, file = 'apps/web/src/Example.tsx') {
  const text = `export const A = () => (\n  <>\n${body}\n  </>\n);\n`;
  const source: HandBuiltSource = {
    file,
    sourceFile: ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    ),
    text,
  };
  return inlineMessages
    .scan(source)
    .map((finding) => `${finding.rule}:${finding.line}`);
}

describe('inline messages guard', () => {
  it.each([
    [
      'an error line',
      '<p role="alert" className="text-sm text-destructive">{error}</p>',
    ],
    ['a bare alert', '<p role="alert">{error}</p>'],
    [
      'a muted status',
      '<p role="status" className="text-xs text-muted-foreground">Saving…</p>',
    ],
    ['a live span', '<span role="status">{saved}</span>'],
    [
      'a role picked at runtime',
      "<p role={isError ? 'alert' : 'status'}>{text}</p>",
    ],
    [
      'a warning line without a role',
      '<p className="mt-1 text-warning">{warning}</p>',
    ],
    ['a toned span', '<span className="text-xs text-success">Published</span>'],
    [
      'a tone at reduced opacity',
      '<p className="text-xs text-destructive/70">Failed</p>',
    ],
    [
      'a conditional tone',
      "<span className={cn('text-xs', isOver && 'text-destructive')}>{count}</span>",
    ],
  ])('flags %s', (_name, body) => {
    expect(scan(`    ${body}`)).toEqual(['inline-message-hand-built:3']);
  });

  it.each([
    [
      'the required asterisk',
      '<span className="ml-1 text-destructive">*</span>',
    ],
    [
      'screen-reader copy',
      '<span className="sr-only text-destructive">Error</span>',
    ],
    [
      'a toned pill',
      '<span className="rounded-full bg-success/10 px-2 text-success">Live</span>',
    ],
    ['a hover tone', '<span className="hover:text-destructive">Remove</span>'],
    [
      'an interactive span',
      '<span onClick={remove} className="text-destructive">Remove</span>',
    ],
    [
      'a decorative span',
      '<span aria-hidden="true" className="text-warning">{icon}</span>',
    ],
    [
      'a plain paragraph',
      '<p className="text-sm text-muted-foreground">Hint</p>',
    ],
    ['a div', '<div role="alert" className="text-destructive">{error}</div>'],
    [
      'the shared primitive',
      '<InlineMessage tone="error">{error}</InlineMessage>',
    ],
    [
      'an allowed spot with a reason',
      '// ui-guard-allow:inline-message-hand-built -- tinted metric value\n    <span className="text-success">+12%</span>',
    ],
  ])('allows %s', (_name, body) => {
    expect(scan(`    ${body}`)).toEqual([]);
  });

  it('skips the shared package that defines the primitive', () => {
    expect(
      scan(
        '    <p role="alert">{error}</p>',
        'packages/ui/src/components/Example.tsx',
      ),
    ).toEqual([]);
  });
});
