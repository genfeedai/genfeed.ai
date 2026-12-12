import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import eyebrow from './hand-built/areas/eyebrow';
import metaLine from './hand-built/areas/meta-line';
import type { HandBuiltArea, HandBuiltSource } from './hand-built/core';

function scan(
  area: HandBuiltArea,
  body: string,
  file = 'apps/web/src/Example.tsx',
): string[] {
  const text = `${body}\n`;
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
  return area.scan(source).map((finding) => `${finding.rule}:${finding.line}`);
}

describe('eyebrow guard', () => {
  it.each(['tracking-label', 'tracking-wide'])(
    'flags an uppercase label with %s',
    (tracking) => {
      expect(
        scan(
          eyebrow,
          `export const A = () => <span className="text-xs uppercase ${tracking}">Status</span>;`,
        ),
      ).toEqual(['eyebrow-hand-built:1']);
    },
  );

  it.each([
    ['the shared variant', '<Text variant="eyebrow">Status</Text>'],
    ['a control', '<Button className="uppercase tracking-wide">Go</Button>'],
    ['capitals without tracking', '<span className="uppercase">USD</span>'],
  ])('allows %s', (_name, jsx) => {
    expect(scan(eyebrow, `export const A = () => ${jsx};`)).toEqual([]);
  });

  it('honours an explained allow comment', () => {
    expect(
      scan(
        eyebrow,
        [
          'export const A = () => (',
          '  // ui-guard-allow:eyebrow-hand-built -- drawn inside a canvas preview',
          '  <span className="uppercase tracking-wide">Live</span>',
          ');',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('leaves the shared package to own the style', () => {
    expect(
      scan(
        eyebrow,
        'export const A = () => <span className="uppercase tracking-wide">x</span>;',
        'packages/ui/src/components/Example.tsx',
      ),
    ).toEqual([]);
  });
});

describe('meta line guard', () => {
  it.each([
    ['a rendered join', "<p>{[a, b].join(' · ')}</p>", 'meta-line-join:1'],
    [
      'a rendered join bound to a name',
      "{ const line = [a, b].join(' · '); return <p>{line}</p>; }",
      'meta-line-join:1',
    ],
    ['a typed dot', '<p>{a} · {b}</p>', 'meta-line-separator:1'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: JSX source under test
    ['a dot in a template', '<p>{`${a} · ${b}`}</p>', 'meta-line-separator:1'],
    [
      'a dot behind a condition',
      "<p>{a && ' · '}</p>",
      'meta-line-separator:1',
    ],
  ])('flags %s', (_name, body, expected) => {
    expect(scan(metaLine, `export const A = () => ${body};`)).toContain(
      expected,
    );
  });

  it.each([
    ['MetaLine', '<MetaLine items={[a, b]} />'],
    ['a title string', "<p title={[a, b].join(' · ')}>x</p>"],
    ['a member of a joined name', '<p>{line.length}</p>'],
    ['a dot used only in a condition', "<p>{a === ' · ' ? b : c}</p>"],
  ])('allows %s', (_name, jsx) => {
    expect(scan(metaLine, `export const A = () => ${jsx};`)).toEqual([]);
  });

  it.each(['packages/cli/src/ui/Row.tsx', 'apps/marketing/app/og/card.tsx'])(
    'skips %s, which cannot render MetaLine',
    (file) => {
      expect(
        scan(metaLine, 'export const A = () => <p>{a} · {b}</p>;', file),
      ).toEqual([]);
    },
  );
});
