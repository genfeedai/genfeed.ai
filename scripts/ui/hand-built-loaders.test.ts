import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import definitionList from './hand-built/areas/definition-list';
import fieldControls from './hand-built/areas/field-controls';
import loading from './hand-built/areas/loading';
import metric from './hand-built/areas/metric';
import table from './hand-built/areas/table';
import type { HandBuiltArea, HandBuiltSource } from './hand-built/core';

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

describe('metric guard', () => {
  it('flags a restyled MetricCard but not layout classes', () => {
    const header =
      "import MetricCard from '@ui/card/metric-card/MetricCard';\n";
    expect(
      scan(
        metric,
        `${header}export const A = () => <MetricCard className="p-6 text-3xl" label="a" value="1" />;`,
      ),
    ).toEqual(['metric-card-restyle']);
    expect(
      scan(
        metric,
        `${header}export const A = () => <MetricCard className="w-full" label="a" value="1" />;`,
      ),
    ).toEqual([]);
  });
});

describe('metric guard, alternate path and looked-up tone', () => {
  it('flags a restyle imported through the components path', () => {
    expect(
      scan(
        metric,
        'import MetricCard from \'@ui/components/card/metric-card/MetricCard\';\nexport const A = () => <MetricCard className="p-6" label="a" value="1" />;',
      ),
    ).toEqual(['metric-card-restyle']);
  });

  it('flags a className read from a looked-up tone', () => {
    expect(
      scan(
        metric,
        'import MetricCard from \'@ui/card/metric-card/MetricCard\';\nexport const A = ({ status }) => <MetricCard className={status.color} label="a" value="1" />;',
      ),
    ).toEqual(['metric-card-restyle']);
  });
});

describe('metric guard, class constants in lexical scope', () => {
  const header = "import MetricCard from '@ui/card/metric-card/MetricCard';\n";

  it.each([
    [
      'a function-local padding constant',
      'export function A() {\n  const padded = "p-6";\n  return <MetricCard className={padded} label="a" value="1" />;\n}',
      ['metric-card-restyle'],
    ],
    [
      'a constant local to an arrow body',
      'export const A = () => {\n  const tile = cn("rounded-xl", "bg-muted");\n  return <MetricCard className={tile} label="a" value="1" />;\n};',
      ['metric-card-restyle'],
    ],
    [
      'a module-level padding constant',
      'const padded = "p-6";\nexport const A = () => <MetricCard className={padded} label="a" value="1" />;',
      ['metric-card-restyle'],
    ],
    [
      'a function-local layout constant',
      'export function A() {\n  const wide = "w-full col-span-2";\n  return <MetricCard className={wide} label="a" value="1" />;\n}',
      [],
    ],
    [
      'a local layout constant shadowing a module padding one',
      'const tile = "p-6";\nexport function A() {\n  const tile = "w-full";\n  return <MetricCard className={tile} label="a" value="1" />;\n}',
      [],
    ],
    [
      'a padding constant in another function',
      'function B() {\n  const tile = "p-6";\n  return tile;\n}\nexport function A({ tile }) {\n  return <MetricCard className={tile} label="a" value="1" />;\n}',
      [],
    ],
    [
      'a layout constant beside a padding one of the same name elsewhere',
      'function B() {\n  const tile = "p-6";\n  return tile;\n}\nexport function A() {\n  const tile = "w-full";\n  return <MetricCard className={tile} label="a" value="1" />;\n}',
      [],
    ],
  ])('with %s', (_label, body, expected) => {
    expect(scan(metric, `${header}${body}`)).toEqual(expected);
  });
});

describe('table guard', () => {
  it('flags padding and typography on cells', () => {
    expect(
      scan(
        table,
        'import { TableCell } from \'@ui/primitives/table\';\nexport const A = () => <TableCell className="px-4 py-3 font-semibold">x</TableCell>;',
      ),
    ).toEqual(['table-restyle']);
  });

  it('allows alignment and tone props', () => {
    expect(
      scan(
        table,
        'import { TableCell } from \'@ui/primitives/table\';\nexport const A = () => <TableCell align="center" tone="muted">x</TableCell>;',
      ),
    ).toEqual([]);
  });
});

describe('definition-list guard', () => {
  it('flags a dl with a fixed first column', () => {
    expect(
      scan(
        definitionList,
        'export const A = () => <dl className="grid grid-cols-[auto_1fr] gap-3"><dt>a</dt><dd>b</dd></dl>;',
      ),
    ).toEqual(['definition-list-hand-built']);
  });

  it('flags a row with a term and a fixed-width column', () => {
    expect(
      scan(
        definitionList,
        'export const A = () => <div className="grid sm:grid-cols-[9rem_1fr]"><dt>a</dt><dd>b</dd></div>;',
      ),
    ).toEqual(['definition-list-hand-built']);
  });

  it('allows a grid without terms', () => {
    expect(
      scan(
        definitionList,
        'export const A = () => <ul className="grid grid-cols-[7rem_1fr]"><li>a</li></ul>;',
      ),
    ).toEqual([]);
  });
});

describe('loading guard', () => {
  it('flags hand-built pulses and spinners', () => {
    expect(
      scan(
        loading,
        'export const A = () => <div className="h-4 animate-pulse bg-muted" />;',
      ),
    ).toEqual(['loading-pulse-hand-built']);
    expect(
      scan(
        loading,
        'export const A = () => <Icon className="size-4 animate-spin" />;',
      ),
    ).toEqual(['loading-spinner']);
  });

  it('stays out of the shared package', () => {
    expect(
      scan(
        loading,
        'export const A = () => <div className="animate-pulse" />;',
        'packages/ui/src/primitives/skeleton.tsx',
      ),
    ).toEqual([]);
  });
});

describe('field control guard', () => {
  const header = [
    "import { Input } from '@ui/primitives/input';",
    "import { SelectTrigger } from '@genfeedai/ui/primitives/select';",
    "import { Textarea } from '@ui/primitives/textarea';",
    '',
  ].join('\n');
  const rulesFor = (element: string) =>
    scan(fieldControls, `${header}export const A = () => ${element};`);

  it.each([
    ['<SelectTrigger className="h-8" />', 'select-trigger-restyle'],
    ['<SelectTrigger className="rounded" />', 'select-trigger-restyle'],
    ['<Input className="border-0 bg-transparent" />', 'input-restyle'],
    ['<Input className="shadow-border" />', 'input-restyle'],
    ['<Input className="text-xs" />', 'input-restyle'],
    ['<Textarea className="bg-transparent" />', 'textarea-restyle'],
  ])('flags a restyle: %s', (element, rule) => {
    expect(rulesFor(element)).toEqual([rule]);
  });

  it.each([
    '<SelectTrigger className="w-32 px-2" size="sm" />',
    '<Input className="h-full w-full pr-28 font-mono uppercase" />',
    '<Textarea className="min-h-24 resize-none font-mono" />',
    '<Input size="sm" variant="bare" />',
  ])('leaves layout, padding and font on the caller: %s', (element) => {
    expect(rulesFor(element)).toEqual([]);
  });

  it.each([
    ['input.form', 'FormInput', 'input-restyle'],
    ['input-group.form', 'FormInputGroupInput', 'input-restyle'],
    ['textarea.form', 'FormTextarea', 'textarea-restyle'],
  ])('flags a restyle of the %s wrapper', (module, component, rule) => {
    expect(
      scan(
        fieldControls,
        `import { ${component} } from '@ui/primitives/${module}';\nexport const A = () => <${component} className="rounded-none" />;`,
      ),
    ).toEqual([rule]);
  });

  it('flags a restyle through a barrel import and a named class', () => {
    expect(
      scan(
        fieldControls,
        "import { Input } from '@genfeedai/ui';\nconst shell = 'rounded-none border';\nexport const A = () => <Input className={shell} />;",
      ),
    ).toEqual(['input-restyle']);
  });
});
