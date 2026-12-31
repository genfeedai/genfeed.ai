import { createCatalogRunWorld } from '@api/collections/workflows/templates/catalog-run.world.testing';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const BRAND = 'brand-1';
const scene = (index: number) => ({
  imagePrompt: `Picture ${index}`,
  imageUrl: `https://cdn.test/ingredients/images/scene-${index}`,
  motionPrompt: `Motion ${index}`,
  narration: `Line ${index}`,
});
const art = { brandId: BRAND, characters: 'Mia, 6', style: 'Watercolour' };
const voice = { brandId: BRAND, locale: 'en', voiceId: 'voice-1' };

describe('the inner steps of the story workflows', () => {
  let world: Awaited<ReturnType<typeof createCatalogRunWorld>>;
  beforeAll(async () => {
    world = await createCatalogRunWorld();
  });

  it('draws, funds and keeps the order of every scene before the review', async () => {
    const inputs = (count: number) => ({
      ...art,
      scenes: Array.from({ length: count }, (_, index) => scene(index + 1)),
      scriptJson: '{}',
    });
    const one = await world.start('story-film-scenes', { inputs: inputs(1) });
    const run = await world.start('story-film-scenes', { inputs: inputs(3) });

    expect(run.errors).toEqual([]);
    expect(run.status).toBe('completed');
    expect(run.jobs.map(({ nodeId }) => nodeId)).toEqual([
      'draw__1__draw',
      'draw__2__draw',
      'draw__3__draw',
    ]);
    for (const [index, { input }] of run.jobs.entries()) {
      expect(JSON.stringify(input)).toContain(`Picture ${index + 1}`);
      expect(JSON.stringify(input)).toContain('Mia, 6');
      expect(JSON.stringify(input)).toContain('Watercolour');
    }
    expect(one.credits).toBeGreaterThan(0);
    expect(run.credits).toBe(3 * one.credits);
  });

  it('films every scene from its own picture and reads every line', async () => {
    const run = await world.start('story-film-render', {
      inputs: {
        aspectRatio: '16:9',
        lines: ['Line 1', 'Line 2', 'A letter'],
        ...voice,
      },
    });

    expect(run.errors).toEqual([]);
    expect(run.status).toBe('completed');
    expect(run.jobs.map(({ nodeId }) => nodeId)).toEqual([
      'animate__1__animate',
      'animate__2__animate',
    ]);
    for (const { input } of run.jobs)
      expect(JSON.stringify(input)).toContain('16:9');
    expect(run.ran).toEqual(
      expect.arrayContaining([
        'read__1__read',
        'read__2__read',
        'read__3__read',
        'compose',
      ]),
    );
    expect(run.received.read__3__read).toMatchObject({
      language: 'en',
      speed: 0.95,
      text: 'A letter',
      voiceId: 'voice-1',
    });
    expect(run.credits).toBeGreaterThan(0);
  });

  it('reads the radio play its own writer step wrote', async () => {
    const run = await world.start('story-radio-play', { inputs: voice });

    expect(run.errors).toEqual([]);
    expect(run.status).toBe('completed');
    expect(run.ran).toEqual(
      expect.arrayContaining(['writer', 'read__read', 'mix']),
    );
    expect(run.ran.indexOf('writer')).toBeLessThan(
      run.ran.indexOf('read__read'),
    );
  });

  it.each([
    ['nothing', []],
    ['one scene that is no list', scene(1)],
    ['more than a film holds', Array.from({ length: 26 }, () => scene(1))],
  ])('refuses %s before anything is held', async (_name, scenes) => {
    await expect(
      world.start('story-film-scenes', {
        inputs: { ...art, scenes },
      }),
    ).rejects.toThrow('needs a list of 1 to 25 entries');
  });

  it('films the drawn scenes as they come, and reads their narration', async () => {
    const drawn = await world.start('story-film-scenes', {
      inputs: { ...art, scenes: { scenes: [scene(1), scene(2)] } },
    });
    const illustrations = drawn.outputs.output?.illustrations;
    expect(illustrations).toMatchObject([
      { motionPrompt: 'Motion 1', narration: 'Line 1' },
      { motionPrompt: 'Motion 2', narration: 'Line 2' },
    ]);

    const film = await world.start('story-film-render', {
      inputs: { ...voice, lines: '', scenes: illustrations },
    });
    expect(film.errors).toEqual([]);
    expect(film.status).toBe('completed');
    expect(film.jobs).toHaveLength(2);
    expect(
      [1, 2].map((line) => film.received[`read__${line}__read`]?.text),
    ).toEqual(['Line 1', 'Line 2']);
  });

  it('draws for the brand of the workflow when the run names none', async () => {
    const inputs = { ...art, brandId: '', scenes: [scene(1)] };
    const run = await world.start('story-film-scenes', { inputs });

    expect(run.errors).toEqual([]);
    expect(run.jobs).toHaveLength(1);
    await expect(
      world.start('story-film-scenes', { brandId: null, inputs }),
    ).rejects.toThrow('Choose a brand');
  });
});
