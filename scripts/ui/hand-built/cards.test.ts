import { describe, expect, it } from 'vitest';
import { scanSource } from './cards';

function rulesFor(jsx: string): string[] {
  return scanSource(`export const X = () => (${jsx});`).map(
    (violation) => violation.rule,
  );
}

describe('cards guard', () => {
  it.each([
    [
      'hand-built card with a border',
      '<div className="rounded-md border border-border bg-card p-3">x</div>',
    ],
    [
      'hand-built panel without a border',
      '<section className="rounded-lg bg-tertiary p-4">x</section>',
    ],
    [
      'hand-built row with horizontal and vertical padding',
      '<li className="rounded-md bg-muted px-3 py-2">x</li>',
    ],
    [
      'surface classes split across cn() arguments',
      '<div className={cn("rounded-card shadow-border", isOn && "bg-card p-4")}>x</div>',
    ],
    [
      'a border-only panel',
      '<section className="rounded-lg border border-border p-4">x</section>',
    ],
    [
      'a link tile',
      '<Link href="/x" className="rounded-lg border-border bg-card p-3">x</Link>',
    ],
    [
      'a paragraph boxed as a panel',
      '<p className="rounded-md border border-border p-3 text-sm">x</p>',
    ],
  ])('flags %s', (_name, jsx) => {
    expect(rulesFor(jsx)).toEqual(['hand-built-card']);
  });

  it.each([
    ['padding in bodyClassName', '<Card bodyClassName="gap-3 p-4">x</Card>'],
    ['a background in className', '<Card className="bg-background">x</Card>'],
    [
      'a conditional border in className',
      '<Card className={cn(isOn && "border-primary")}>x</Card>',
    ],
    ['typography in bodyClassName', '<Card bodyClassName="text-sm">x</Card>'],
  ])('flags a Card restyle: %s', (_name, jsx) => {
    expect(rulesFor(jsx)).toEqual(['card-restyle']);
  });

  it.each([
    [
      'a Card with props',
      '<Card padding={CardPadding.SM} gap={CardGap.NONE}>x</Card>',
    ],
    [
      'layout classes on Card',
      '<Card className="h-full w-full min-w-0 overflow-hidden" bodyClassName="flex-row items-center justify-between">x</Card>',
    ],
    [
      'a pill',
      '<div className="inline-flex rounded-full bg-muted px-3 py-1">x</div>',
    ],
    [
      'a toolbar chip with tiny padding',
      '<div className="rounded-md bg-background/90 p-0.5">x</div>',
    ],
    [
      'a floating menu',
      '<div className="absolute rounded-md bg-muted px-3 py-2">x</div>',
    ],
    [
      'a button-like tile',
      '<div role="checkbox" className="rounded-md border border-border bg-card px-3 py-2">x</div>',
    ],
    ['a layout wrapper', '<div className="flex flex-col gap-4 p-4">x</div>'],
  ])('allows %s', (_name, jsx) => {
    expect(rulesFor(jsx)).toEqual([]);
  });

  it('honours an allow comment that states a reason', () => {
    const source = `export const X = () => (
      <>
        {/* ui-guard-allow:hand-built-card -- chat bubble, not a card */}
        <div className="rounded-xl bg-muted px-3 py-2 text-sm">x</div>
      </>
    );`;
    expect(scanSource(source)).toEqual([]);
  });

  it('ignores an allow comment without a reason', () => {
    const source = `export const X = () => (
      <>
        {/* ui-guard-allow:hand-built-card */}
        <div className="rounded-xl bg-muted px-3 py-2">x</div>
      </>
    );`;
    expect(scanSource(source).map((violation) => violation.rule)).toEqual([
      'hand-built-card',
    ]);
  });

  it('is not silenced by the design-system color marker', () => {
    const source = `export const X = () => (
      <div className="rounded-md bg-card p-4 shadow-border"> {/* design-system-allow-content-color */}
        x
      </div>
    );`;
    expect(scanSource(source).map((violation) => violation.rule)).toEqual([
      'hand-built-card',
    ]);
  });

  it.each([
    [
      'a label above a big value',
      '<div><p className="text-xs uppercase text-muted-foreground">Views</p><p className="mt-2 text-2xl font-semibold">{views}</p></div>',
    ],
    [
      'a big value above a label',
      '<div><div className="text-2xl font-semibold">{views}</div><p className="text-2xs text-foreground/60">Views</p></div>',
    ],
    [
      'a definition list pair',
      '<div><dt className="text-sm">Views</dt><dd className="text-2xl font-semibold">{views}</dd></div>',
    ],
    [
      'a muted Text label',
      '<div><Text as="p" size="sm" color="muted">Left</Text><p className="text-3xl font-bold">{left}</p></div>',
    ],
    [
      'a value behind a loading ternary',
      '<div>{isLoading ? <Skeleton /> : <div className="text-2xl font-semibold">{views}</div>}<p className="text-2xs uppercase">Views</p></div>',
    ],
  ])('flags a hand-built stat tile: %s', (_name, jsx) => {
    expect(rulesFor(jsx)).toEqual(['hand-built-stat']);
  });

  it.each([
    [
      'a heading next to a caption',
      '<div><h2 className="text-2xl font-semibold">{title}</h2><p className="text-sm text-muted-foreground">x</p></div>',
    ],
    [
      'a big caption without a muted label',
      '<div><span className="text-xs font-medium">Model</span><p className="text-2xl font-semibold">{caption}</p></div>',
    ],
    [
      'a big static string',
      '<div><p className="text-2xl font-semibold">Hello</p><p className="text-sm text-muted-foreground">x</p></div>',
    ],
    [
      'an allowed one-off',
      '<div>{/* ui-guard-allow:hand-built-stat -- balance meter */}<p className="text-3xl font-semibold">{left}</p><p className="text-sm text-muted-foreground">Left</p></div>',
    ],
  ])('allows %s', (_name, jsx) => {
    expect(rulesFor(jsx)).toEqual([]);
  });

  it('skips marketing pages, which own their own display type', () => {
    const source =
      'export const X = () => (<div><p className="text-xs text-muted-foreground">Stars</p><p className="text-3xl font-bold">{stars}</p></div>);';

    expect(scanSource(source, 'apps/marketing/app/page.tsx')).toEqual([]);
  });

  it.each([
    ['a bare border', '<div className="border">x</div>'],
    ['a divider', '<header className="border-b p-4">x</header>'],
    ['a responsive side border', '<aside className="md:border-l">x</aside>'],
    ['a thick border', '<span className="border-2 px-2">x</span>'],
    [
      'a border inside cn() with a non-color variable',
      '<Badge className={cn("border px-2", currentMeta.variant)}>x</Badge>',
    ],
    [
      'a border styled only as dashed',
      '<div className="border border-dashed">x</div>',
    ],
    [
      'a bodyClassName border',
      '<Panel bodyClassName="border-t pt-3">x</Panel>',
    ],
  ])('flags a colorless border: %s', (_name, jsx) => {
    expect(rulesFor(jsx)).toEqual(['colorless-border']);
  });

  it.each([
    ['the border token', '<div className="border-b border-border">x</div>'],
    ['a tinted border', '<span className="border border-current/20">x</span>'],
    ['a hue border', '<span className="border border-primary/20">x</span>'],
    [
      'a transparent border',
      '<div className="border-t border-transparent">x</div>',
    ],
    ['a border reset', '<div className="border-0">x</div>'],
    ['a table collapse', '<table className="border-collapse">x</table>'],
    ['a side color', '<div className="border-l-2 border-l-primary">x</div>'],
    [
      'a color set in style',
      '<div className="border" style={{ borderColor: color }}>x</div>',
    ],
    [
      'a color from a border expression',
      '<div className={cn("border", getStatusBorderColor(status))}>x</div>',
    ],
    [
      'an allowed one-off',
      '<div>{/* ui-guard-allow:colorless-border -- currentColor ring */}<span className="border-2">x</span></div>',
    ],
  ])('allows %s', (_name, jsx) => {
    expect(rulesFor(jsx)).toEqual([]);
  });
});
