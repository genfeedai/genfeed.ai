import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import type { ClipperLibraryLinkService } from '@api/collections/clipper-projects/services/clipper-library-link.service';
import { PublicYoutubeClipperClaimService } from '@api/collections/clipper-projects/services/public-youtube-clipper-claim.service';
import { PublicYoutubeClipperLibraryService } from '@api/collections/clipper-projects/services/public-youtube-clipper-library.service';
import { UploadedStorageQuotaExceededException } from '@api/collections/ingredients/utils/uploaded-storage-quota.util';
import type { WorkflowArtifactLifecycleService } from '@api/collections/workflows/services/workflow-artifact-lifecycle.service';
import { PUBLIC_LONG_FORM_ORGANIZATION_ID } from '@api/collections/workflows/services/youtube-long-form-workflow.constants';
import type { PublicClipperToolStoreService } from '@api/services/public-clipper-tool/public-clipper-tool-store.service';
import type { PresignedUploadService } from '@api/services/uploads/presigned-upload.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

type Row = Record<string, unknown> & { id: string };
type Session = Record<string, unknown>;

const token = 'a'.repeat(43);
const projectId = `public-youtube-clipper-${'f'.repeat(64)}`;
const user = {
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as AuthenticatedUser;

const readySession = (): Session => ({
  expiresAt: '2026-08-26T12:00:00.000Z',
  highlights: [
    {
      clip_type: 'educational',
      end_time: 40,
      id: 'moment-1',
      start_time: 10,
      summary: 'Useful moment',
      tags: ['creator'],
      title: 'A useful moment',
      virality_score: 80,
    },
  ],
  language: 'en',
  preview: {
    recommendationId: 'moment-1',
    s3Key: 'ingredients/videos/preview',
    status: 'ready',
    url: 'https://cdn.example/preview.mp4',
  },
  sourceArtifact: {
    contentType: 'video/mp4',
    mediaUrl: 'https://cdn.example/source.mp4',
    storageKey: 'clips/sources/source.mp4',
  },
  sourceFingerprint: 'source-fingerprint',
  sourceVideoS3Key: 'clips/sources/source.mp4',
  sourceVideoUrl: 'https://cdn.example/source.mp4',
  status: 'ready',
  transcriptSegments: [{ end: 5, start: 0, text: 'Transcript' }],
  uploadArtifactId: 'artifact-1',
});

describe('PublicYoutubeClipperClaimService', () => {
  let brands: Row[];
  let library: Row[];
  let linkError: Error | undefined;
  let uploadError: Error | undefined;
  let projects: Map<string, Row>;
  let promoted: Row[];
  let results: Row[];
  let sessionReads: number;
  let sessions: Map<string, Session>;
  let service: PublicYoutubeClipperClaimService;

  beforeEach(() => {
    brands = [
      { id: 'brand-1', isDeleted: false, organizationId: 'org-1' },
      { id: 'brand-foreign', isDeleted: false, organizationId: 'org-2' },
    ];
    library = [];
    linkError = undefined;
    uploadError = undefined;
    projects = new Map();
    promoted = [];
    results = [];
    sessionReads = 0;
    sessions = new Map([[token, readySession()]]);

    const clipperProjects = {
      findOne: async (where: Row) => {
        const project = projects.get(where.id);
        return project &&
          project.organizationId === where.organizationId &&
          project.isDeleted === where.isDeleted
          ? project
          : null;
      },
      patch: async (
        id: string,
        patch: Row,
        _populate: unknown,
        organizationId: string,
      ) => {
        const project = projects.get(id);
        if (project?.organizationId !== organizationId) {
          throw new Error('Project not found');
        }
        Object.assign(project.config as Row, patch);
        return project;
      },
    };
    const libraryLink = {
      linkReadyClip: async (input: Row) => {
        if (linkError) throw linkError;
        const result = results.find(
          (row) =>
            row.id === input.clipperResultId &&
            row.organizationId === input.organizationId,
        );
        library.push({
          id: 'library-clip',
          organizationId: input.organizationId,
          s3Key: (result?.data as Row | undefined)?.videoS3Key,
        });
      },
    };
    const uploads = {
      registerStoredVideo: async (owner: AuthenticatedUser, input: Row) => {
        if (uploadError) throw uploadError;
        const upload = {
          brandId: input.brandId,
          id: 'library-source',
          organizationId: owner.organizationId,
          s3Key: input.s3Key,
        };
        library.push(upload);
        return upload;
      },
    };
    const prisma = {
      // Writes stage in the transaction and only land if it commits.
      $transaction: async (
        callback: (transaction: unknown) => Promise<unknown>,
      ) => {
        const staged = { projects: [] as Row[], results: [] as Row[] };
        await callback({
          brand: {
            findFirst: async ({ where }: { where: Row }) =>
              brands.find(
                (brand) =>
                  brand.id === where.id &&
                  brand.organizationId === where.organizationId &&
                  brand.isDeleted === where.isDeleted,
              ) ?? null,
          },
          clipperProject: {
            create: async ({ data }: { data: Row }) => {
              staged.projects.push({ isDeleted: false, ...data });
            },
          },
          clipperResult: {
            create: async ({ data }: { data: Row }) => {
              staged.results.push(data);
            },
          },
        });
        if (staged.projects.some(({ id }) => projects.has(id))) {
          throw Object.assign(new Error('Unique constraint'), {
            code: 'P2002',
          });
        }
        for (const project of staged.projects) {
          projects.set(project.id, project);
        }
        results.push(...staged.results);
      },
    };
    const store = {
      deleteSession: async (previewToken: string) => {
        sessions.delete(previewToken);
      },
      getSession: async (previewToken: string) => {
        sessionReads += 1;
        return sessions.get(previewToken);
      },
      tokenHash: () => 'f'.repeat(64),
    };

    service = new PublicYoutubeClipperClaimService(
      {
        markPromoted: async (input: Row) => {
          promoted.push(input);
        },
      } as unknown as WorkflowArtifactLifecycleService,
      clipperProjects as unknown as ClipperProjectsService,
      new PublicYoutubeClipperLibraryService(
        libraryLink as unknown as ClipperLibraryLinkService,
        clipperProjects as unknown as ClipperProjectsService,
        createMockLogger(),
        uploads as unknown as PresignedUploadService,
      ),
      asPrismaService(prisma),
      store as unknown as PublicClipperToolStoreService,
    );
  });

  it('creates the tenant-scoped project with its one preview result and consumes the session', async () => {
    const claimed = await service.claim({
      brandId: 'brand-1',
      previewToken: token,
      user,
    });

    expect(claimed).toBe(projects.get(projectId));
    expect(claimed).toMatchObject({
      brandId: 'brand-1',
      config: {
        source: {
          artifact: {
            mediaUrl: 'https://cdn.example/source.mp4',
            storageKey: 'clips/sources/source.mp4',
          },
          kind: 'upload',
          status: 'completed',
        },
        sourceVideoS3Key: 'clips/sources/source.mp4',
        sourceVideoUrl: 'https://cdn.example/source.mp4',
      },
      organizationId: 'org-1',
      readyClipCount: 1,
      status: 'completed',
      userId: 'user-1',
    });
    expect(results).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          videoUrl: 'https://cdn.example/preview.mp4',
        }),
        organizationId: 'org-1',
        projectId,
        status: 'completed',
        userId: 'user-1',
      }),
    ]);
    expect(sessions.has(token)).toBe(false);
    // The claimed upload is kept; an unclaimed one is deleted after a day.
    expect(promoted).toEqual([
      {
        artifactId: 'artifact-1',
        organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
        targetId: projectId,
        targetType: 'clipper-project',
        userId: 'user-1',
      },
    ]);
  });

  it('returns the existing project for the same tenant and user without reading the session', async () => {
    const existing = {
      id: projectId,
      isDeleted: false,
      organizationId: 'org-1',
      userId: 'user-1',
    };
    projects.set(projectId, existing);

    await expect(service.claim({ previewToken: token, user })).resolves.toBe(
      existing,
    );
    expect(sessionReads).toBe(0);
    expect(results).toEqual([]);
    expect(sessions.has(token)).toBe(true);
  });

  it('keeps a preview that is still rendering and creates nothing', async () => {
    sessions.set(token, {
      highlights: [],
      preview: { jobId: 'preview-job-1', status: 'generating' },
      sourceVideoUrl: 'https://www.youtube.com/watch?v=abc12345',
      status: 'ready',
      transcriptSegments: [],
    });

    await expect(
      service.claim({ previewToken: token, user }),
    ).rejects.toMatchObject({
      response: { code: 'public_youtube_clipper_preview_in_progress' },
      status: 409,
    });
    expect(projects.size).toBe(0);
    expect(sessions.has(token)).toBe(true);
  });

  it('rejects a brand from another organization and creates nothing', async () => {
    await expect(
      service.claim({ brandId: 'brand-foreign', previewToken: token, user }),
    ).rejects.toThrow();
    expect(promoted).toEqual([]);
    expect(projects.size).toBe(0);
    expect(results).toEqual([]);
    expect(sessions.has(token)).toBe(true);
  });

  const claimedSource = () =>
    ((projects.get(projectId) as Row).config as { source: Row }).source;

  it('saves the clip and the source to the Library of the claiming brand', async () => {
    await service.claim({ brandId: 'brand-1', previewToken: token, user });

    expect(library).toEqual([
      {
        id: 'library-clip',
        organizationId: 'org-1',
        s3Key: 'ingredients/videos/preview',
      },
      {
        brandId: 'brand-1',
        id: 'library-source',
        organizationId: 'org-1',
        s3Key: 'clips/sources/source.mp4',
      },
    ]);
    // The project names the record that its player link is signed through.
    expect(claimedSource()).toMatchObject({
      artifact: { mediaUrl: 'https://cdn.example/source.mp4' },
      ingredientId: 'library-source',
    });
    expect(claimedSource().failure).toBeUndefined();
  });

  it('claims without a brand and leaves the project and the source without one', async () => {
    const claimed = await service.claim({
      previewToken: token,
      user: { ...user, brandId: 'brand-1' },
    });

    expect(claimed.brandId).toBeUndefined();
    expect(library).toHaveLength(2);
    expect(library[1]).toMatchObject({ brandId: undefined });
  });

  it('adds nothing to the Library when the same claim is repeated or runs twice', async () => {
    await service.claim({ previewToken: token, user });
    await service.claim({ previewToken: token, user });
    expect(library).toHaveLength(2);

    // A second request that read the session before the first one finished.
    projects.clear();
    sessions.set(token, readySession());
    library = [];
    await Promise.allSettled([
      service.claim({ previewToken: token, user }),
      service.claim({ previewToken: token, user }),
    ]);
    expect(library).toHaveLength(2);
  });

  it('keeps the claim and the clip when upload storage is full, and says why the source is missing', async () => {
    uploadError = new UploadedStorageQuotaExceededException();

    const claimed = await service.claim({ previewToken: token, user });

    expect(claimed).toMatchObject({ status: 'completed' });
    expect(library.map(({ id }) => id)).toEqual(['library-clip']);
    expect(claimedSource()).toMatchObject({
      failure: { code: 'clipper_source_storage_full', retryable: false },
      status: 'completed',
    });
    expect(claimedSource().ingredientId).toBeUndefined();
  });

  it('keeps the claim when the Library cannot take the clip or the source', async () => {
    linkError = new Error('library down');
    uploadError = new Error('storage down');

    await expect(
      service.claim({ previewToken: token, user }),
    ).resolves.toMatchObject({ id: projectId });
    expect(results).toHaveLength(1);
    expect(claimedSource()).toMatchObject({
      failure: { code: 'clipper_source_not_saved' },
    });
  });
});
