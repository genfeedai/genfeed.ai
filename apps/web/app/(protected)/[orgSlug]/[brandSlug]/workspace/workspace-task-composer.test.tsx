import { queryClientWrapper } from '@app-tests/query-client.harness';
import { VoiceProvider } from '@genfeedai/contracts';
import type {
  HeyGenAvatarRef,
  IBrandAgentConfig,
} from '@genfeedai/contracts/interfaces';
import { WebSocketPaths } from '@genfeedai/utils/network/websocket.util';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceBrandMentionList } from './workspace-task-brand-mention-list';
import { WorkspaceTaskComposer } from './workspace-task-composer';
import {
  extractBrandMentionMatch,
  getBrandDisplayLabel,
} from './workspace-task-composer.helpers';

interface ComposerBrand {
  agentConfig?: IBrandAgentConfig;
  id: string;
  label: string;
}

/** The signed-in organization and what the API holds for it. */
const world = vi.hoisted(() => ({
  brandContext: {} as {
    brandId: string;
    brands: ComposerBrand[];
    organizationId: string | null;
    selectedBrand: ComposerBrand;
  },
  brandDefaults: {} as Record<string, unknown>,
  errors: [] as string[],
  listeners: new Map<string, (event: object) => void>(),
  prompts: [] as Array<Record<string, unknown>>,
  /** Return an error to have the API refuse an operation. */
  refuse: (_operation: string): unknown => null,
  tasks: [] as Array<Record<string, unknown>>,
  token: 'token' as string | null,
}));

const connection = vi.hoisted(() => ({
  kind: 'platform' as const,
  organizationId: 'org-1',
  provider: 'heygen' as const,
}));
const avatarRef = vi.hoisted(
  (): HeyGenAvatarRef => ({
    avatarType: 'avatar',
    connection,
    groupId: null,
    label: 'Ada',
    lookId: 'avatar-1',
    ownership: 'public',
    preview: null,
    provider: 'heygen',
    readiness: {
      consentStatus: null,
      groupStatus: null,
      lookStatus: 'completed',
      reason: null,
      usable: true,
    },
    source: 'heygen-look',
    supportedEngines: ['AvatarIV'],
    version: 1,
  }),
);
const voiceRef = {
  connection,
  externalVoiceId: 'voice-1',
  label: 'Calm',
  ownership: 'public' as const,
  preview: null,
  provider: VoiceProvider.HEYGEN,
  source: 'catalog' as const,
};

const services = vi.hoisted(() => {
  const perform = (operation: string) => {
    const refusal = world.refuse(operation);
    if (refusal) throw refusal;
  };
  return {
    brands: {
      updateAgentConfig: async (brandId: string, defaults: object) => {
        perform('saveDefaults');
        world.brandDefaults[brandId] = defaults;
      },
    },
    clones: {
      getClonedVoices: async () => {
        perform('clones');
        return [
          {
            id: 'voice-cloned',
            metadataLabel: 'Narrator',
            provider: 'elevenlabs',
          },
        ];
      },
    },
    heygen: {
      fetchAvatarPage: async ({ ownership }: { ownership: string }) => {
        perform(`avatars:${ownership}`);
        return {
          avatars:
            ownership === 'public'
              ? [
                  {
                    avatarId: 'avatar-1',
                    avatarRef,
                    name: 'Ada',
                    preview: null,
                  },
                ]
              : [],
          nextCursor: null,
          ownership,
        };
      },
      fetchVoices: async () => [
        {
          connection,
          name: 'Calm',
          ownership: 'public',
          preview: null,
          voiceId: 'voice-1',
        },
      ],
    },
    prompts: {
      post: async (prompt: Record<string, unknown>) => {
        perform('enhance');
        world.prompts.push({ ...prompt });
        return { id: `prompt-${world.prompts.length}` };
      },
    },
    tasks: {
      createTask: async (task: Record<string, unknown>) => {
        perform('createTask');
        world.tasks.push(task);
        return { ...task, id: `task-${world.tasks.length}` };
      },
    },
    viewer: {
      getToken: async () => world.token,
      orgId: 'org-1',
      sessionId: 'session-1',
      userId: 'user-1',
    },
  };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => services.viewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getCatalog,
}));
const getCatalog = async () => services.heygen;
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => world.brandContext,
}));
vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: (getToken: () => Promise<string | null>) => getToken(),
}));
const subscribe = (path: string, listener: (event: object) => void) => {
  world.listeners.set(path, listener);
  return () => world.listeners.delete(path);
};
vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ subscribe }),
}));
vi.mock('@services/content/prompts.service', () => ({
  PromptsService: { getInstance: () => services.prompts },
}));
vi.mock('@services/ingredients/voice-clone.service', () => ({
  VoiceCloneService: { getInstance: () => services.clones },
}));
vi.mock('@services/management/tasks.service', () => ({
  TasksService: { getInstance: () => services.tasks },
}));
vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: () => services.brands },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (text: string) => {
        world.errors.push(text);
      },
    }),
  },
}));
vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));
// The prompt editor has its own specs; a textarea can be typed into here.
vi.mock('@ui/prompt-editor/PromptEditor', () => ({
  default: ({
    ariaLabel,
    onSubmit,
    onValueChange,
    value,
  }: {
    ariaLabel: string;
    onSubmit: () => void;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          onSubmit();
        }
      }}
    />
  ),
}));

/** The page that opens the composer and lists what it created. */
function TaskPage() {
  const [isOpen, setIsOpen] = useState(true);
  const [created, setCreated] = useState<string[]>([]);
  return (
    <>
      <ul aria-label="Created tasks">
        {created.map((id) => (
          <li key={id}>{id}</li>
        ))}
      </ul>
      <WorkspaceTaskComposer
        open={isOpen}
        onOpenChange={setIsOpen}
        onTaskCreated={({ id }) => setCreated((ids) => [...ids, id])}
      />
    </>
  );
}
const openComposer = () =>
  render(<TaskPage />, { wrapper: queryClientWrapper() });

const request = () => screen.getByRole('textbox', { name: 'Task request' });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => userEvent.click(button(name));
const write = async (text: string) => {
  await userEvent.clear(request());
  await userEvent.type(request(), text);
};
const create = () => press(/^Create Task/);
async function choose(select: string, option: string) {
  await userEvent.click(screen.getByRole('combobox', { name: select }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}
/** Opens Facecam and waits until its avatars and voices are in. */
async function chooseFacecam() {
  await choose('Output type', 'Facecam');
  await waitFor(() =>
    expect(screen.queryByText('Loading avatars & voices…')).toBeNull(),
  );
}
const answerPrompt = (index: number, event: object) =>
  act(async () =>
    world.listeners.get(WebSocketPaths.prompt(`prompt-${index}`))?.(event),
  );
const createdTasks = () =>
  within(screen.getByRole('list', { name: 'Created tasks', hidden: true }))
    .queryAllByRole('listitem', { hidden: true })
    .map(({ textContent }) => textContent);

/** Mentions a brand in the real target field, as its @ menu does. */
async function mentionBrand(attrs: { id: string; label?: string }) {
  const field = (await screen.findByLabelText(
    'Target brand',
  )) as HTMLElement & {
    editor: Editor;
  };
  act(() => {
    field.editor.commands.insertContent({ attrs, type: 'mention' });
  });
}

describe('WorkspaceTaskComposer', () => {
  beforeEach(() => {
    const moonrise = {
      agentConfig: { defaultAvatarRef: avatarRef, defaultVoiceRef: voiceRef },
      id: 'brand-1',
      label: 'Moonrise Studio',
    };
    Object.assign(world, {
      brandContext: {
        brandId: 'brand-1',
        brands: [moonrise, { id: 'brand-2', label: 'Solar Studio' }],
        organizationId: 'org-1',
        selectedBrand: moonrise,
      },
      brandDefaults: {},
      errors: [],
      prompts: [],
      refuse: () => null,
      tasks: [],
      token: 'token',
    });
    world.listeners.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates the task it describes and closes', async () => {
    openComposer();

    await create();
    expect(
      screen.getByText('Describe what you want Genfeed to create.'),
    ).toBeVisible();
    expect(world.tasks).toEqual([]);

    await write('Write a launch brief');
    await create();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(world.tasks).toEqual([
      {
        brandId: 'brand-1',
        outputType: 'ingredient',
        request: 'Write a launch brief',
        title: 'Write a launch brief',
      },
    ]);
    expect(createdTasks()).toEqual(['task-1']);
  });

  it('stays open, emptied, to add another task', async () => {
    openComposer();
    await write('First');
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Add another task' }),
    );

    await create();

    await waitFor(() => expect(request()).toHaveValue(''));
    expect(createdTasks()).toEqual(['task-1']);
  });

  it.each([
    ['Research', 'Research this request for Moonrise Studio', 'Research brief'],
    ['Trends', 'Analyze current trends relevant to', 'Trends report'],
  ])('asks for a report in %s mode', async (mode, request, title) => {
    openComposer();
    await write('Our new niche');
    await choose('Task mode', mode);

    await create();

    await waitFor(() =>
      expect(world.tasks).toEqual([
        {
          brandId: 'brand-1',
          outputType: 'ingredient',
          request: expect.stringMatching(
            new RegExp(`^${request}[\\s\\S]*Focus: Our new niche$`),
          ),
          title: `${title} - Moonrise Studio`,
        },
      ]),
    );
  });

  describe('the target brand', () => {
    it('sends the task to a mentioned brand', async () => {
      openComposer();
      await mentionBrand({ id: 'brand-2', label: 'Solar Studio' });
      expect(screen.getByText('Solar Studio')).toBeVisible();

      await userEvent.type(request(), 'Write a caption{Enter}');

      await waitFor(() =>
        expect(world.tasks).toMatchObject([
          { brandId: 'brand-2', request: 'Write a caption' },
        ]),
      );
    });

    it('goes back to the open brand when cleared', async () => {
      openComposer();
      await mentionBrand({ id: 'brand-2' });
      expect(screen.getByText('brand-2')).toBeVisible();

      await press('Clear');

      expect(screen.getByLabelText('Target brand').textContent).not.toContain(
        'brand-2',
      );
      expect(screen.getByText('Moonrise Studio')).toBeVisible();
      await userEvent.type(request(), 'Write a caption{Enter}');
      await waitFor(() =>
        expect(world.tasks).toMatchObject([{ brandId: 'brand-1' }]),
      );
    });

    it('offers the matching brands, or says there are none', async () => {
      const chosen: unknown[] = [];
      const command = (item: unknown) => chosen.push(item);
      const { rerender } = render(
        <WorkspaceBrandMentionList command={command} items={[]} />,
      );
      expect(screen.getByText('No brands found')).toBeVisible();

      const moonrise = { id: 'brand-1', label: 'Moonrise Studio' };
      rerender(
        <WorkspaceBrandMentionList command={command} items={[moonrise]} />,
      );
      await press('@Moonrise Studio');
      expect(chosen).toEqual([moonrise]);
    });

    it('names a brand by what it has', () => {
      expect(getBrandDisplayLabel({ name: 'Named Brand' })).toBe('Named Brand');
      expect(getBrandDisplayLabel()).toBe('Selected brand');
      expect(extractBrandMentionMatch(null)).toBeNull();
      expect(
        extractBrandMentionMatch({
          content: [{ attrs: { id: 'brand-2', label: ' ' }, type: 'mention' }],
          type: 'doc',
        }),
      ).toEqual({ id: 'brand-2', label: 'Brand' });
    });
  });

  describe('enhancing the request', () => {
    it('shows the better request, and can take it back', async () => {
      openComposer();
      await write('Launch brief');

      await press('Enhance');
      expect(button('Enhancing…')).toBeDisabled();
      expect(world.prompts).toMatchObject([
        {
          brandId: 'brand-1',
          organizationId: 'org-1',
          original: 'Launch brief',
          useRAG: true,
        },
      ]);

      await answerPrompt(1, {
        result: 'A launch brief with three hooks',
        status: 'completed',
      });
      expect(request()).toHaveValue('A launch brief with three hooks');

      await press('Undo');
      expect(request()).toHaveValue('Launch brief');
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    });

    it('keeps the request when the enhancement fails', async () => {
      openComposer();
      await write('Launch brief');
      await press('Enhance');

      await answerPrompt(1, { error: 'model down', status: 'failed' });

      expect(world.errors).toEqual([
        'Task enhancement failed. Please try again.',
      ]);
      expect(request()).toHaveValue('Launch brief');
      expect(button('Enhance')).toBeEnabled();
    });

    it('stops waiting for an enhancement that never comes', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      openComposer();
      await write('Launch brief');
      await press('Enhance');

      await act(() => vi.advanceTimersByTimeAsync(30_000));

      expect(world.errors).toEqual([
        'Task enhancement timed out. Please try again.',
      ]);
      expect(button('Enhance')).toBeEnabled();
    });

    it.each([
      ['refused', 'prompt failed'],
      ['signed out', 'Authentication token unavailable.'],
      ['without an organization', 'Organization context unavailable.'],
    ])('explains why it cannot when %s', async (reason, message) => {
      if (reason === 'refused') world.refuse = () => new Error(message);
      if (reason === 'signed out') world.token = null;
      if (reason === 'without an organization')
        world.brandContext.organizationId = null;
      openComposer();
      await write('Launch brief');

      await press('Enhance');

      expect(await screen.findByText(message)).toBeVisible();
      expect(button('Enhance')).toBeEnabled();
      expect(world.prompts).toEqual([]);
    });
  });

  describe('a facecam task', () => {
    it('uses the avatar and voice of the brand, and can keep them', async () => {
      openComposer();
      await write('Record an intro');
      await chooseFacecam();
      await userEvent.click(
        screen.getByRole('checkbox', { name: 'Save as brand default' }),
      );

      await create();

      await waitFor(() => expect(createdTasks()).toEqual(['task-1']));
      expect(world.tasks).toMatchObject([
        { avatarRef, outputType: 'facecam', voiceRef },
      ]);
      expect(world.brandDefaults).toEqual({
        'brand-1': { defaultAvatarRef: avatarRef, defaultVoiceRef: voiceRef },
      });
    });

    it('is created with a cloned voice even if the default cannot be saved', async () => {
      world.refuse = (operation) =>
        operation === 'saveDefaults' ? new Error('down') : null;
      openComposer();
      await write('Record an intro');
      await chooseFacecam();
      await choose('Voice', '[elevenlabs] Narrator');
      await userEvent.click(
        screen.getByRole('checkbox', { name: 'Save as brand default' }),
      );

      await create();

      await waitFor(() => expect(createdTasks()).toEqual(['task-1']));
      expect(world.tasks[0]).toMatchObject({
        voiceId: 'voice-cloned',
        voiceProvider: 'elevenlabs',
      });
      expect(world.tasks[0].voiceRef).toBeUndefined();
      expect(world.brandDefaults).toEqual({});
    });

    it('leaves the choice to the server when the brand has none', async () => {
      world.brandContext.selectedBrand = {
        id: 'brand-1',
        label: 'Moonrise Studio',
      };
      openComposer();
      await write('Record an intro');
      await chooseFacecam();

      await create();

      await waitFor(() => expect(world.tasks).toHaveLength(1));
      expect(world.tasks[0].outputType).toBe('facecam');
      expect(world.tasks[0].avatarRef).toBeUndefined();
      expect(world.tasks[0].voiceRef).toBeUndefined();
      expect(world.tasks[0].voiceId).toBeUndefined();
    });

    it('asks for another avatar when the saved one cannot be loaded', async () => {
      world.refuse = (operation) =>
        operation === 'avatars:public' ? new Error('down') : null;
      openComposer();
      await write('Record an intro');
      await chooseFacecam();
      expect(
        screen.getByText(/HeyGen public avatars could not be loaded/),
      ).toBeVisible();

      await create();

      expect(
        screen.getByText('Reselect an available avatar and voice.'),
      ).toBeVisible();
      expect(world.tasks).toEqual([]);
    });

    it('still works when cloned voices cannot be loaded', async () => {
      world.refuse = (operation) =>
        operation === 'clones' ? new Error('down') : null;
      openComposer();
      await write('Record an intro');
      await chooseFacecam();

      await create();

      await waitFor(() => expect(world.tasks).toMatchObject([{ voiceRef }]));
    });
  });

  it('keeps the request when the task cannot be created', async () => {
    openComposer();
    await write('Write a launch brief');

    world.token = null;
    await create();
    expect(
      await screen.findByText('Authentication token unavailable.'),
    ).toBeVisible();

    world.token = 'token';
    world.refuse = () => new Error('create failed');
    await create();
    expect(await screen.findByText('create failed')).toBeVisible();

    expect(request()).toHaveValue('Write a launch brief');
    expect(createdTasks()).toEqual([]);

    await press('Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
