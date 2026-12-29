import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ModelLifecycle } from '../packages/contracts/src/enums/model.enum';
import {
  approvedModels,
  renderGenerated,
  renderMcpWorkflows,
  syncWorkflows,
} from './sync-product-workflows';

const WORKFLOW = {
  category: 'generation',
  description: 'Makes one image.',
  edges: [{ id: 'e1', source: 'in', target: 'gen' }],
  key: 'one-image',
  label: 'One Image',
  nodes: [
    {
      data: { config: { inputName: 'prompt' }, label: 'Prompt' },
      id: 'in',
      position: { x: 0, y: 0 },
      type: 'workflowInput',
    },
    {
      data: { config: { actionId: 'imageGen' }, label: 'Image' },
      id: 'gen',
      position: { x: 300, y: 0 },
      type: 'genfeedAction',
    },
  ],
};

const render = (workflow: unknown, keys = ['one-image']): string =>
  renderGenerated(keys, 'a'.repeat(40), '2026-11-29T10:05:44.000Z', () =>
    JSON.stringify(workflow),
  );

describe('renderMcpWorkflows', () => {
  it('lists the key, name and description of each workflow', () => {
    expect(
      renderMcpWorkflows(['one-image'], () => JSON.stringify(WORKFLOW)),
    ).toContain('  "one-image": "One Image: Makes one image.",');
  });
});

describe('renderGenerated', () => {
  it('records the commit and its date, so an admin refresh can tell newer from older', () => {
    expect(render(WORKFLOW)).toContain(
      `export const WORKFLOW_CATALOG_SOURCE = { commit: '${'a'.repeat(40)}', committedAt: '2026-11-29T10:05:44.000Z' } as const;`,
    );
  });

  it('writes one workflow per line, in the order of the keys', () => {
    const generated = render(WORKFLOW);

    expect(generated).toContain('export const WORKFLOW_CATALOG_DATA');
    expect(generated).toContain(`  ${JSON.stringify(WORKFLOW)},`);
    expect(generated).toContain(`catalog@${'a'.repeat(40)}`);
  });

  it('refuses a node type the app does not know', () => {
    const broken = {
      ...WORKFLOW,
      nodes: [{ ...WORKFLOW.nodes[0], type: 'teleport' }, WORKFLOW.nodes[1]],
    };

    expect(() => render(broken)).toThrow(/unknown type "teleport"/);
  });

  it('refuses an action the app does not know', () => {
    const broken = {
      ...WORKFLOW,
      nodes: [
        WORKFLOW.nodes[0],
        {
          ...WORKFLOW.nodes[1],
          data: { config: { actionId: 'not-an-action' }, label: 'Image' },
        },
      ],
    };

    expect(() => render(broken)).toThrow(/unknown action "not-an-action"/);
  });

  describe('model keys', () => {
    const withModel = (model: string): unknown => ({
      ...WORKFLOW,
      nodes: [
        WORKFLOW.nodes[0],
        {
          ...WORKFLOW.nodes[1],
          data: {
            config: { actionId: 'imageGen', parameters: { model } },
            label: 'Image',
          },
        },
      ],
    });

    it('accepts a live model by its full key', () => {
      expect(() => render(withModel('google/nano-banana-3'))).not.toThrow();
    });

    it('refuses a short key, which skips the retired-model check', () => {
      expect(() => render(withModel('nano-banana-pro'))).toThrow(
        /full key \(owner\/name\)/,
      );
    });

    it('refuses a retired model', () => {
      expect(() => render(withModel('kwaivgi/kling-v1.6-pro'))).toThrow(
        /retired model "kwaivgi\/kling-v1.6-pro"/,
      );
    });

    it('refuses a model that is not in the approved catalog', () => {
      expect(() => render(withModel('acme/made-up-model'))).toThrow(
        /not in the approved model catalog/,
      );
    });

    it('accepts a model approved through the provider catalog', () => {
      expect(() =>
        renderGenerated(
          ['one-image'],
          'a'.repeat(40),
          '2026-11-29T10:05:44.000Z',
          () => JSON.stringify(withModel('acme/made-up-model')),
          approvedModels('acme/made-up-model'),
        ),
      ).not.toThrow();
    });

    it('keeps a retired catalog model retired when it is also listed as approved', () => {
      const retired = [...approvedModels('').entries()].find(
        ([, lifecycle]) => lifecycle === ModelLifecycle.RETIRED,
      )?.[0] as string;

      expect(retired).toBeDefined();
      expect(approvedModels(retired).get(retired)).toBe(ModelLifecycle.RETIRED);
    });
  });

  it('refuses an input variable type the app does not know', () => {
    const broken = {
      ...WORKFLOW,
      inputVariables: [
        { key: 'a', label: 'A', required: true, type: 'hologram' },
      ],
    };

    expect(() => render(broken)).toThrow(/unknown type/);
  });

  it('refuses a key that does not match the folder', () => {
    expect(() => render(WORKFLOW, ['other-key'])).toThrow(
      /key must match the folder/,
    );
  });
});

describe('syncWorkflows', () => {
  it('leaves the pinned files untouched when a workflow is invalid', () => {
    const source = mkdtempSync(join(tmpdir(), 'catalog-'));
    const git = (...args: string[]): string =>
      execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('remote', 'add', 'origin', 'https://github.com/genfeedai/catalog');
    mkdirSync(join(source, 'workflows/one-image'), { recursive: true });
    writeFileSync(
      join(source, 'workflows/one-image/workflow.json'),
      JSON.stringify({
        ...WORKFLOW,
        edges: [{ id: 'e1', source: 'in', target: 'gone' }],
      }),
    );
    git('add', '-A');
    git(
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-q',
      '-m',
      'catalog',
    );
    const commit = git('rev-parse', 'HEAD');
    const root = join(import.meta.dirname, '..');
    const pinned = ['workflows/catalog.lock.json'];
    const before = pinned.map((file) => readFileSync(join(root, file), 'utf8'));

    expect(() => syncWorkflows(source, commit)).toThrow(/missing node "gone"/);

    expect(
      pinned.map((file) => readFileSync(join(root, file), 'utf8')),
    ).toEqual(before);
  });
});
