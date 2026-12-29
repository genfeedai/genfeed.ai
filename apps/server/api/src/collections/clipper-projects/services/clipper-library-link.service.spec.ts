import { CaptionsService } from '@api/collections/captions/services/captions.service';
import {
  createClipperWorld,
  ORG,
  OTHER_ORG,
  USER,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import { ClipperLibraryLinkService } from '@api/collections/clipper-projects/services/clipper-library-link.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { clipperResultGenerationSource } from '@genfeedai/contracts/interfaces';
import type { ModuleRef } from '@nestjs/core';

vi.unmock('@genfeedai/prisma');

const SRT = '1\n00:00:00,000 --> 00:00:03,000\nLaunch';

function setup(clip: Row = {}, data: Row = {}) {
  const world = createClipperWorld();
  world.addProject('project-1', { brandId: 'brand-1' });
  world.addClip('clip-1', {
    data: {
      captionedVideoS3Key: 'videos/clip-1-captioned.mp4',
      captionedVideoUrl: 'https://cdn.test/videos/clip-1-captioned.mp4',
      captionSrt: SRT,
      duration: 10,
      providerName: 'raw-cut',
      summary: 'A launch moment',
      title: 'Launch clip',
      videoS3Key: 'videos/clip-1.mp4',
      videoUrl: 'https://cdn.test/videos/clip-1.mp4',
      ...data,
    },
    mode: 'raw-cut',
    ...clip,
  });
  const service = new ClipperLibraryLinkService(
    new CaptionsService(world.prisma, world.logger),
    world.projects,
    world.results,
    new IngredientsService(world.prisma, world.logger, {
      get: () => ({}),
    } as unknown as ModuleRef),
    world.logger,
    new MetadataService(world.prisma, world.logger),
  );
  const addAsset = (id: string, values: Row = {}) =>
    world.tables.insert('ingredient', {
      generationSource: clipperResultGenerationSource('clip-1'),
      id,
      organizationId: ORG,
      s3Key: 'videos/clip-1-captioned.mp4',
      ...values,
    });
  return {
    ...world,
    addAsset,
    assets: () => world.tables.table('ingredient'),
    link: (organizationId = ORG) =>
      service.linkReadyClip({ clipperResultId: 'clip-1', organizationId }),
  };
}

const linked = (ingredientId: string) => ({
  clipperResultId: 'clip-1',
  ingredientId,
  status: 'linked',
});

describe('ClipperLibraryLinkService', () => {
  it('adds the finished clip to the Library with its rendered media and transcript', async () => {
    const world = setup();

    const result = await world.link();

    const [asset] = world.assets();
    expect(result).toEqual(linked(String(asset?.id)));
    expect(asset).toMatchObject({
      brandId: 'brand-1',
      category: 'VIDEO',
      generationPrompt: 'Launch clip',
      generationSource: clipperResultGenerationSource('clip-1'),
      generationStage: 'raw-cut',
      mimeType: 'video/mp4',
      modelUsed: 'raw-cut',
      organizationId: ORG,
      s3Key: 'videos/clip-1-captioned.mp4',
      status: 'GENERATED',
      userId: USER,
      workflowUsed: 'clipper-project:project-1',
    });
    expect(world.stored('metadata', String(asset?.metadataId))).toMatchObject({
      description: 'A launch moment',
      duration: 10,
      externalId: 'clip-1',
      externalProvider: 'clipper-result',
      hasAudio: true,
      label: 'Launch clip',
      result: 'https://cdn.test/videos/clip-1-captioned.mp4',
    });
    expect(world.tables.table('caption')).toMatchObject([
      {
        content: SRT,
        format: 'srt',
        ingredientId: asset?.id,
        language: 'en',
        organizationId: ORG,
        userId: USER,
      },
    ]);
    expect(world.clip('clip-1')).toMatchObject({
      data: { libraryLinkError: null, libraryLinkStatus: 'linked' },
      ingredientId: asset?.id,
    });
  });

  it('adds it only once when the completion is delivered again', async () => {
    const world = setup();
    const first = await world.link();

    await expect(world.link()).resolves.toEqual(first);

    expect(world.assets()).toHaveLength(1);
    expect(world.tables.table('metadata')).toHaveLength(1);
    expect(world.tables.table('caption')).toHaveLength(1);
  });

  it('keeps the asset already linked to the clip', async () => {
    const world = setup({ ingredientId: 'asset-linked' });
    world.addAsset('asset-linked', { generationSource: null });

    await expect(world.link()).resolves.toEqual(linked('asset-linked'));

    expect(world.assets()).toHaveLength(1);
    expect(world.clip('clip-1').data).toMatchObject({
      libraryLinkStatus: 'linked',
    });
  });

  it('adopts the asset made for this clip but never recorded on it', async () => {
    const world = setup();
    world.addAsset('asset-orphan');

    await expect(world.link()).resolves.toEqual(linked('asset-orphan'));

    expect(world.assets()).toHaveLength(1);
    expect(world.clip('clip-1').ingredientId).toBe('asset-orphan');
  });

  it.each([
    ['deleted', { isDeleted: true }],
    ["another organization's", { organizationId: OTHER_ORG }],
    ['without media', { s3Key: null }],
  ])('makes a new asset instead of adopting one that is %s', async (_l, v) => {
    const world = setup();
    world.addAsset('asset-old', v);

    const result = await world.link();

    expect(result.ingredientId).not.toBe('asset-old');
    expect(world.assets()).toHaveLength(2);
  });

  it('retires its duplicate when another worker links first', async () => {
    const world = setup();
    let isRaced = false;
    world.hooks.onQuery = (statement) => {
      // The other worker claims the clip just after this one made its asset.
      if (statement !== 'ingredient.create' || isRaced) return;
      isRaced = true;
      world.clip('clip-1').ingredientId = 'asset-winner';
    };

    await expect(world.link()).resolves.toEqual(linked('asset-winner'));

    expect(world.assets()).toMatchObject([{ isDeleted: true }]);
    expect(world.tables.table('metadata')).toMatchObject([{ isDeleted: true }]);
    expect(world.tables.table('caption')).toEqual([]);
  });

  it('keeps the ready clip and records why linking failed', async () => {
    const world = setup();
    world.hooks.onQuery = (statement) => {
      if (statement === 'ingredient.create') {
        throw new Error('Library write failed');
      }
    };

    await expect(world.link()).resolves.toEqual({
      clipperResultId: 'clip-1',
      error: 'Library write failed',
      status: 'failed',
    });

    expect(world.clip('clip-1')).toMatchObject({
      data: {
        libraryLinkError: 'Library write failed',
        libraryLinkStatus: 'failed',
      },
      ingredientId: null,
      status: 'completed',
    });
    expect(world.tables.table('metadata')).toMatchObject([{ isDeleted: true }]);
  });

  it('records a clip that has no media', async () => {
    const world = setup(
      {},
      {
        captionedVideoS3Key: undefined,
        captionedVideoUrl: undefined,
        videoS3Key: undefined,
        videoUrl: undefined,
      },
    );

    await expect(world.link()).resolves.toMatchObject({
      error: 'Clip result has no reusable media identity.',
      status: 'failed',
    });

    expect(world.assets()).toEqual([]);
  });

  it('does not add a clip that is not ready', async () => {
    const world = setup({ status: 'failed' });

    await expect(world.link()).resolves.toMatchObject({
      error: 'Clip result is not ready for Library linking.',
      status: 'failed',
    });

    expect(world.assets()).toEqual([]);
  });

  it("does not touch another organization's clip", async () => {
    const world = setup();

    await expect(world.link(OTHER_ORG)).resolves.toMatchObject({
      error: 'Clip result was not found in this organization.',
      status: 'failed',
    });

    expect(world.assets()).toEqual([]);
    expect(world.clip('clip-1').data).not.toHaveProperty('libraryLinkStatus');
  });

  it('links an avatar clip by the provider URL without copying media', async () => {
    const world = setup(
      { mode: 'avatar' },
      {
        captionedVideoS3Key: undefined,
        captionedVideoUrl: undefined,
        captionSrt: undefined,
        providerName: 'argil',
        videoS3Key: undefined,
        videoUrl: 'https://cdn.argil.ai/video-1.mp4',
      },
    );

    await world.link();

    const [asset] = world.assets();
    expect(asset).toMatchObject({
      generationStage: 'avatar',
      modelUsed: 'argil',
      s3Key: null,
    });
    expect(asset).not.toHaveProperty('cdnUrl');
    expect(world.stored('metadata', String(asset?.metadataId)).result).toBe(
      'https://cdn.argil.ai/video-1.mp4',
    );
    expect(world.tables.table('caption')).toEqual([]);
  });
});
