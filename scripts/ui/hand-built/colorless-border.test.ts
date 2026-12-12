import { describe, expect, it } from 'vitest';
import {
  isColorName,
  parseSelfColoredClasses,
  scanColorlessBorderSource,
} from './colorless-border';

const SELF_COLORED = parseSelfColoredClasses(`
.gen-shell-panel,
.gen-shell-control {
  border: 1px solid hsl(var(--border));
}
.gen-shell-surface { border: none; }
@utility outline-media {
  outline: 1px solid rgb(0 0 0 / 0.1);
}
`);

function linesFor(source: string, file = 'sample.tsx'): number[] {
  return scanColorlessBorderSource(source, file, SELF_COLORED).map(
    (finding) => finding.line,
  );
}

function flags(jsx: string): boolean {
  return linesFor(`export const X = () => (${jsx});`).length > 0;
}

describe('colorless-border guard', () => {
  it.each([
    ['a bare border', '<div className="border">x</div>'],
    ['a divider', '<header className="border-b p-4">x</header>'],
    ['a responsive side border', '<aside className="md:border-l">x</aside>'],
    ['a thick border', '<span className="border-2 px-2">x</span>'],
    ['an arbitrary width', '<span className="border-[1.5px]">x</span>'],
    [
      'a border with a non-color variable',
      '<Badge className={cn("border px-2", currentMeta.variant)}>x</Badge>',
    ],
    [
      'a border styled as dashed',
      '<div className="border border-dashed">x</div>',
    ],
    [
      'a bodyClassName border',
      '<Panel bodyClassName="border-t pt-3">x</Panel>',
    ],
    [
      'a hover-only color',
      '<div className="border hover:border-primary">x</div>',
    ],
    [
      'a dark-only color',
      '<div className="border dark:border-white/10">x</div>',
    ],
    [
      'a color only on one branch',
      '<div className={cn("border", isActive && "border-primary")}>x</div>',
    ],
    [
      'a color only in a ternary branch',
      '<div className={isActive ? "border border-primary" : "border"}>x</div>',
    ],
    [
      'a color on another side',
      '<div className="border-l border-t-border">x</div>',
    ],
    ['a divide without color', '<ul className="divide-y">x</ul>'],
    ['a ring without color', '<div className="ring-1">x</div>'],
    [
      'a focus ring without color',
      '<div className="focus-visible:ring-2">x</div>',
    ],
    ['an inset ring without color', '<div className="inset-ring">x</div>'],
    ['an outline without color', '<div className="focus:outline-2">x</div>'],
    [
      'a style color that does not reach the slot',
      '<Panel bodyClassName="border" style={{ borderColor: c }}>x</Panel>',
    ],
    [
      'a color only in a background style',
      '<div className="border" style={{ background: bg }}>x</div>',
    ],
    [
      'a classNames slot',
      '<Popover classNames={{ content: "border p-2" }}>x</Popover>',
    ],
    [
      'a passed-through className',
      '<div className={cn("rounded-md border", className)}>x</div>',
    ],
  ])('flags %s', (_name, jsx) => {
    expect(flags(jsx)).toBe(true);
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
    ['an axis color', '<div className="border-x border-x-border">x</div>'],
    [
      'a responsive width under a base color',
      '<div className="border-border md:border-l">x</div>',
    ],
    [
      'a hover width under a base color',
      '<div className="border-border hover:border">x</div>',
    ],
    [
      'an arbitrary color',
      '<div className="border border-[var(--tone)]">x</div>',
    ],
    ['a css variable color', '<div className="border border-(--tone)">x</div>'],
    [
      'an arbitrary property color',
      '<div className="border [border-color:var(--x)]">x</div>',
    ],
    [
      'a color in style',
      '<div className="border" style={{ borderColor: color }}>x</div>',
    ],
    [
      'a color from a named expression',
      '<div className={cn("border", getStatusBorderColor(status))}>x</div>',
    ],
    [
      'a color from a tone map',
      '<div className={cn("border", TONE_CLASSES[tone])}>x</div>',
    ],
    [
      'a color on both branches',
      '<div className={cn("border", isActive ? "border-primary" : "border-border")}>x</div>',
    ],
    ['a colored divide', '<ul className="divide-y divide-border">x</ul>'],
    ['a ring reset', '<div className="ring-0">x</div>'],
    ['a ring offset', '<div className="ring-offset-2">x</div>'],
    [
      'a colored ring',
      '<div className="focus-visible:ring-2 focus-visible:ring-ring">x</div>',
    ],
    [
      'a colored ring with a base color',
      '<div className="ring-border hover:ring-1">x</div>',
    ],
    [
      'an outline reset',
      '<div className="outline-none focus:outline-hidden">x</div>',
    ],
    ['an outline offset', '<div className="outline-offset-2">x</div>'],
    ['the media outline', '<img className="outline-media" />'],
    [
      'a self-colored shell class',
      '<div className="gen-shell-control border-t">x</div>',
    ],
    [
      'a ring with a ring color style',
      '<div className="ring-1" style={{ "--tw-ring-color": c }}>x</div>',
    ],
    [
      'an allowed one-off',
      '<div>{/* ui-guard-allow:colorless-border -- currentColor ring */}<span className="border-2">x</span></div>',
    ],
  ])('allows %s', (_name, jsx) => {
    expect(flags(jsx)).toBe(false);
  });

  it('ignores an allow comment without a reason', () => {
    expect(
      flags(
        '<div>{/* ui-guard-allow:colorless-border */}<span className="border-2">x</span></div>',
      ),
    ).toBe(true);
  });

  it('reads same-file constants and maps', () => {
    const source = `
const BASE = 'rounded-md border';
const TONES = { info: 'bg-info', danger: 'bg-danger' } as const;
export const X = ({ tone }) => <div className={cn(BASE, TONES[tone])}>x</div>;
`;
    expect(linesFor(source)).toEqual([4]);
  });

  it('reads same-file maps that do carry the color', () => {
    const source = `
const TONES = { info: 'border-info/20', danger: 'border-danger/20' } as const;
export const X = ({ tone }) => <div className={cn('border', TONES[tone])}>x</div>;
`;
    expect(linesFor(source)).toEqual([]);
  });

  it('flags a radius-and-border constant passed to a class prop', () => {
    const source = `
const radius = 'rounded-lg border-2';
export const X = () => <div className={radius}>x</div>;
`;
    expect(linesFor(source)).toEqual([3]);
  });

  it('reads the return values of same-file helpers', () => {
    const source = `
function tileClass(isActive: boolean) {
  if (isActive) return 'border border-primary';
  return 'border';
}
export const X = ({ isActive }) => <div className={tileClass(isActive)}>x</div>;
`;
    expect(linesFor(source)).toEqual([6]);
  });

  it('checks class constants in .ts files', () => {
    const source = `
export const SWITCHER_TRIGGER_CLASS = 'rounded-r-md border-l px-2';
export const SWITCHER_OK_CLASS = 'rounded-r-md border-l border-border px-2';
`;
    expect(linesFor(source, 'switcher.classes.ts')).toEqual([2]);
  });

  it('checks cva definitions', () => {
    const source = `
export const alertVariants = cva('rounded-lg border p-4', {
  variants: {
    variant: {
      default: 'bg-card',
      destructive: 'border-destructive/50 text-destructive',
    },
  },
  defaultVariants: { variant: 'default' },
});
`;
    expect(linesFor(source, 'alert.tsx')).toEqual([2]);
  });

  it('passes cva definitions whose every variant sets the color', () => {
    const source = `
export const alertVariants = cva('rounded-lg border p-4', {
  variants: {
    variant: {
      default: 'border-border bg-card',
      destructive: 'border-destructive/50 text-destructive',
    },
  },
  defaultVariants: { variant: 'default' },
});
`;
    expect(linesFor(source, 'alert.tsx')).toEqual([]);
  });

  it('checks a class string once, where an attribute reads it', () => {
    const source = `
const triggerClass = cn('border', 'px-2');
export const X = () => <div className={triggerClass}>x</div>;
`;
    expect(linesFor(source)).toEqual([3]);
  });

  it('checks class helper calls outside JSX', () => {
    const source = `
export function rowClass() {
  return cn('border-b px-2', 'py-1');
}
`;
    expect(linesFor(source, 'row.ts')).toEqual([3]);
  });

  it('honours an allow marker above a constant', () => {
    const source = `
// ui-guard-allow:colorless-border -- the parent sets border-color for the group
export const CELL_CLASS = 'border-l px-2';
`;
    expect(linesFor(source, 'cell.ts')).toEqual([]);
  });
});

describe('isColorName', () => {
  it.each([
    ['«getStatusBorderColor(status)»', true],
    ['«TONE_CLASSES[tone]»', true],
    ['«accentClass»', true],
    ['«meta?.tone»', true],
    ['«ringClassName»', true],
    ['«className»', false],
    ['«currentMeta.variant»', false],
    ['«styles.root»', false],
  ])('%s → %s', (placeholder, expected) => {
    expect(isColorName(placeholder)).toBe(expected);
  });
});

describe('parseSelfColoredClasses', () => {
  it('keeps classes that set a border or outline color', () => {
    expect([...SELF_COLORED.keys()].sort()).toEqual([
      'gen-shell-control',
      'gen-shell-panel',
      'outline-media',
    ]);
  });
});
