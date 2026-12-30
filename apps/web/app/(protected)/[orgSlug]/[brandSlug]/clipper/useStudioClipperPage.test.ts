import type {
  HeyGenAvatarRef,
  IBrand,
  IOrganizationSetting,
} from '@genfeedai/contracts/interfaces';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockAnalyzeVideo = vi.fn();
const mockGetHighlights = vi.fn();
const mockGetHookApproval = vi.fn();
const mockGetProject = vi.fn();
const mockGetToken = vi.fn();
const mockGenerateClips = vi.fn();
let tokenReader = mockGetToken;
let orgId = 'org-1';
let brandConfig: Record<string, string> | undefined;
const mockPush = vi.fn();
const mockSaveDraft = vi.fn();
const mockRetrySource = vi.fn();
const mockPrepareUpload = vi.fn();
const mockUploadSource = vi.fn();
const mockFinalizeUpload = vi.fn();
const mockUpdateProject = vi.fn();

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    selectedBrand: { agentConfig: brandConfig, id: 'brand-1' },
    settings: null,
  }),
}));

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ getToken: tokenReader, orgId }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/test-org/brand-1${path}`,
  }),
}));

vi.mock('@hooks/ui/use-document-visibility/use-document-visibility', () => ({
  useDocumentVisibility: () => true,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('@/lib/analytics', () => ({
  ANALYTICS_EVENTS: {
    GENERATION_COMPLETED: 'generation_completed',
    GENERATION_STARTED: 'generation_started',
  },
  captureAnalyticsEvent: vi.fn(),
}));

vi.mock('./services/clipper-api.service', () => ({
  ClipperApiService: class {
    analyzeVideo = mockAnalyzeVideo;
    generateClips = mockGenerateClips;
    getClipperResults = async () => [];
    getHighlights = mockGetHighlights;
    getHookApproval = mockGetHookApproval;
    getProject = mockGetProject;
    saveDraft = mockSaveDraft;
    retrySource = mockRetrySource;
    prepareUpload = mockPrepareUpload;
    uploadSource = mockUploadSource;
    finalizeUpload = mockFinalizeUpload;
    updateProject = mockUpdateProject;
  },
}));

import {
  CLIPPER_DRAFT_AUTOSAVE_DELAY_MS,
  resolveClipperStepFromStatus,
  useStudioClipperPage,
} from './useStudioClipperPage';
import {
  resolveAvatarProviderSelection,
  resolveQuickAvatarIdentity,
  resolveStudioClipperIdentityDefaults,
} from './utils/clipper-identity';

beforeEach(() => {
  vi.clearAllMocks();
  orgId = 'org-1';
  tokenReader = mockGetToken;
  mockSaveDraft.mockResolvedValue(undefined);
  mockRetrySource.mockResolvedValue({ status: 'queued' });
  mockAnalyzeVideo.mockResolvedValue({
    identity: {
      avatarProvider: 'heygen',
      isComplete: false,
      label: 'Missing clip identity',
      missing: ['avatar', 'voice'],
      source: 'missing',
    },
    projectId: 'clipper-project-1',
  });
});

describe('review route transition', () => {
  it('keeps editable review state behind the canonical project route', async () => {
    const { result } = renderHook(() => useStudioClipperPage());

    act(() => {
      result.current.setYoutubeUrl(
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      );
    });

    await act(async () => {
      await result.current.handleAnalyze();
    });

    expect(mockAnalyzeVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      }),
    );
    expect(mockPush).toHaveBeenCalledWith(
      '/test-org/brand-1/clipper/clipper-project-1',
    );
    expect(result.current.project).toBeNull();
    expect(result.current.step).toBe('input');
  });

  it('submits the reviewed title and script once after polling and a session refresh', async () => {
    mockGetProject
      .mockResolvedValueOnce({ status: 'analyzing' })
      .mockResolvedValue({ status: 'analyzed' });
    mockGetHookApproval.mockResolvedValue(null);
    mockGetHighlights.mockResolvedValue({
      highlights: [
        { id: 'h1', title: 'The Hook', summary: 'Original summary' },
      ],
      status: 'analyzed',
    });
    const { result, rerender } = renderHook(() =>
      useStudioClipperPage({ projectId: 'project-1' }),
    );
    await waitFor(() =>
      expect(result.current.editedHighlights[0]?.title).toBe('The Hook'),
    );
    act(() => {
      result.current.updateHighlightTitle('h1', 'Edited Hook Title');
      result.current.updateHighlightScript('h1', 'Edited hook script');
    });
    await act(async () => {
      tokenReader = vi.fn();
      rerender();
    });
    act(() => {
      result.current.setAvatarId('avatar');
      result.current.setVoiceId('voice');
    });
    await act(async () => {
      await result.current.handleGenerate();
    });
    expect(mockGenerateClips.mock.calls).toEqual([
      [
        'project-1',
        expect.objectContaining({
          editedHighlights: [
            {
              id: 'h1',
              title: 'Edited Hook Title',
              script: 'Edited hook script',
              summary: 'Original summary',
            },
          ],
          selectedHighlightIds: ['h1'],
        }),
      ],
    ]);
  });

  it('reloads the same project route when the active organization changes', async () => {
    mockGetProject.mockResolvedValue({ status: 'analyzed' });
    mockGetHookApproval.mockResolvedValue(null);
    mockGetHighlights
      .mockResolvedValueOnce({
        highlights: [{ id: 'h1', title: 'First review' }],
      })
      .mockResolvedValueOnce({
        highlights: [{ id: 'h2', title: 'Second review' }],
      });
    const { result, rerender } = renderHook(() =>
      useStudioClipperPage({ projectId: 'project-1' }),
    );
    await waitFor(() =>
      expect(result.current.editedHighlights[0]?.title).toBe('First review'),
    );
    orgId = 'org-2';
    rerender();
    await waitFor(() =>
      expect(result.current.editedHighlights[0]?.title).toBe('Second review'),
    );
  });

  it('does not expose review controls until analyzed highlights are hydrated', async () => {
    let resolveHighlights:
      | ((value: {
          highlights: Array<{
            clip_type: string;
            end: number;
            id: string;
            start: number;
            summary: string;
            title: string;
            virality_score: number;
          }>;
          status: string;
        }) => void)
      | undefined;

    mockGetProject.mockResolvedValue({
      status: 'analyzed',
      name: 'Persisted source title',
      sourceVideoUrl: 'https://youtu.be/dQw4w9WgXcQ',
      transcriptText: 'Persisted source transcript.',
    });
    mockGetHookApproval.mockResolvedValue(null);
    mockGetHighlights.mockReturnValue(
      new Promise((resolve) => {
        resolveHighlights = resolve;
      }),
    );

    const { result } = renderHook(() =>
      useStudioClipperPage({ projectId: 'clipper-project-1' }),
    );

    await waitFor(() => {
      expect(mockGetHighlights).toHaveBeenCalledWith(
        'clipper-project-1',
        expect.any(AbortSignal),
      );
    });

    expect(result.current.isHydrating).toBe(true);
    expect(result.current.project).toBeNull();

    await act(async () => {
      resolveHighlights?.({
        highlights: [
          {
            clip_type: 'hook',
            end: 8,
            id: 'highlight-1',
            start: 0,
            summary: 'Original summary',
            title: 'The Hook',
            virality_score: 92,
          },
        ],
        status: 'analyzed',
      });
    });

    await waitFor(() => {
      expect(result.current.isHydrating).toBe(false);
      expect(result.current.step).toBe('review');
      expect(result.current.editedHighlights).toEqual([
        expect.objectContaining({ id: 'highlight-1', title: 'The Hook' }),
      ]);
      expect(result.current.selectedIds).toEqual(new Set(['highlight-1']));
    });
    expect(result.current.project).toMatchObject({
      name: 'Persisted source title',
      sourceVideoUrl: 'https://youtu.be/dQw4w9WgXcQ',
      transcriptText: 'Persisted source transcript.',
    });
  });
});

describe('uploaded source', () => {
  async function startUpload() {
    const { result } = renderHook(() => useStudioClipperPage());

    act(() => {
      result.current.setSourceKind('upload');
      result.current.setSourceFile(
        new File(['clip'], 'qa-clip-45s.mp4', { type: 'video/mp4' }),
      );
    });
    await act(async () => {
      await result.current.handleAnalyze();
    });
    return result;
  }

  beforeEach(() => {
    mockPrepareUpload.mockResolvedValue({
      expiresIn: 3600,
      ingredientId: 'ingredient-1',
      projectId: 'pending-project-1',
      publicUrl: 'https://cdn.test/ingredient-1',
      uploadUrl: 'https://uploads.test/ingredient-1',
    });
    mockUpdateProject.mockResolvedValue(undefined);
  });

  it('removes the prepared project and shows the reason when the transfer fails', async () => {
    mockUploadSource.mockRejectedValue(
      new Error('Source upload failed with status 403'),
    );

    const result = await startUpload();

    expect(mockUpdateProject).toHaveBeenCalledWith('pending-project-1', {
      isDeleted: true,
    });
    expect(mockFinalizeUpload).not.toHaveBeenCalled();
    expect(result.current.error).toBe('Source upload failed with status 403');
  });

  it('shows the server reason and leaves cleanup to the server when finalize refuses the file', async () => {
    mockUploadSource.mockResolvedValue(undefined);
    mockFinalizeUpload.mockRejectedValue(
      new Error(
        'The uploaded clip source is not supported audio or video media.',
      ),
    );

    const result = await startUpload();

    expect(result.current.error).toBe(
      'The uploaded clip source is not supported audio or video media.',
    );
    expect(mockUpdateProject).not.toHaveBeenCalled();
  });
});

describe('uploading the file after YouTube refused the link', () => {
  /** Opens the failed project fresh, as after a reload, and uploads a file. */
  async function replace(failed: {
    flow: 'quick' | 'review';
    name?: string;
    settings: Record<string, unknown>;
  }) {
    mockGetProject.mockResolvedValue({
      name: failed.name,
      settings: failed.settings,
      source: { flow: failed.flow, kind: 'youtube', status: 'failed' },
      status: 'failed',
    });
    mockGetHookApproval.mockResolvedValue(null);
    mockPrepareUpload.mockResolvedValue({
      ingredientId: 'ingredient-1',
      projectId: 'uploaded-project-1',
      uploadUrl: 'https://uploads.test/ingredient-1',
    });
    mockUploadSource.mockResolvedValue(undefined);
    mockFinalizeUpload.mockResolvedValue({ status: 'pending' });
    const { result } = renderHook(() =>
      useStudioClipperPage({ projectId: 'refused-project' }),
    );
    await waitFor(() => expect(result.current.isHydrating).toBe(false));
    const file = new File(['clip'], 'talk.mp4', { type: 'video/mp4' });

    await act(async () => {
      await result.current.handleUploadInstead(file);
    });

    return { file, request: mockPrepareUpload.mock.calls[0]?.[0], result };
  }

  afterEach(() => {
    brandConfig = undefined;
  });

  it('starts a new project with the same flow and settings', async () => {
    const { file, request, result } = await replace({
      flow: 'review',
      name: 'Talk',
      settings: { maxClips: 4, minViralityScore: 70, mode: 'raw-cut' },
    });

    expect(request).toMatchObject({
      draftProjectId: undefined,
      filename: 'talk.mp4',
      flow: 'review',
      maxClips: 4,
      minViralityScore: 70,
      mode: 'raw-cut',
      name: undefined,
    });
    expect(mockUploadSource.mock.calls[0]?.[1]).toBe(file);
    expect(mockFinalizeUpload).toHaveBeenCalledWith(
      'uploaded-project-1',
      'ingredient-1',
    );
    expect(result.current.error).toBeNull();
  });

  it.each([
    ['were removed', undefined],
    ['changed', { heygenAvatarId: 'new-avatar', heygenVoiceId: 'new-voice' }],
  ])(
    'keeps the avatar and voice of the failed project when the defaults %s',
    async (_name, defaults) => {
      brandConfig = defaults;

      const { request, result } = await replace({
        flow: 'quick',
        settings: {
          avatarId: 'saved-avatar',
          avatarProvider: 'argil',
          mode: 'avatar',
          voiceId: 'saved-voice',
        },
      });

      expect(result.current.error).toBeNull();
      expect(request).toMatchObject({
        avatarId: 'saved-avatar',
        avatarProvider: 'argil',
        voiceId: 'saved-voice',
      });
    },
  );

  it('uses the brand defaults when the failed project saved none', async () => {
    brandConfig = { heygenAvatarId: 'new-avatar', heygenVoiceId: 'new-voice' };

    const { request } = await replace({
      flow: 'quick',
      settings: { mode: 'avatar' },
    });

    expect(request).toMatchObject({
      avatarId: 'new-avatar',
      avatarProvider: 'heygen',
      voiceId: 'new-voice',
    });
  });

  it.each([
    ['[podcast] Episode 12', '[podcast] Episode 12'],
    ['Renamed episode', '[podcast] Renamed episode'],
  ])('keeps "%s" a podcast', async (name, sent) => {
    const { request } = await replace({
      flow: 'review',
      name,
      settings: { mode: 'raw-cut', preset: 'podcast' },
    });

    expect(request).toMatchObject({ flow: 'review', name: sent });
  });
});

describe('failed projects', () => {
  it('keeps the failure reason when a failed project is reopened', async () => {
    mockGetProject.mockResolvedValue({
      error: 'Avatar provider rejected the job',
      name: 'Quick run',
      settings: { mode: 'avatar' },
      status: 'failed',
    });
    mockGetHookApproval.mockResolvedValue(null);

    const { result } = renderHook(() =>
      useStudioClipperPage({ projectId: 'clipper-project-1' }),
    );

    await waitFor(() => expect(result.current.isHydrating).toBe(false));
    expect(result.current.step).toBe('progress');
    expect(result.current.project).toMatchObject({
      error: 'Avatar provider rejected the job',
      status: 'failed',
    });
  });
});

describe('draft projects', () => {
  const draftProject = {
    draft: {
      sourceKind: 'youtube',
      updatedAt: '2026-09-28T12:00:00.000Z',
      youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    },
    settings: { maxClips: 7, minViralityScore: 64, mode: 'raw-cut' },
    status: 'draft',
  };

  beforeEach(() => {
    mockGetHookApproval.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('restores the saved source and settings on reload without re-saving them', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockGetProject.mockResolvedValue(draftProject);

    const { result } = renderHook(() =>
      useStudioClipperPage({ projectId: 'draft-1' }),
    );

    await waitFor(() => {
      expect(result.current.isHydrating).toBe(false);
      expect(result.current.step).toBe('input');
    });
    expect(result.current.youtubeUrl).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(result.current.sourceKind).toBe('youtube');
    expect(result.current.maxClips).toBe(7);
    expect(result.current.minViralityScore).toBe(64);
    expect(result.current.generationMode).toBe('raw-cut');
    expect(result.current.project).toMatchObject({
      projectId: 'draft-1',
      status: 'draft',
    });
    expect(mockGetHighlights).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CLIPPER_DRAFT_AUTOSAVE_DELAY_MS + 200);
    });
    expect(mockSaveDraft).not.toHaveBeenCalled();
  });

  it('restores an upload draft by filename and waits for the file again', async () => {
    mockGetProject.mockResolvedValue({
      ...draftProject,
      draft: {
        filename: 'podcast.mp4',
        sourceKind: 'upload',
        updatedAt: '2026-09-28T12:00:00.000Z',
      },
    });

    const { result } = renderHook(() =>
      useStudioClipperPage({ projectId: 'draft-1' }),
    );

    await waitFor(() => {
      expect(result.current.sourceKind).toBe('upload');
    });
    expect(result.current.draftFilename).toBe('podcast.mp4');
    expect(result.current.sourceFile).toBeNull();
  });

  it('autosaves form changes within two seconds', async () => {
    mockGetProject.mockResolvedValue(draftProject);

    const { result } = renderHook(() =>
      useStudioClipperPage({ projectId: 'draft-1' }),
    );
    await waitFor(() => {
      expect(result.current.step).toBe('input');
    });

    const changedAt = Date.now();
    act(() => {
      result.current.setYoutubeUrl('https://youtu.be/aaaaaaaaaaa');
      result.current.setMaxClips(12);
    });

    await waitFor(
      () => {
        expect(mockSaveDraft).toHaveBeenCalledWith('draft-1', {
          filename: undefined,
          maxClips: 12,
          minViralityScore: 64,
          mode: 'raw-cut',
          sourceKind: 'youtube',
          youtubeUrl: 'https://youtu.be/aaaaaaaaaaa',
        });
      },
      { timeout: 2_000 },
    );
    expect(Date.now() - changedAt).toBeLessThan(2_000);
    expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(result.current.draftSaveState).toBe('saved');
    });
  });

  it('saves a revert made while the previous autosave was in flight', async () => {
    mockGetProject.mockResolvedValue(draftProject);
    let finishFirstSave: (() => void) | undefined;
    mockSaveDraft.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirstSave = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useStudioClipperPage({ projectId: 'draft-1' }),
    );
    await waitFor(() => {
      expect(result.current.step).toBe('input');
    });

    act(() => {
      result.current.setMaxClips(12);
    });
    await waitFor(
      () => {
        expect(mockSaveDraft).toHaveBeenCalledTimes(1);
      },
      { timeout: 2_000 },
    );
    expect(mockSaveDraft.mock.calls[0]?.[1]).toMatchObject({ maxClips: 12 });

    // Back to the saved value while the save of 12 is still running.
    act(() => {
      result.current.setMaxClips(7);
    });
    await act(async () => {
      finishFirstSave?.();
    });

    await waitFor(
      () => {
        expect(mockSaveDraft).toHaveBeenCalledTimes(2);
      },
      { timeout: 2_000 },
    );
    expect(mockSaveDraft.mock.calls[1]?.[1]).toMatchObject({ maxClips: 7 });
    await waitFor(() => {
      expect(result.current.draftSaveState).toBe('saved');
    });
  });

  it('starts analysis on the draft in place', async () => {
    mockGetProject.mockResolvedValue(draftProject);
    mockAnalyzeVideo.mockResolvedValue({ projectId: 'draft-1' });
    mockGetHighlights.mockReturnValue(new Promise(() => undefined));

    const { result } = renderHook(() =>
      useStudioClipperPage({ projectId: 'draft-1' }),
    );
    await waitFor(() => {
      expect(result.current.step).toBe('input');
    });

    await act(async () => {
      await result.current.handleAnalyze();
    });

    expect(mockAnalyzeVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        draftProjectId: 'draft-1',
        maxClips: 7,
        youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      }),
    );
    expect(mockPush).not.toHaveBeenCalled();
    expect(result.current.step).toBe('review');
    expect(result.current.project).toMatchObject({
      projectId: 'draft-1',
      status: 'analyzing',
    });
  });
});

const identityDefaults = {
  avatarId: 'saved-heygen-avatar',
  avatarProvider: 'heygen' as const,
  isComplete: true,
  missing: [],
  source: 'brand' as const,
  voiceId: 'saved-heygen-voice',
};

describe('resolveClipperStepFromStatus', () => {
  it('opens completed and generating projects on the results surface', () => {
    expect(resolveClipperStepFromStatus('completed')).toBe('progress');
    expect(resolveClipperStepFromStatus('generating')).toBe('progress');
    expect(resolveClipperStepFromStatus('failed')).toBe('progress');
  });

  it('opens a draft on the setup form', () => {
    expect(resolveClipperStepFromStatus('draft')).toBe('input');
  });

  it('opens analyzed and in-flight analysis on review', () => {
    expect(resolveClipperStepFromStatus('analyzed')).toBe('review');
    expect(resolveClipperStepFromStatus('analyzing')).toBe('review');
    expect(resolveClipperStepFromStatus('pending')).toBe('review');
  });
});

describe('resolveStudioClipperIdentityDefaults', () => {
  const nativeAvatar: HeyGenAvatarRef = {
    version: 1,
    source: 'heygen-look',
    provider: 'heygen',
    lookId: 'native-look',
    groupId: null,
    ownership: 'public',
    label: 'Native look',
    preview: null,
    avatarType: 'studio_avatar',
    supportedEngines: ['avatar_iv'],
    readiness: {
      lookStatus: 'completed',
      groupStatus: null,
      consentStatus: null,
      usable: true,
      reason: null,
    },
    connection: {
      provider: 'heygen',
      kind: 'platform',
      organizationId: 'org-a',
    },
  };
  it('recognizes canonical brand and organization avatar defaults without legacy IDs', () => {
    const settings = {
      defaultAvatarRef: nativeAvatar,
      defaultVoiceRef: {
        source: 'catalog',
        provider: 'HEYGEN',
        externalVoiceId: 'voice-a',
      },
    } as Pick<IOrganizationSetting, 'defaultAvatarRef' | 'defaultVoiceRef'>;
    expect(resolveStudioClipperIdentityDefaults({ settings })).toMatchObject({
      avatarId: 'native-look',
      voiceId: 'voice-a',
      isComplete: true,
      source: 'organization',
    });
    const brand = {
      agentConfig: {
        defaultAvatarRef: { ...nativeAvatar, lookId: 'brand-look' },
      },
    } as Pick<IBrand, 'agentConfig'>;
    expect(
      resolveStudioClipperIdentityDefaults({ settings, selectedBrand: brand }),
    ).toMatchObject({
      avatarId: 'brand-look',
      voiceId: 'voice-a',
      isComplete: true,
      source: 'brand',
    });
  });

  it('prefills saved brand HeyGen avatar and voice defaults', () => {
    const selectedBrand = {
      agentConfig: {
        heygenAvatarId: 'brand-avatar-1',
        heygenVoiceId: 'brand-voice-1',
      },
    } satisfies Pick<IBrand, 'agentConfig'>;

    expect(
      resolveStudioClipperIdentityDefaults({ selectedBrand, settings: null }),
    ).toEqual({
      avatarId: 'brand-avatar-1',
      avatarProvider: 'heygen',
      isComplete: true,
      missing: [],
      source: 'brand',
      voiceId: 'brand-voice-1',
    });
  });

  it('combines saved brand avatar with organization HeyGen voice ref', () => {
    const selectedBrand = {
      agentConfig: {
        heygenAvatarId: 'brand-avatar-2',
      },
    } satisfies Pick<IBrand, 'agentConfig'>;
    const settings = {
      defaultVoiceRef: {
        externalVoiceId: 'org-voice-2',
        provider: 'heygen',
        source: 'catalog',
      },
    } satisfies Pick<IOrganizationSetting, 'defaultVoiceRef'>;

    expect(
      resolveStudioClipperIdentityDefaults({ selectedBrand, settings }),
    ).toEqual({
      avatarId: 'brand-avatar-2',
      avatarProvider: 'heygen',
      isComplete: true,
      missing: [],
      source: 'brand',
      voiceId: 'org-voice-2',
    });
  });

  it('ignores non-HeyGen voice refs for direct clip generation', () => {
    const selectedBrand = {
      agentConfig: {
        heygenAvatarId: 'brand-avatar-3',
        defaultVoiceRef: {
          externalVoiceId: 'elevenlabs-voice-3',
          provider: 'elevenlabs',
          source: 'catalog',
        },
      },
    } satisfies Pick<IBrand, 'agentConfig'>;

    expect(
      resolveStudioClipperIdentityDefaults({ selectedBrand, settings: null }),
    ).toEqual({
      avatarId: 'brand-avatar-3',
      avatarProvider: 'heygen',
      isComplete: false,
      missing: ['voice'],
      source: 'brand',
      voiceId: undefined,
    });
  });
});

describe('avatar provider selection', () => {
  it('preserves manually entered IDs when the active provider is selected again', () => {
    expect(
      resolveAvatarProviderSelection({
        avatarProvider: 'argil',
        identityDefaults,
        provider: 'argil',
      }),
    ).toBeNull();
  });

  it('loads HeyGen defaults only when switching back to their provider', () => {
    expect(
      resolveAvatarProviderSelection({
        avatarProvider: 'argil',
        identityDefaults,
        provider: 'heygen',
      }),
    ).toEqual({
      avatarId: 'saved-heygen-avatar',
      voiceId: 'saved-heygen-voice',
    });
  });
});

describe('quick avatar identity', () => {
  it('does not mix saved HeyGen IDs into an Argil request', () => {
    expect(
      resolveQuickAvatarIdentity({
        avatarId: '',
        avatarProvider: 'argil',
        identityDefaults,
        voiceId: '',
      }),
    ).toEqual({ avatarId: undefined, voiceId: undefined });
  });

  it('preserves saved defaults for HeyGen quick start', () => {
    expect(
      resolveQuickAvatarIdentity({
        avatarId: '',
        avatarProvider: 'heygen',
        identityDefaults,
        voiceId: '',
      }),
    ).toEqual({
      avatarId: 'saved-heygen-avatar',
      voiceId: 'saved-heygen-voice',
    });
  });
});

describe('source retry presentation', () => {
  it.each(['review', 'quick'] as const)(
    'keeps %s source recovery in its actual flow',
    async (flow) => {
      const failedProject = {
        status: 'failed',
        settings: { mode: 'avatar' },
        source: {
          schemaVersion: 1,
          kind: 'youtube',
          flow,
          status: 'failed',
          fingerprint: 'source-fingerprint',
          jobId: 'clipper-analysis-clipper-project-1',
          retryCount: 0,
          maxRetries: 3,
          updatedAt: '2026-10-10T00:00:00Z',
        },
      };
      mockGetProject.mockResolvedValue(failedProject);
      mockRetrySource.mockImplementation(async () => {
        mockGetProject.mockResolvedValue({
          ...failedProject,
          status: 'analyzing',
          source: { ...failedProject.source, status: 'queued', retryCount: 1 },
        });
        mockGetHighlights.mockResolvedValue({
          status: 'analyzing',
          highlights: [],
        });
        return { status: 'queued' };
      });
      mockGetHookApproval.mockResolvedValue(null);
      mockGetHighlights.mockResolvedValue({ status: 'failed', highlights: [] });
      const { result } = renderHook(() =>
        useStudioClipperPage({ projectId: 'clipper-project-1' }),
      );
      await waitFor(() =>
        expect(result.current.project?.status).toBe('failed'),
      );
      await act(async () => {
        await result.current.handleRetrySource();
      });
      expect(mockRetrySource).toHaveBeenCalledWith('clipper-project-1');
      expect(result.current.step).toBe(
        flow === 'review' ? 'review' : 'progress',
      );
      expect(result.current.project?.source?.retryCount).toBe(1);
    },
  );
});
