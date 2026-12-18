import { VisualProjectAuthoringService } from '@api/collections/visual-projects/services/visual-project-authoring.service';
import type { VisualRevision } from '@genfeedai/prisma';
import { describe, expect, it, vi } from 'vitest';

const revision = {
  id: 'revision',
  organizationId: 'org',
  brandId: 'brand',
  userId: 'user',
  modelKey: 'model',
  prompt: 'A launch card',
  props: {},
  settings: { durationFrames: 30, fps: 30 },
  sourceAssetIds: [],
  sourceCode: null,
} as unknown as VisualRevision;

const brandContext = { paletteRoles: [{ role: 'Primary', color: '#112233' }] };

function fixture(faces: unknown[]) {
  const resolve = vi.fn().mockResolvedValue(brandContext);
  const approvedFonts = vi
    .fn()
    .mockResolvedValue(
      faces.map((face) => ({ assetId: 'font', faces: [face] })),
    );
  const service = new VisualProjectAuthoringService(
    {} as never,
    {
      brand: {
        findFirstOrThrow: vi.fn().mockResolvedValue({ label: 'Example Co' }),
      },
    } as never,
    { approvedFonts } as never,
    { resolve } as never,
    {} as never,
  );
  return { approvedFonts, resolve, service };
}

describe('authoring with brand fonts', () => {
  it('tells the model which approved families the renderer has loaded', async () => {
    const face = { family: 'Brand Display', style: 'normal', weight: 700 };
    const { approvedFonts, service } = fixture([face]);
    const params = await service.authorParameters(revision, []);
    const [system, user] = params.messages;
    expect(approvedFonts).toHaveBeenCalledWith({
      organizationId: 'org',
      brandId: 'brand',
      userId: 'user',
    });
    expect(String(system.content)).toContain(
      'Approved brand fonts listed in brandFonts are already loaded',
    );
    expect(JSON.parse(String(user.content)).brandFonts).toBe(
      JSON.stringify([face]),
    );
  });

  it('lists no fonts for a brand without approved ones', async () => {
    const { service } = fixture([]);
    const params = await service.authorParameters(revision, []);
    expect(JSON.parse(String(params.messages[1].content)).brandFonts).toBe(
      '[]',
    );
  });
});

describe('authoring with the approved brand', () => {
  it('sends the resolved brand context to the model and tells it to design from it', async () => {
    const { resolve, service } = fixture([]);
    const params = await service.authorParameters(
      { ...revision, sourceAssetIds: ['asset-1'] } as unknown as VisualRevision,
      [],
    );
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'revision' }),
      ['asset-1'],
    );
    expect(JSON.parse(String(params.messages[1].content)).brandContext).toBe(
      JSON.stringify(brandContext),
    );
    expect(String(params.messages[0].content)).toContain(
      'use only paletteRoles colours',
    );
  });
});

describe('authoring with motion direction', () => {
  it('directs the piece and lets the brief and the brand outrank that', async () => {
    const { service } = fixture([]);
    const params = await service.authorParameters(revision, []);
    const system = String(params.messages[0].content);
    for (const rule of [
      'The brief and the brand rules come first',
      'use few, quiet moves',
      'frame 0 is already composed',
      'readable within the first half second',
      'two messages never overlap',
      'only when the brief calls for them',
      'Never show an empty container',
      'read on a phone',
      'never linearly',
      'Close on the end card alone',
      'pure function of useCurrentFrame',
    ])
      expect(system).toContain(rule);
    // Asking for these in every piece lost blind comparisons to no direction.
    for (const rule of [
      'Open on movement',
      'carries something across the cut',
      'Overlap actions',
      'Vary shot scale',
    ])
      expect(system).not.toContain(rule);
    expect(system).toContain(
      'Import only react, remotion, three and three/addons/renderers/SVGRenderer.js.',
    );
    expect(Buffer.byteLength(system)).toBeLessThanOrEqual(8 * 1024);
  });
});

describe('reading the authored source', () => {
  it('leaves room for a long scene and the thinking before it', async () => {
    // First drafts measured up to 29,092 output tokens, thinking included.
    const params = await fixture([]).service.authorParameters(revision, []);
    expect(params.max_tokens).toBeGreaterThan(29_092);
  });

  const reply = (content: string, finish_reason: string) =>
    ({
      choices: [{ finish_reason, message: { content, role: 'assistant' } }],
    }) as Parameters<VisualProjectAuthoringService['parseSource']>[0];

  it('names a reply the output limit cut off instead of failing as bad JSON', () => {
    const { service } = fixture([]);
    expect(() =>
      service.parseSource(reply('{"sourceCode":"export const', 'length')),
    ).toThrow('visual_model_source_truncated');
  });

  it('reads the source of a finished reply', () => {
    const { service } = fixture([]);
    expect(
      service.parseSource(
        reply(
          JSON.stringify({ sourceCode: 'export {}', summary: 'Card' }),
          'stop',
        ),
      ),
    ).toBe('export {}');
  });
});
