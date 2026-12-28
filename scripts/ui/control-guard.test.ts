import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type ControlGuardCategory,
  detectViolations,
  runControlGuard,
} from './control-guard';

let rootDir = '';
let originalCwd = '';

beforeEach(() => {
  originalCwd = process.cwd();
  rootDir = mkdtempSync(path.join(tmpdir(), 'control-guard-'));
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(rootDir, { force: true, recursive: true });
});

function write(relativePath: string, content: string): string {
  const filePath = path.join(rootDir, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
  return relativePath;
}

function categoriesFor(relativePath: string): ControlGuardCategory[] {
  return detectViolations([relativePath], rootDir).map((v) => v.category);
}

describe('control-guard detection', () => {
  it('reports the raw-media category and offending file through the CLI', () => {
    const file = write(
      'apps/web/RawVideo.tsx',
      'export default function RawVideo(){return <video src="/clip.mp4" />;}',
    );
    const result = spawnSync(
      'bun',
      [fileURLToPath(new URL('./control-guard.ts', import.meta.url)), file],
      { cwd: rootDir, encoding: 'utf8' },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('raw-media (required): 1 violation(s).');
    expect(result.stderr).toContain(`${file}:1`);
    expect(result.stderr).toContain('shared media');
  });

  it.each(['canvas/NodeSearch', 'nodes/input/Prompt', 'ui/input'])(
    'requires shared controls throughout workflow UI (%s)',
    (surface) => {
      const file = write(
        `packages/workflows/src/ui/${surface}.tsx`,
        'export function Control(){return <div><button>Run</button><input /><textarea /></div>;}',
      );
      expect(
        detectViolations([file], rootDir).filter(
          (violation) =>
            violation.category === 'raw-html' &&
            violation.severity === 'required',
        ),
      ).toHaveLength(3);
    },
  );

  it('flags raw <button> in app code as advisory', () => {
    const file = write(
      'apps/web/page.tsx',
      'export default function P(){return <button>Go</button>;}',
    );
    const violations = detectViolations([file], rootDir);
    const button = violations.find((v) => v.category === 'raw-button');
    expect(button).toBeDefined();
    expect(button?.severity).toBe('advisory');
    expect(button?.file).toBe('apps/web/page.tsx');
  });

  it('flags button-like styled anchors as advisory', () => {
    const file = write(
      'apps/web/link.tsx',
      'export default function L(){return <a className="inline-flex items-center rounded border px-3 py-2 font-medium hover:bg-muted" href="/x">Go</a>;}',
    );
    expect(categoriesFor(file)).toContain('styled-anchor');
  });

  it('does not flag plain text links', () => {
    const file = write(
      'apps/web/plain.tsx',
      'export default function T(){return <a href="/terms">Terms</a>;}',
    );
    expect(categoriesFor(file)).not.toContain('styled-anchor');
  });

  it('flags raw <input> and <select> as required', () => {
    const file = write(
      'apps/web/form.tsx',
      'export default function F(){return <div><input name="a" /><select name="b"></select></div>;}',
    );
    const violations = detectViolations([file], rootDir);
    const input = violations.find((v) => v.category === 'raw-input');
    const select = violations.find((v) => v.category === 'raw-select');
    expect(input?.severity).toBe('required');
    expect(select?.severity).toBe('required');
  });

  it('allows native hidden and file inputs', () => {
    const file = write(
      'apps/web/hidden.tsx',
      'export default function H(){return <div><input type="hidden" name="a" /><input type="file" name="b" /></div>;}',
    );
    expect(categoriesFor(file)).not.toContain('raw-input');
  });

  it('flags legacy @ui/inputs form imports as required', () => {
    const inputFile = write(
      'apps/web/legacy.tsx',
      'import { Input } from "@ui/inputs/input/Input";\nexport default function G(){return <div />;}',
    );
    const textareaFile = write(
      'apps/web/legacy-textarea.tsx',
      'import Textarea from "@ui/inputs/textarea/Textarea";\nexport default function T(){return <div />;}',
    );
    expect(
      detectViolations([inputFile], rootDir).find(
        (v) => v.category === 'legacy-import',
      )?.severity,
    ).toBe('required');
    expect(
      detectViolations([textareaFile], rootDir).find(
        (v) => v.category === 'legacy-import',
      )?.severity,
    ).toBe('required');
  });

  it('flags banned wrapper imports in plain .ts files', () => {
    const file = write(
      'packages/services/thing.ts',
      'import x from "@/components/ui/input";\nexport const y = x;',
    );
    const categories = categoriesFor(file);
    expect(categories).toContain('banned-import');
    // .ts is out of scope for element categories.
    expect(categories).not.toContain('raw-html');
  });

  it('requires production tabs to use the shared tabs component', () => {
    const radixFile = write(
      'apps/web/src/features/radix-tabs.tsx',
      'import * as Tabs from "@radix-ui/react-tabs";\nexport default Tabs;',
    );

    expect(categoriesFor(radixFile)).toContain('tabs-bypass');
  });

  it.each([
    'import * as SwitchPrimitive from "@radix-ui/react-switch";',
    'import { Checkbox } from "@radix-ui/react-checkbox";',
    'import * as Slider from "@radix-ui/react-slider";',
    'import { Select } from "@base-ui/react/select";',
    'import { Switch } from "radix-ui";',
  ])('requires value controls to use the ui-sdk primitives (%s)', (source) => {
    const file = write(
      'apps/web/src/features/CopiedSnippet.tsx',
      `${source}\nexport default function CopiedSnippet(){return null;}`,
    );

    expect(categoriesFor(file)).toContain('value-control-bypass');
  });

  it('leaves the Radix parts the shared primitives still use alone', () => {
    const file = write(
      'packages/ui/src/primitives/toggle.tsx',
      'import * as TogglePrimitive from "@radix-ui/react-toggle";\nexport default TogglePrimitive;',
    );

    expect(categoriesFor(file)).not.toContain('value-control-bypass');
  });

  it('rejects hand-rolled tab semantics outside the shared component', () => {
    const file = write(
      'packages/ui/src/components/HandRolledTabs.tsx',
      'export default function HandRolledTabs(){return <div role = {"tablist"} />;}',
    );

    expect(categoriesFor(file)).toContain('tabs-bypass');
  });

  it.each([
    ['packages/ui/src/primitives/closable-tabs.tsx', false],
    ['packages/ui/src/primitives/other-tabs.tsx', true],
    ['packages/ui/src/components/closable-tabs.tsx', true],
    ['apps/web/src/packages/ui/src/primitives/closable-tabs.tsx', true],
    ['packages/agent/src/components/closable-tabs.tsx', true],
  ])(
    'allows tab roles in the one shared tab row only (%s)',
    (path, isFlagged) => {
      const file = write(
        path,
        'export function Row(){return <div role="tablist"><span role="tab" /></div>;}',
      );

      expect(categoriesFor(file).includes('tabs-bypass')).toBe(isFlagged);
    },
  );

  it('does not treat non-product role selectors as tab implementations', () => {
    const playwrightFile = write(
      'playwright/e2e/pages/posts.page.ts',
      'export const tab = page.locator(\'[role="tab"]\');',
    );
    const serverFile = write(
      'apps/server/mcp/src/setup-page.tsx',
      'export const html = `<button role="tab">Setup</button>`;',
    );

    expect(categoriesFor(playwrightFile)).not.toContain('tabs-bypass');
    expect(categoriesFor(serverFile)).not.toContain('tabs-bypass');
  });

  it('flags raw HTML primitives repo-wide via raw-html', () => {
    const file = write(
      'apps/marketing/thing.tsx',
      'export default function W(){return <table><tr><td>x</td></tr></table>;}',
    );
    const violation = detectViolations([file], rootDir).find(
      (v) => v.category === 'raw-html',
    );
    expect(violation?.severity).toBe('required');
  });

  it('ignores raw elements inside JSX comments', () => {
    const file = write(
      'apps/marketing/commented.tsx',
      'export default function C(){return <div>{/* <table> was here */}</div>;}',
    );
    expect(categoriesFor(file)).not.toContain('raw-html');
  });

  it('flags raw elements after a closed block comment on the same line', () => {
    const file = write(
      'apps/web/after-comment.tsx',
      'export default function C(){return <div>{/* note */} <input /></div>}',
    );
    const categories = categoriesFor(file);
    expect(categories).toContain('raw-input');
    expect(categories).toContain('raw-html');
  });

  it('ignores raw elements inside multi-line JSX block comments', () => {
    const file = write(
      'apps/web/multiline-comment.tsx',
      [
        'export default function C(){return <div>{/*',
        '<input />',
        '*/}</div>}',
      ].join('\n'),
    );
    expect(categoriesFor(file)).not.toContain('raw-input');
    expect(categoriesFor(file)).not.toContain('raw-html');
  });

  it('does not treat URL slashes in an attribute as a line comment', () => {
    const file = write(
      'apps/web/url-before-input.tsx',
      'export default function C(){return <div data-url="https://example.com"><input /></div>}',
    );
    const categories = categoriesFor(file);
    expect(categories).toContain('raw-input');
    expect(categories).toContain('raw-html');
  });

  it('ignores raw <input> documented in JSDoc / block comments', () => {
    const file = write(
      'apps/web/src/features/brands/kit.tsx',
      [
        '/** Native `<input type="color">` requires `#rrggbb`. */',
        'export default function K(){return <div />;}',
      ].join('\n'),
    );
    expect(categoriesFor(file)).not.toContain('raw-input');
    expect(categoriesFor(file)).not.toContain('raw-html');
  });

  it('ignores raw elements on multi-line JSDoc body lines', () => {
    const file = write(
      'apps/web/src/features/brands/docs.tsx',
      [
        '/**',
        ' * Prefer ColorInput over raw <input type="color">.',
        ' */',
        'export default function D(){return <div />;}',
      ].join('\n'),
    );
    expect(categoriesFor(file)).not.toContain('raw-input');
    expect(categoriesFor(file)).not.toContain('raw-html');
  });

  it('skips primitive-wrapper paths for raw-html and banned-import', () => {
    const file = write(
      'packages/ui/src/primitives/table/Table.tsx',
      'export default function T(){return <table />;}',
    );
    expect(categoriesFor(file)).toHaveLength(0);
  });

  it('skips test and spec files', () => {
    const testFile = write(
      'apps/web/thing.test.tsx',
      'export default function T(){return <button>x</button>;}',
    );
    expect(categoriesFor(testFile)).toHaveLength(0);
  });

  it('does not scan files outside any rule scope', () => {
    const file = write(
      'apps/server/api/src/thing.tsx',
      'const x = "<button> as a string, not JSX";',
    );
    // apps/server is outside app/pages scope, but .tsx is in repo-wide raw-html
    // scope — so a real element would still be caught. A bare string is not.
    expect(categoriesFor(file)).not.toContain('raw-button');
  });
});

describe('control-guard allowlist', () => {
  it('honours the button baseline file allowlist', () => {
    const file = write(
      'apps/web/src/features/studio/page/StudioPageContent.tsx',
      'export default function N(){return <button>Home</button>;}',
    );
    expect(categoriesFor(file)).not.toContain('raw-button');
  });

  it('still flags a non-allowlisted sibling in the same tree', () => {
    const file = write(
      'apps/web/src/features/studio/page/OtherPage.tsx',
      'export default function O(){return <button>Home</button>;}',
    );
    expect(categoriesFor(file)).toContain('raw-button');
  });

  it('never scans the guard source itself (it embeds rule patterns as data)', () => {
    // The real file lists banned-import strings as regex literals; scanning it
    // would self-flag. It must be skipped even when passed explicitly.
    const file = write(
      'scripts/ui/control-guard.ts',
      'const p = /@\\/components\\/ui\\/input/g;\nexport const x = p;',
    );
    expect(detectViolations([file], rootDir)).toHaveLength(0);
  });
});

describe('control-guard run modes', () => {
  it('changed-files mode scans only the provided files', () => {
    const flagged = write(
      'apps/web/a.tsx',
      'export default function A(){return <select />;}',
    );
    write('apps/web/b.tsx', 'export default function B(){return <select />;}');

    const { violations } = runControlGuard({ files: [flagged], rootDir });
    const files = new Set(violations.map((v) => v.file));
    expect(files.has('apps/web/a.tsx')).toBe(true);
    expect(files.has('apps/web/b.tsx')).toBe(false);
  });

  it('changed-files mode accepts absolute paths', () => {
    const rel = write(
      'apps/web/abs.tsx',
      'export default function A(){return <select />;}',
    );
    const abs = path.join(rootDir, rel);
    const { violations } = runControlGuard({ files: [abs], rootDir });
    expect(violations.some((v) => v.file === rel)).toBe(true);
  });

  it('repo-wide mode discovers files without an explicit list', () => {
    write('apps/web/deep/nested.tsx', 'export const X = () => <select />;');
    process.chdir(rootDir);
    const { violations } = runControlGuard();
    expect(
      violations.some(
        (v) =>
          v.file === 'apps/web/deep/nested.tsx' && v.category === 'raw-select',
      ),
    ).toBe(true);
  });

  it('is green on a clean tree', () => {
    write(
      'apps/web/clean.tsx',
      'import { Button } from "@ui/primitives/button";\nexport default function C(){return <Button>ok</Button>;}',
    );
    const { violations } = runControlGuard({
      files: ['apps/web/clean.tsx'],
      rootDir,
    });
    expect(violations).toHaveLength(0);
  });
});

describe('shared media boundary', () => {
  it.each([
    'apps/web/src/Preview.tsx',
    'apps/web/src/features/studio/Card.tsx',
    'packages/agent/src/components/Card.tsx',
    'packages/workflows/src/ui/nodes/Preview.tsx',
    'packages/ui/src/components/workflow-builder/Preview.tsx',
    'apps/server/mcp/src/ui/preview-client.tsx',
  ])('rejects bespoke media in %s', (file) => {
    write(
      file,
      'export default function Preview(){ return <div><img src="image.png" /><video src="video.mp4" controls /><audio src="audio.mp3" controls /></div>; }',
    );
    expect(
      detectViolations([file], rootDir).filter(
        (item) => item.category === 'raw-media',
      ),
    ).toHaveLength(3);
  });
  it('allows the single shared media implementation, shared components, test doubles and comments', () => {
    const leaf = write(
      'packages/ui/src/components/display/video-player/VideoPlayer.tsx',
      'export default function Video(){ return <video />; }',
    );
    const caller = write(
      'packages/agent/src/Preview.tsx',
      'export default function Preview(){ return <div>{/* <video /> */}<VideoPlayer /><Image /><MediaPlayer /></div>; }',
    );
    const test = write(
      'packages/agent/src/Preview.spec.tsx',
      'const mock = <video />;',
    );
    expect(
      detectViolations([leaf, caller, test], rootDir).filter(
        (item) => item.category === 'raw-media',
      ),
    ).toHaveLength(0);
  });
});

describe('control-guard form spacing', () => {
  it('bans a raw form element', () => {
    const file = write(
      'apps/web/src/features/RawForm.tsx',
      'export function RawForm(){return <form onSubmit={() => undefined}><span /></form>;}',
    );
    expect(categoriesFor(file)).toContain('raw-html');
  });

  it('flags stack classes that re-own the rhythm on Form', () => {
    const file = write(
      'apps/web/src/features/StackedForm.tsx',
      'export function StackedForm(){return <Form className="max-w-xl space-y-6"><span /></Form>;}',
    );
    expect(categoriesFor(file)).toEqual(['form-spacing']);
  });

  it('allows layout classes on a spacing="none" form', () => {
    const file = write(
      'apps/web/src/features/LayoutForm.tsx',
      'export function LayoutForm(){return <Form spacing="none" className="flex items-center gap-1"><span /></Form>;}',
    );
    expect(categoriesFor(file)).toEqual([]);
  });

  it.each([
    ['ModalActions', 'mt-6'],
    ['FormControl', 'mb-4'],
    ['Field', 'my-2'],
    ['Label', 'sm:mb-2'],
  ])('flags a vertical margin on %s', (tag, marginClass) => {
    const file = write(
      `apps/web/src/features/Margin${tag}.tsx`,
      `export function Margin(){return <${tag} className={cn('flex', '${marginClass}')} />;}`,
    );
    expect(categoriesFor(file)).toEqual(['form-spacing']);
  });

  it('accepts spacing="none" written as an expression', () => {
    const file = write(
      'apps/web/src/features/ExpressionSpacing.tsx',
      'export function ExpressionSpacing(){return <Form spacing={\'none\'} className="flex gap-1"><span /></Form>;}',
    );
    expect(categoriesFor(file)).toEqual([]);
  });

  it('flags margins behind arbitrary variant prefixes', () => {
    const file = write(
      'apps/web/src/features/VariantMargin.tsx',
      'export function VariantMargin(){return <DialogFooter className="data-[state=open]:mt-2" />;}',
    );
    expect(categoriesFor(file)).toEqual(['form-spacing']);
  });

  it('flags a margin on a direct child of a stack owner, through conditionals', () => {
    const file = write(
      'apps/web/src/features/ChildMargin.tsx',
      [
        'export function ChildMargin({ error }: { error?: string }){',
        '  return <Form>',
        '    {error && <Alert className="mb-4">{error}</Alert>}',
        '    <div className="w-full">ok</div>',
        '  </Form>;',
        '}',
      ].join('\n'),
    );
    expect(detectViolations([file], rootDir)).toEqual([
      expect.objectContaining({ category: 'form-spacing', line: 3 }),
    ]);
  });

  it('treats DialogContent as a stack owner and DialogHeader as margin-free', () => {
    const file = write(
      'apps/web/src/features/DialogMargins.tsx',
      [
        'export function DialogMargins(){',
        '  return <DialogContent>',
        '    <DialogHeader className="mb-4" />',
        '    <p className="mt-2">body</p>',
        '  </DialogContent>;',
        '}',
      ].join('\n'),
    );
    expect(
      detectViolations([file], rootDir).map((violation) => violation.line),
    ).toEqual([3, 4]);
  });

  it('covers the compound Modal footer', () => {
    const file = write(
      'apps/web/src/features/CompoundFooter.tsx',
      'export function CompoundFooter(){return <Modal.Content><Modal.Footer className="mt-2" /></Modal.Content>;}',
    );
    expect(categoriesFor(file)).toEqual(['form-spacing']);
  });

  it('leaves margins inside a nested container alone', () => {
    const file = write(
      'apps/web/src/features/NestedMargin.tsx',
      'export function NestedMargin(){return <Modal><div className="flex flex-col"><p className="mt-1">hint</p></div></Modal>;}',
    );
    expect(categoriesFor(file)).toEqual([]);
  });

  it('allows padding and alignment on ModalActions', () => {
    const file = write(
      'apps/web/src/features/PaddedActions.tsx',
      'export function PaddedActions(){return <ModalActions className="border-t pt-6 justify-between" />;}',
    );
    expect(categoriesFor(file)).toEqual([]);
  });
});
