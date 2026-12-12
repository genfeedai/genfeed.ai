import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import colorSwatch from './areas/color-swatch';
import iconTile from './areas/icon-tile';
import spinner from './areas/spinner';
import type { HandBuiltArea, HandBuiltSource } from './core';

function scan(area: HandBuiltArea, text: string, file = 'apps/web/src/A.tsx') {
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
  return area.scan(source).map((finding) => finding.rule);
}

const jsx = (markup: string) => `export const A = () => ${markup};`;

describe('spinner guard', () => {
  const header = "import Spinner from '@ui/primitives/spinner';\n";

  it('flags a size or colour override', () => {
    expect(
      scan(spinner, header + jsx('<Spinner className="size-8" />')),
    ).toEqual(['spinner-restyle']);
    expect(
      scan(spinner, header + jsx('<Spinner className="text-primary" />')),
    ).toEqual(['spinner-restyle']);
  });

  it('allows the props and layout classes', () => {
    expect(
      scan(
        spinner,
        header +
          jsx('<Spinner className="mx-auto" size={size} tone="primary" />'),
      ),
    ).toEqual([]);
  });
});

describe('icon tile guard', () => {
  const tile =
    'flex shrink-0 items-center justify-center rounded-md bg-primary/10';

  it.each(['size-10', 'h-10 w-10'])('flags a tinted %s box', (size) => {
    expect(
      scan(iconTile, jsx(`<div className="${tile} ${size}">{icon}</div>`)),
    ).toEqual(['icon-tile-hand-built']);
  });

  it('ignores thumbnails, untinted boxes and packages/ui', () => {
    expect(
      scan(
        iconTile,
        jsx(`<div className="${tile} size-10 overflow-hidden" />`),
      ),
    ).toEqual([]);
    expect(
      scan(
        iconTile,
        jsx('<div className="flex size-10 items-center justify-center" />'),
      ),
    ).toEqual([]);
    expect(
      scan(
        iconTile,
        jsx(`<div className="${tile} size-10" />`),
        'packages/ui/src/A.tsx',
      ),
    ).toEqual([]);
  });
});

describe('color swatch guard', () => {
  const style = 'style={{ backgroundColor: color }}';

  it.each(['span', 'div'])('flags a small filled %s', (tag) => {
    expect(
      scan(
        colorSwatch,
        jsx(`<${tag} className="size-3 rounded-full" ${style} />`),
      ),
    ).toEqual(['color-swatch-hand-built']);
  });

  it('ignores large boxes, unfilled dots and packages/ui', () => {
    expect(
      scan(colorSwatch, jsx(`<div className="size-12 rounded-md" ${style} />`)),
    ).toEqual([]);
    expect(
      scan(colorSwatch, jsx('<span className="size-3 rounded-full" />')),
    ).toEqual([]);
    expect(
      scan(
        colorSwatch,
        jsx(`<span className="size-3 rounded-full" ${style} />`),
        'packages/ui/src/A.tsx',
      ),
    ).toEqual([]);
  });
});
