import {
  createClipperWorld,
  ORG,
  OTHER_ORG,
} from '@api/collections/clipper-projects/services/clipper.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { ConflictException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const SAVED_AT = new Date('2026-09-01T00:00:00.000Z');
const LATER = new Date('2026-09-01T00:00:05.000Z');

function setup(project: Row = {}) {
  const world = createClipperWorld();
  world.addProject('project-1', { updatedAt: SAVED_AT, ...project });
  return world;
}

const storedConfig = (world: ReturnType<typeof createClipperWorld>) =>
  world.project().config as Row;

describe('ClipperProjectsService drafts', () => {
  describe('starting a draft', () => {
    it('claims it exactly once', async () => {
      const world = setup({ status: 'draft' });

      await expect(world.projects.claimDraft('project-1', ORG)).resolves.toBe(
        true,
      );
      await expect(world.projects.claimDraft('project-1', ORG)).resolves.toBe(
        false,
      );

      expect(world.project()).toMatchObject({
        readiness: { state: 'pending' },
        status: 'pending',
      });
    });

    it.each([
      ['another organization', OTHER_ORG, undefined],
      ['a version the caller did not validate', ORG, LATER],
    ])('refuses %s', async (_label, organizationId, validatedAt) => {
      const world = setup({ status: 'draft' });

      await expect(
        world.projects.claimDraft('project-1', organizationId, validatedAt),
      ).resolves.toBe(false);

      expect(world.project().status).toBe('draft');
    });

    const started = (values: Row = {}) =>
      setup({
        config: {
          draft: { sourceKind: 'upload' },
          source: { jobId: 'job-1', kind: 'upload', status: 'queued' },
        },
        status: 'pending',
        ...values,
      });

    it('returns a failed start to draft so it can be started again', async () => {
      const world = started();

      await expect(world.projects.releaseDraft('project-1', ORG)).resolves.toBe(
        true,
      );

      expect(world.project()).toMatchObject({
        readiness: { state: 'pending', terminal: false },
        status: 'draft',
      });
      expect(world.project().config).toEqual({
        draft: { sourceKind: 'upload' },
        source: { kind: 'upload', status: 'uploading' },
      });
    });

    it('queues a released link source again', async () => {
      const world = started({
        config: {
          source: { jobId: 'job-1', kind: 'youtube', status: 'failed' },
        },
      });

      await world.projects.releaseDraft('project-1', ORG);

      expect(storedConfig(world).source).toEqual({
        kind: 'youtube',
        status: 'queued',
      });
    });

    it.each([
      ['a run already under way', { status: 'analyzing' }, ORG],
      ["another organization's project", {}, OTHER_ORG],
    ])('does not release %s', async (_label, values, organizationId) => {
      const world = started(values);
      const before = structuredClone(world.project());

      await expect(
        world.projects.releaseDraft('project-1', organizationId),
      ).resolves.toBe(false);

      expect(world.project()).toEqual(before);
    });
  });

  describe('autosaving a draft', () => {
    const draft = (values: Row = {}) =>
      setup({
        config: {
          draft: { sourceKind: 'youtube', youtubeUrl: 'https://youtu.be/old' },
          name: 'Clip draft',
          settings: { maxClips: 10, minViralityScore: 50, mode: 'avatar' },
        },
        status: 'draft',
        ...values,
      });

    it('merges the form fields into the draft and its settings', async () => {
      const world = draft();

      const saved = await world.projects.saveDraft('project-1', ORG, {
        maxClips: 12,
        mode: 'raw-cut',
        youtubeUrl: 'https://youtu.be/new',
      });

      expect(world.project().config).toMatchObject({
        draft: { sourceKind: 'youtube', youtubeUrl: 'https://youtu.be/new' },
        name: 'Clip draft',
        settings: { maxClips: 12, minViralityScore: 50, mode: 'raw-cut' },
      });
      expect(saved.settings).toMatchObject({ maxClips: 12 });
    });

    it('keeps an upload that was attached while it was saving', async () => {
      const world = draft();
      let isAttached = false;
      world.hooks.onQuery = (statement) => {
        if (statement !== 'clipperProject.updateMany' || isAttached) return;
        isAttached = true;
        Object.assign(world.project(), {
          config: {
            ...storedConfig(world),
            sourceVideoS3Key: 'videos/ingredient-1',
          },
          updatedAt: LATER,
        });
      };

      await world.projects.saveDraft('project-1', ORG, { maxClips: 12 });

      expect(world.project().config).toMatchObject({
        settings: { maxClips: 12 },
        sourceVideoS3Key: 'videos/ingredient-1',
      });
    });

    it('gives up when the draft keeps changing under it', async () => {
      const world = draft();
      let version = SAVED_AT.getTime();
      world.hooks.onQuery = (statement) => {
        if (statement !== 'clipperProject.updateMany') return;
        version += 1000;
        world.project().updatedAt = new Date(version);
      };

      await expect(
        world.projects.saveDraft('project-1', ORG, { maxClips: 3 }),
      ).rejects.toThrow('changed by another save');

      expect(storedConfig(world).settings).toMatchObject({ maxClips: 10 });
    });

    it('refuses a save that loses the race with a start', async () => {
      const world = draft();
      world.hooks.onQuery = (statement) => {
        if (statement === 'clipperProject.updateMany') {
          world.project().status = 'pending';
        }
      };

      await expect(
        world.projects.saveDraft('project-1', ORG, { maxClips: 3 }),
      ).rejects.toThrow(ConflictException);

      expect(storedConfig(world).settings).toMatchObject({ maxClips: 10 });
    });

    it('refuses to edit a project that has started', async () => {
      const world = draft({ status: 'analyzing' });

      await expect(
        world.projects.saveDraft('project-1', ORG, { maxClips: 3 }),
      ).rejects.toThrow('already started');

      expect(storedConfig(world).settings).toMatchObject({ maxClips: 10 });
    });

    it("does not reveal another organization's draft", async () => {
      const world = draft();

      await expect(
        world.projects.saveDraft('project-1', OTHER_ORG, { maxClips: 3 }),
      ).rejects.toThrow(NotFoundException);

      expect(storedConfig(world).settings).toMatchObject({ maxClips: 10 });
    });

    it('attaches an upload while the project stays a draft', async () => {
      const world = draft({ brandId: 'brand-1' });

      await world.projects.patchDraft('project-1', ORG, {
        brandId: undefined,
        source: { kind: 'upload', status: 'uploading' },
        sourceVideoS3Key: 'videos/ingredient-1',
        status: 'pending',
      });

      expect(world.project()).toMatchObject({
        brandId: 'brand-1',
        config: {
          name: 'Clip draft',
          source: { kind: 'upload', status: 'uploading' },
          sourceVideoS3Key: 'videos/ingredient-1',
        },
        status: 'draft',
      });
    });

    it('does not attach an upload to a started project', async () => {
      const world = draft({ status: 'analyzing' });

      await expect(
        world.projects.patchDraft('project-1', ORG, { name: 'x' }),
      ).rejects.toThrow(ConflictException);

      expect(storedConfig(world).name).toBe('Clip draft');
    });
  });
});
