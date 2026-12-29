import { expectModelLogo } from '@app-tests/model-logo.helpers';
import { LinkCategory } from '@genfeedai/contracts';
import { Brand } from '@models/organization/brand.model';
import type { BrandWritingVoiceEditorProps } from '@props/pages/brand-detail.props';
import { render, screen, waitFor } from '@testing-library/react';
import BrandWritingVoiceEditor from '@/features/brands/components/brand-kit/writing-voice/BrandWritingVoiceEditor';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  errorMock,
  generateBrandVoiceMock,
  refreshBrandsMock,
  successMock,
  updateAgentConfigMock,
  warningMock,
} = vi.hoisted(() => ({
  errorMock: vi.fn(),
  generateBrandVoiceMock: vi.fn(),
  refreshBrandsMock: vi.fn().mockResolvedValue(undefined),
  successMock: vi.fn(),
  updateAgentConfigMock: vi.fn().mockResolvedValue(undefined),
  warningMock: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    refreshBrands: refreshBrandsMock,
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    generateBrandVoice: generateBrandVoiceMock,
    updateAgentConfig: updateAgentConfigMock,
  }),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    settings: {
      enabledModelIds: ['model-1'],
    },
  }),
}));

vi.mock('@/features/workflows/hooks/useWorkflowModelCatalog', () => ({
  useWorkflowModelCatalog: () => ({
    hasError: false,
    isLoading: false,
    models: [
      {
        category: 'text',
        id: 'model-1',
        key: 'openai/gpt-5.6-luna',
        label: 'Luna',
      },
      {
        capabilities: ['brand-ocr'],
        category: 'text',
        id: 'model-2',
        key: 'vendor/ocr',
        label: 'Image reader',
      },
    ],
  }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: errorMock,
      success: successMock,
      warning: warningMock,
    }),
  },
}));

describe('BrandWritingVoiceEditor', () => {
  const onRefreshBrand = vi.fn().mockResolvedValue(undefined);

  const sufficientCorpus = {
    dateRange: { from: '2026-06-01', to: '2026-09-20' },
    isSufficient: true,
    label:
      'own posts: 42 samples (30 replies, 12 original) from twitter, 2026-06-01 to 2026-09-20',
    minimumSampleCount: 10,
    originalCount: 12,
    originCounts: { 'own-account': 42, pasted: 0, 'published-post': 0 },
    platforms: ['twitter'],
    replyCount: 30,
    sampleCount: 42,
  };

  const generatedProfile = {
    audience: ['founders'],
    corpus: sufficientCorpus,
    doNotSoundLike: ['hype'],
    exemplarTexts: [
      'shipped it, docs later',
      'nah, ship the boring version first',
    ],
    hashtags: ['#acme'],
    messagingPillars: ['clarity', 'proof'],
    prompting: { conversationStarters: [], seeds: [] },
    sampleOutput: 'A sharp, practical founder post.',
    strategy: { goals: ['awareness'], topics: ['product'] },
    style: 'plainspoken',
    taglines: ['Ship systems'],
    tone: 'confident',
    values: ['honesty'],
    writingRules: [
      'Keep replies short, under ~90 characters',
      'Never use em dashes',
    ],
  };

  const brand = new Brand({
    id: 'brand-1',
    slug: 'acme',
    description: 'Acme brand',
    fontFamily: 'MONTSERRAT_REGULAR',
    primaryColor: '#000000',
    secondaryColor: '#ffffff',
    backgroundColor: '#000000',
    agentConfig: {
      platformOverrides: {},
      strategy: {
        contentTypes: [],
        frequency: '',
        goals: [],
        platforms: [],
      },
      voice: {
        audience: [],
        style: 'direct',
        tone: 'steady',
        values: [],
      },
    },
    label: 'Acme',
    links: [
      {
        category: LinkCategory.WEBSITE,
        id: 'link-1',
        brandId: 'brand-1',
        isDeleted: false,
        createdAt: '2026-10-06T00:00:00Z',
        updatedAt: '2026-10-06T00:00:00Z',
        label: 'Website',
        url: 'https://acme.example',
      },
    ],
  });

  beforeEach(() => {
    vi.clearAllMocks();
    updateAgentConfigMock.mockResolvedValue(undefined);
    generateBrandVoiceMock.mockResolvedValue(generatedProfile);
  });

  it('names the saved content model beside its maker logo', () => {
    render(
      <BrandWritingVoiceEditor
        brand={
          new Brand({
            ...brand,
            agentConfig: {
              ...brand.agentConfig,
              defaultModel: 'openai/gpt-5.6-luna',
            },
          })
        }
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    const control = screen.getByRole('combobox', {
      name: 'Brand agent text model override',
    });
    expect(control).toHaveTextContent('Luna');
    expectModelLogo(control, 'openai');
  });

  it('shows a saved image-reading content model as unset', () => {
    render(
      <BrandWritingVoiceEditor
        brand={
          new Brand({
            ...brand,
            agentConfig: {
              ...brand.agentConfig,
              defaultModel: 'vendor/ocr',
            },
          })
        }
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    expect(
      screen.getByRole('combobox', { name: 'Brand agent text model override' }),
    ).not.toHaveTextContent(/vendor\/ocr|Image reader/);
  });

  it('renders inline fields and keeps select controls without a Save button', () => {
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Manage' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /^Brand voice$/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /^Voice fields$/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Persona' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Messaging Pillars' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tone' })).toHaveTextContent(
      'steady',
    );
    expect(
      screen.getByRole('combobox', {
        name: 'Brand agent text model override',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Generate' }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole('button', { name: 'Save' }),
    ).not.toBeInTheDocument();
  });

  it('shows the saved brand model by name', async () => {
    render(
      <BrandWritingVoiceEditor
        brand={
          new Brand({
            ...brand,
            agentConfig: { defaultModel: 'openai/gpt-5.6-luna' },
          })
        }
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    const modelPicker = screen.getByRole('combobox', {
      name: 'Brand agent text model override',
    });
    await waitFor(() => expect(modelPicker).toHaveTextContent(/^Luna$/));
  });

  it('names the voice section without labeling agent defaults as brand voice', () => {
    const { unmount } = render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
        section="voice"
      />,
    );

    expect(
      screen.getByRole('heading', { name: /^Brand voice$/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /^Voice fields$/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /^Persona$/ }),
    ).not.toBeInTheDocument();
    unmount();

    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
        section="agent"
      />,
    );

    expect(
      screen.queryByRole('heading', { name: /^Brand voice$/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /^Voice fields$/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /^Persona$/ }),
    ).toBeInTheDocument();
  });

  it('auto-saves a committed field with only the changed keys', async () => {
    const user = userEvent.setup();
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Messaging Pillars' }));
    const editor = screen.getByRole('textbox', {
      name: 'Messaging Pillars',
    });
    await user.clear(editor);
    await user.type(editor, 'clarity, proof');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(updateAgentConfigMock).toHaveBeenCalledWith('brand-1', {
        voice: { messagingPillars: ['clarity', 'proof'] },
      });
    });

    expect(refreshBrandsMock).toHaveBeenCalledOnce();
    expect(onRefreshBrand).toHaveBeenCalledOnce();
    expect(successMock).not.toHaveBeenCalled();
  });

  it.each([
    ['Offers', 'free trial, annual plan', 'strategy', 'offers'],
    ['Competitors', 'Acme, Globex', 'strategy', 'competitors'],
    ['Hashtags', '#buildinpublic, #aitools', 'voice', 'hashtags'],
  ])('saves the %s field inline', async (label, typed, section, key) => {
    const user = userEvent.setup();
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getByRole('button', { name: label }));
    await user.type(screen.getByRole('textbox', { name: label }), typed);
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(updateAgentConfigMock).toHaveBeenCalledWith('brand-1', {
        [section]: { [key]: typed.split(', ') },
      });
    });
  });

  it('shows the stored offers, competitors and hashtags', () => {
    render(
      <BrandWritingVoiceEditor
        brand={
          new Brand({
            ...brand,
            agentConfig: {
              strategy: {
                competitors: ['Globex'],
                offers: ['Free trial'],
              },
              voice: { hashtags: ['#acme'] },
            },
          })
        }
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    expect(screen.getByRole('button', { name: 'Offers' })).toHaveTextContent(
      'Free trial',
    );
    expect(
      screen.getByRole('button', { name: 'Competitors' }),
    ).toHaveTextContent('Globex');
    expect(screen.getByRole('button', { name: 'Hashtags' })).toHaveTextContent(
      '#acme',
    );
  });

  it('auto-saves platform override fields as the whole override map', async () => {
    const user = userEvent.setup();
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    // Advanced platform overrides open without changing or saving any field.
    await user.click(
      screen.getByRole('button', { name: 'Platform overrides' }),
    );
    expect(
      screen.getByRole('combobox', { name: 'Platform override channel' }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', {
        name: 'twitter Messaging Pillars Override',
      }),
    );
    const editor = screen.getByRole('textbox', {
      name: 'twitter Messaging Pillars Override',
    });
    await user.clear(editor);
    await user.type(editor, 'speed, practicality');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(updateAgentConfigMock).toHaveBeenCalledWith('brand-1', {
        platformOverrides: {
          twitter: expect.objectContaining({
            strategy: expect.objectContaining({
              platforms: ['twitter'],
            }),
            voice: expect.objectContaining({
              messagingPillars: ['speed', 'practicality'],
            }),
          }),
        },
      });
    });
  });

  it('reverts the inline value and reports an error when saving fails', async () => {
    const user = userEvent.setup();
    updateAgentConfigMock
      .mockRejectedValueOnce(new Error('save failed'))
      .mockRejectedValueOnce(new Error('save failed again'));
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Tone' }));
    const editor = screen.getByRole('textbox', { name: 'Tone' });
    await user.clear(editor);
    await user.type(editor, 'bold');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Tone' })).toHaveTextContent(
        'steady',
      ),
    );
    expect(errorMock).toHaveBeenCalledWith('Failed to save your brand voice', {
      description:
        'Your changes were not saved. Check your connection and try again.',
    });
    expect(refreshBrandsMock).not.toHaveBeenCalled();
    expect(onRefreshBrand).not.toHaveBeenCalled();
  });

  it('serializes quick field saves and preserves both updates', async () => {
    const user = userEvent.setup();
    let resolveFirstSave: (() => void) | undefined;
    updateAgentConfigMock
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirstSave = resolve;
          }),
      )
      .mockResolvedValue(undefined);

    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Tone' }));
    await user.clear(screen.getByRole('textbox', { name: 'Tone' }));
    await user.type(screen.getByRole('textbox', { name: 'Tone' }), 'bold');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(updateAgentConfigMock).toHaveBeenCalledOnce());

    await user.click(screen.getByRole('button', { name: 'Style' }));
    await user.clear(screen.getByRole('textbox', { name: 'Style' }));
    await user.type(screen.getByRole('textbox', { name: 'Style' }), 'concise');
    await user.keyboard('{Enter}');

    expect(updateAgentConfigMock).toHaveBeenCalledOnce();
    resolveFirstSave?.();

    await waitFor(() => expect(updateAgentConfigMock).toHaveBeenCalledTimes(2));
    expect(updateAgentConfigMock).toHaveBeenNthCalledWith(1, 'brand-1', {
      voice: { tone: 'bold' },
    });
    expect(updateAgentConfigMock).toHaveBeenNthCalledWith(2, 'brand-1', {
      voice: { style: 'concise' },
    });
  });

  it('keeps saves from the voice and strategy editors one at a time', async () => {
    const user = userEvent.setup();
    let resolveFirstSave: (() => void) | undefined;
    let inFlight = 0;
    let maxInFlight = 0;
    updateAgentConfigMock.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (!resolveFirstSave) {
        await new Promise<void>((resolve) => {
          resolveFirstSave = resolve;
        });
      }
      inFlight -= 1;
    });

    // The Brand Kit page mounts one editor per section, each with its own form.
    render(
      <>
        <BrandWritingVoiceEditor
          brand={brand}
          brandId="brand-1"
          onRefreshBrand={onRefreshBrand}
          section="voice"
        />
        <BrandWritingVoiceEditor
          brand={brand}
          brandId="brand-1"
          onRefreshBrand={onRefreshBrand}
          section="strategy"
        />
      </>,
    );

    await user.click(screen.getByRole('button', { name: 'Tone' }));
    await user.clear(screen.getByRole('textbox', { name: 'Tone' }));
    await user.type(screen.getByRole('textbox', { name: 'Tone' }), 'bold');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(updateAgentConfigMock).toHaveBeenCalledOnce());

    await user.click(screen.getByRole('button', { name: 'Offers' }));
    await user.type(screen.getByRole('textbox', { name: 'Offers' }), 'trial');
    await user.keyboard('{Enter}');

    // The strategy save waits for the voice save instead of racing it.
    expect(updateAgentConfigMock).toHaveBeenCalledOnce();
    resolveFirstSave?.();

    await waitFor(() => expect(updateAgentConfigMock).toHaveBeenCalledTimes(2));
    expect(maxInFlight).toBe(1);
    // Neither save carries the other editor's field, so neither can undo it.
    expect(updateAgentConfigMock).toHaveBeenNthCalledWith(1, 'brand-1', {
      voice: { tone: 'bold' },
    });
    expect(updateAgentConfigMock).toHaveBeenNthCalledWith(2, 'brand-1', {
      strategy: { offers: ['trial'] },
    });
    expect(errorMock).not.toHaveBeenCalled();
  });

  it('retries a failed save once without reporting an error', async () => {
    const user = userEvent.setup();
    updateAgentConfigMock.mockRejectedValueOnce(new Error('lost the write'));
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Tone' }));
    await user.clear(screen.getByRole('textbox', { name: 'Tone' }));
    await user.type(screen.getByRole('textbox', { name: 'Tone' }), 'bold');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(updateAgentConfigMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onRefreshBrand).toHaveBeenCalledOnce());
    expect(errorMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Tone' })).toHaveTextContent(
      'bold',
    );
  });

  it('keeps a saved field when the refresh after the save fails', async () => {
    const user = userEvent.setup();
    refreshBrandsMock.mockRejectedValueOnce(new Error('refetch aborted'));
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Tone' }));
    await user.clear(screen.getByRole('textbox', { name: 'Tone' }));
    await user.type(screen.getByRole('textbox', { name: 'Tone' }), 'bold');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(refreshBrandsMock).toHaveBeenCalledOnce());
    expect(updateAgentConfigMock).toHaveBeenCalledOnce();
    expect(errorMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Tone' })).toHaveTextContent(
      'bold',
    );
  });

  it('generates voice from brand scan, fills the form, and saves', async () => {
    const user = userEvent.setup();
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getAllByRole('button', { name: 'Generate' })[0]);

    await waitFor(() => {
      expect(generateBrandVoiceMock).toHaveBeenCalledWith('brand-1', {
        brandId: 'brand-1',
        url: 'https://acme.example',
      });
    });

    await waitFor(() => {
      expect(updateAgentConfigMock).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          strategy: expect.objectContaining({
            contentTypes: ['product'],
            goals: ['awareness'],
          }),
          voice: expect.objectContaining({
            audience: ['founders'],
            doNotSoundLike: ['hype'],
            messagingPillars: ['clarity', 'proof'],
            sampleOutput: 'A sharp, practical founder post.',
            style: 'plainspoken',
            tone: 'confident',
            values: ['honesty'],
          }),
        }),
      );
    });

    expect(screen.getByRole('button', { name: 'Tone' })).toHaveTextContent(
      'confident',
    );
    expect(screen.getByRole('button', { name: 'Style' })).toHaveTextContent(
      'plainspoken',
    );
    expect(successMock).toHaveBeenCalledWith(
      'Brand voice generated and saved',
      { description: `Learned from ${sufficientCorpus.label}.` },
    );
    expect(
      screen.getByText(`Voice evidence: ${sufficientCorpus.label}`),
    ).toBeInTheDocument();
  });

  it('edits strategy topics and keeps prompting out of the payload until the brand has it', async () => {
    const user = userEvent.setup();
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Topics' }));
    const editor = screen.getByRole('textbox', { name: 'Topics' });
    await user.type(editor, 'ops, hiring');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(updateAgentConfigMock).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          strategy: expect.objectContaining({ topics: ['ops', 'hiring'] }),
        }),
      );
    });
    expect(updateAgentConfigMock.mock.calls[0]?.[1]).not.toHaveProperty(
      'prompting',
    );
  });

  it('shows stored prompt seeds and starters and saves starter edits', async () => {
    const user = userEvent.setup();
    const brandWithPrompting = {
      ...brand,
      agentConfig: {
        ...brand.agentConfig,
        prompting: {
          conversationStarters: [
            {
              id: 'starter-1',
              intent: 'create' as const,
              label: 'Launch post',
              prompt: 'Draft a launch post',
              topic: 'launches',
            },
          ],
          seeds: [
            {
              angle: 'Behind the scenes',
              audience: 'founders',
              preferredFormats: ['thread'],
              topic: 'ops',
            },
          ],
        },
      },
    } as BrandWritingVoiceEditorProps['brand'];
    render(
      <BrandWritingVoiceEditor
        brand={brandWithPrompting}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Prompt seeds 1 Angle' }),
    ).toHaveTextContent('Behind the scenes');

    await user.click(
      screen.getByRole('button', { name: 'Conversation starters 1 Label' }),
    );
    const editor = screen.getByRole('textbox', {
      name: 'Conversation starters 1 Label',
    });
    await user.clear(editor);
    await user.type(editor, 'Ship notes');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(updateAgentConfigMock).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          prompting: {
            conversationStarters: [
              expect.objectContaining({ id: 'starter-1', label: 'Ship notes' }),
            ],
            seeds: [expect.objectContaining({ topic: 'ops' })],
          },
        }),
      );
    });
  });

  it('adds a conversation starter with a stable id', async () => {
    const user = userEvent.setup();
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Add starter' }));

    await waitFor(() => {
      expect(updateAgentConfigMock).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          prompting: {
            conversationStarters: [
              expect.objectContaining({
                id: expect.stringMatching(/^starter-/),
                intent: 'create',
              }),
            ],
            seeds: [],
          },
        }),
      );
    });
  });

  it('saves verbatim exemplars and measured rules without splitting on commas', async () => {
    const user = userEvent.setup();
    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getAllByRole('button', { name: 'Generate' })[0]);

    await waitFor(() => {
      expect(updateAgentConfigMock).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          voice: expect.objectContaining({
            exemplarTexts: [
              'shipped it, docs later',
              'nah, ship the boring version first',
            ],
            writingRules: [
              'Keep replies short, under ~90 characters',
              'Never use em dashes',
            ],
          }),
        }),
      );
    });
  });

  it('warns with the fix when the own-posts corpus is too thin', async () => {
    const user = userEvent.setup();
    const guidance =
      'Only 3 posts written by this brand were found, which is too few to learn how you write.';
    generateBrandVoiceMock.mockResolvedValueOnce({
      ...generatedProfile,
      corpus: {
        ...sufficientCorpus,
        guidance,
        isSufficient: false,
        label: 'own posts: 3 samples (1 reply, 2 original) from twitter',
        sampleCount: 3,
      },
    });

    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getAllByRole('button', { name: 'Generate' })[0]);

    await waitFor(() =>
      expect(warningMock).toHaveBeenCalledWith(
        'Brand voice saved, but it will not sound like you yet',
        { description: guidance },
      ),
    );
    expect(successMock).not.toHaveBeenCalled();
    expect(screen.getByText(guidance)).toBeInTheDocument();
  });

  /**
   * The classified cause belongs in the description, so the title and the
   * cause render once each in a single toast.
   */
  it('reports the classified cause of a failed generation in one toast', async () => {
    const user = userEvent.setup();
    generateBrandVoiceMock.mockRejectedValueOnce({
      response: {
        data: {
          errors: [
            {
              code: 'incomplete_profile',
              detail: 'The generated brand profile is missing style.',
              meta: { isRetryable: true },
              status: '422',
              title: 'Brand voice generation failed',
            },
          ],
        },
      },
    });

    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getAllByRole('button', { name: 'Generate' })[0]);

    await waitFor(() => expect(errorMock).toHaveBeenCalledTimes(1));
    expect(errorMock).toHaveBeenCalledWith(
      'Failed to generate your brand voice',
      {
        description:
          'The generated profile was missing key details. Try again, or add a website, description, or audience to the brand first.',
      },
    );
    expect(successMock).not.toHaveBeenCalled();
    expect(updateAgentConfigMock).not.toHaveBeenCalled();
  });

  it('falls back to the generic message when the failure carries no code', async () => {
    const user = userEvent.setup();
    generateBrandVoiceMock.mockRejectedValueOnce(new Error('Network Error'));

    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getAllByRole('button', { name: 'Generate' })[0]);

    await waitFor(() => expect(errorMock).toHaveBeenCalledTimes(1));
    expect(errorMock).toHaveBeenCalledWith(
      'Failed to generate your brand voice',
      {
        description: 'Something went wrong. Please try again.',
      },
    );
  });

  it('never renders the server prose in the toast', async () => {
    const user = userEvent.setup();
    generateBrandVoiceMock.mockRejectedValueOnce({
      response: {
        data: {
          errors: [
            { code: 'malformed_output', detail: 'raw-provider-prose-marker' },
          ],
        },
      },
    });

    render(
      <BrandWritingVoiceEditor
        brand={brand}
        brandId="brand-1"
        onRefreshBrand={onRefreshBrand}
      />,
    );

    await user.click(screen.getAllByRole('button', { name: 'Generate' })[0]);

    await waitFor(() => expect(errorMock).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(errorMock.mock.calls[0])).not.toContain(
      'raw-provider-prose-marker',
    );
  });
});
