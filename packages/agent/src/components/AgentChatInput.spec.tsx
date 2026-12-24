import { UploadStatus } from '@genfeedai/contracts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, Suspense, use, useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const storeState = {
  activeThreadId: null as string | null,
  clearComposerSeed: vi.fn(),
  composerSeed: null as {
    content: string;
    nonce: number;
    threadId: string | null;
  } | null,
  threads: [] as Array<{
    id: string;
    brandId?: string | null;
  }>,
  updateThread: vi.fn(
    (threadId: string, patch: { brandId?: string | null }) => {
      storeState.threads = storeState.threads.map((thread) =>
        thread.id === threadId ? { ...thread, ...patch } : thread,
      );
    },
  ),
};

vi.mock('@genfeedai/agent/hooks/use-credential-mentions', () => ({
  useCredentialMentions: () => ({
    mentions: [],
  }),
}));

vi.mock('@genfeedai/agent/hooks/use-content-mentions', () => ({
  useContentMentions: () => ({
    isLoading: false,
    mentions: [
      {
        brandId: 'brand-1',
        contentTitle: 'Launch post',
        contentType: 'post',
        id: 'post-1',
        thumbnailUrl: 'https://cdn.example/launch.jpg',
      },
    ],
  }),
}));

vi.mock('@genfeedai/agent/hooks/use-brand-mentions', () => ({
  useBrandMentions: () => ({ isLoading: false, mentions: [] }),
}));

vi.mock('@genfeedai/agent/hooks/use-team-mentions', () => ({
  useTeamMentions: () => ({ isLoading: false, mentions: [] }),
}));

vi.mock('@genfeedai/agent/hooks/use-microphone-input', () => ({
  useMicrophoneInput: () => ({
    isListening: false,
    isSupported: false,
    isTranscribing: false,
    startListening: vi.fn(),
    stopListening: vi.fn(),
  }),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    organizationId: 'org-1',
    settings: { enabledModelIds: undefined, isVoiceControlEnabled: false },
    settingsLoading: false,
  }),
}));

vi.mock('@genfeedai/agent/stores/agent-chat.store', () => ({
  useAgentChatStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector(storeState),
}));

/** Set by a test that needs the time before the editor's code arrives. */
const editorCode = vi.hoisted(() => ({
  arrival: null as Promise<void> | null,
}));

vi.mock(
  '@genfeedai/agent/components/AgentChatEditor',
  async (importOriginal) => {
    const { default: AgentChatEditor } =
      await importOriginal<
        typeof import('@genfeedai/agent/components/AgentChatEditor')
      >();
    function LateEditor(props: ComponentProps<typeof AgentChatEditor>) {
      if (editorCode.arrival) {
        use(editorCode.arrival);
      }
      return <AgentChatEditor {...props} />;
    }
    return {
      default: (props: ComponentProps<typeof AgentChatEditor>) => (
        <Suspense>
          <LateEditor {...props} />
        </Suspense>
      ),
    };
  },
);

function holdEditorCode(): () => Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  editorCode.arrival = promise;
  return () => act(async () => resolve());
}

import { AgentChatInput } from '@genfeedai/agent/components/AgentChatInput';
import { ConversationComposerShellProvider } from '@genfeedai/agent/components/ConversationComposerShellContext';

function SwapsComposerOnSend() {
  const [hasSent, setHasSent] = useState(false);
  return (
    <ConversationComposerShellProvider
      contextLabel="Conversation"
      draftScopeKey="acme:thread-1:3"
      portalTarget={null}
      shellState="canvas"
    >
      <AgentChatInput
        key={hasSent ? 'thread' : 'empty'}
        onSend={() => {
          setHasSent(true);
          return true;
        }}
      />
    </ConversationComposerShellProvider>
  );
}

describe('AgentChatInput', () => {
  // They load on use; a busy machine can take longer than a test waits.
  beforeAll(async () => {
    await import('@genfeedai/agent/components/AgentChatEditor');
    await import('@genfeedai/agent/components/ContentLibraryPicker');
  });

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    editorCode.arrival = null;
    storeState.activeThreadId = null;
    storeState.composerSeed = null;
    storeState.threads = [];
  });

  it('renders inside the shared prompt bar shell', () => {
    render(<AgentChatInput onSend={vi.fn()} />);

    expect(screen.getByTestId('agent-chat-input-shell')).toBeTruthy();
  });

  it('keeps a send from before the editor and sends the text once', async () => {
    const deliverEditorCode = holdEditorCode();
    const onSend = vi.fn(() => true);
    render(<AgentChatInput onSend={onSend} />);
    const field = screen.getByRole('textbox', { name: 'Conversation prompt' });
    expect(field.tagName).toBe('TEXTAREA');
    const send = screen.getByRole('button', { name: 'Send message' });
    expect(send).toBeDisabled();

    fireEvent.change(field, { target: { value: 'Make a reel' } });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(send).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(send);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field).toHaveValue('Make a reel');
    expect(onSend).not.toHaveBeenCalled();

    await deliverEditorCode();
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Conversation prompt' }),
      ).toHaveTextContent(/^$/),
    );
    expect(onSend.mock.calls).toEqual([
      ['Make a reel', undefined, undefined, expect.anything()],
    ]);
    expect(
      screen.getByRole('button', { name: 'Send message' }),
    ).not.toHaveAttribute('aria-busy');
  });

  it('keeps the text of an early send the host turns down', async () => {
    const deliverEditorCode = holdEditorCode();
    const onSend = vi.fn(() => false);
    render(<AgentChatInput onSend={onSend} />);
    const field = screen.getByRole('textbox', { name: 'Conversation prompt' });
    fireEvent.change(field, { target: { value: 'Make a reel' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    await deliverEditorCode();
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    expect(
      await screen.findByRole('textbox', { name: 'Conversation prompt' }),
    ).toHaveTextContent('Make a reel');
  });

  it('leaves the placeholder to the shared editor, so one that wraps is not cut off', () => {
    render(<AgentChatInput onSend={vi.fn()} />);

    const ownRules = Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .map((rule) => rule.cssText);

    expect(ownRules.some((rule) => rule.includes('.mention'))).toBe(true);
    expect(ownRules.filter((rule) => rule.includes('is-editor-empty'))).toEqual(
      [],
    );
  });

  it('hides the agent-only toolbar controls when the host is not an Agent conversation', () => {
    render(<AgentChatInput isAgentControlsHidden onSend={vi.fn()} />);

    expect(screen.queryByLabelText('Add context')).not.toBeInTheDocument();
    expect(screen.getByTestId('agent-chat-input-shell')).toBeTruthy();
  });

  it('shows an explicit Knowledge selection as a chip that reopens the library', async () => {
    render(
      <AgentChatInput
        knowledgeSection={<section aria-label="Knowledge">Sources</section>}
        knowledgeSelection={{ sourceIds: ['source-1', 'source-2'] }}
        onSend={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole('region', { name: 'Knowledge' }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Knowledge · 2 selected' }),
    );
    expect(
      await screen.findByRole('region', { name: 'Knowledge' }),
    ).toBeInTheDocument();
  });

  it('shows no Knowledge chip while grounding is automatic', () => {
    render(<AgentChatInput knowledgeSelection={{}} onSend={vi.fn()} />);

    expect(
      screen.queryByRole('button', { name: /Knowledge ·/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps the composer contents undimmed when disabled', () => {
    render(<AgentChatInput disabled onSend={vi.fn()} />);

    const shell = screen.getByTestId('agent-chat-input-shell');

    expect(shell).toHaveClass('bg-composer');
    expect(shell.className).not.toMatch(/(^|\s)opacity-/);
  });

  it('uses the shared composer plane with no outer shadow', () => {
    render(<AgentChatInput onSend={vi.fn()} />);

    const shell = screen.getByTestId('agent-chat-input-shell');

    expect(shell).toHaveClass('bg-composer');
    expect(shell).toHaveClass('border', 'border-border');
    expect(shell.className).not.toMatch(/(^|\s)shadow-/);
  });

  it('has no Agent mode picker: approvals follow the organization and brand settings', () => {
    render(<AgentChatInput onSend={vi.fn()} />);

    expect(
      screen.queryByRole('button', { name: /Agent mode/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Add context')).toBeInTheDocument();
  });

  it('renders the stop action within the shell footer when a run is active', () => {
    render(<AgentChatInput onSend={vi.fn()} onStop={vi.fn()} showStop />);

    expect(screen.getByLabelText('Stop agent')).toBeTruthy();
  });

  it('shows queue send beside stop when the composer has text during a run', async () => {
    storeState.composerSeed = {
      content: 'Follow up after this run',
      nonce: 1,
      threadId: null,
    };

    render(
      <AgentChatInput
        onSend={vi.fn()}
        onStop={vi.fn()}
        showStop
        willQueueFollowUp
      />,
    );

    expect(screen.getByLabelText('Stop agent')).toBeTruthy();
    expect(await screen.findByLabelText('Queue follow-up')).toBeTruthy();
  });

  it('fills the draft from a prefill and does not send it', async () => {
    const onSend = vi.fn();

    const { rerender } = render(
      <AgentChatInput
        onSend={onSend}
        prefill={{ content: 'A pitch for a sneaker drop', nonce: 1 }}
      />,
    );

    // The field that holds the editor's place leaves when the editor arrives.
    await waitFor(() => {
      expect(screen.getByRole('textbox')).toHaveTextContent(
        'A pitch for a sneaker drop',
      );
    });
    const editor = screen.getByRole('textbox');
    expect(onSend).not.toHaveBeenCalled();

    rerender(
      <AgentChatInput
        onSend={onSend}
        prefill={{ content: 'A second pitch', nonce: 2 }}
      />,
    );

    await waitFor(() => {
      expect(editor).toHaveTextContent('A second pitch');
    });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('keeps the editor writable while a run is active', async () => {
    render(
      <AgentChatInput
        onSend={vi.fn()}
        onStop={vi.fn()}
        showStop
        willQueueFollowUp
      />,
    );

    const editor = await screen.findByRole('textbox');
    expect(editor).toHaveAttribute('contenteditable', 'true');
    expect(editor).toHaveAttribute('aria-disabled', 'false');
    expect(screen.getByLabelText('Stop agent')).toBeTruthy();
  });

  it('promotes a queued follow-up on empty Enter and no-ops without a queue', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onPromoteQueuedFollowUp = vi.fn();

    const { rerender } = render(
      <AgentChatInput
        hasQueuedFollowUps
        onPromoteQueuedFollowUp={onPromoteQueuedFollowUp}
        onSend={onSend}
        onStop={vi.fn()}
        showStop
        willQueueFollowUp
      />,
    );

    const editor = await screen.findByRole('textbox');
    await user.type(editor, '{Enter}');
    expect(onPromoteQueuedFollowUp).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();

    rerender(
      <AgentChatInput
        onPromoteQueuedFollowUp={onPromoteQueuedFollowUp}
        onSend={onSend}
        onStop={vi.fn()}
        showStop
        willQueueFollowUp
      />,
    );
    await user.type(await screen.findByRole('textbox'), '{Enter}');
    expect(onPromoteQueuedFollowUp).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('blocks enqueue while an attachment is still uploading and keeps the draft', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    storeState.composerSeed = {
      content: 'Send after upload',
      nonce: 2,
      threadId: null,
    };

    render(
      <AgentChatInput
        attachments={[
          {
            id: 'uploading-1',
            kind: 'image',
            name: 'draft.png',
            previewUrl: '',
            status: UploadStatus.UPLOADING,
          },
        ]}
        isUploading
        onSend={onSend}
        willQueueFollowUp
      />,
    );

    const editor = await screen.findByRole('textbox', {
      name: 'Conversation prompt',
    });
    await user.type(editor, '{Enter}');

    expect(onSend).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Wait for attachments to finish uploading, then send again.',
      ),
    ).toBeInTheDocument();
    expect(editor).toHaveTextContent('Send after upload');
  });

  it('does not render a context usage meter', () => {
    render(<AgentChatInput onSend={vi.fn()} />);

    expect(
      screen.queryByTestId('composer-context-usage'),
    ).not.toBeInTheDocument();
  });

  it('keeps plan mode out and exposes the compact attachment control', () => {
    render(<AgentChatInput onSend={vi.fn()} addFiles={vi.fn()} />);

    expect(screen.queryByText(/Plan mode/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Add context')).toBeInTheDocument();
    expect(
      screen.queryByLabelText('Open workspace shortcuts'),
    ).not.toBeInTheDocument();
  });

  it('uses the dock rail treatment without duplicating shell context', () => {
    render(
      <ConversationComposerShellProvider
        contextLabel="Default Workspace · Default Brand"
        draftScopeKey="acme:thread-1:3"
        placement="dock"
        portalTarget={null}
        shellState="canvas"
      >
        <AgentChatInput density="dock" onSend={vi.fn()} />
      </ConversationComposerShellProvider>,
    );

    expect(screen.getByTestId('agent-chat-input-shell')).toHaveClass(
      'rounded-[var(--radius-workspace-composer)]',
    );
    expect(
      screen.queryByText('Default Workspace · Default Brand'),
    ).not.toBeInTheDocument();
    // Dock density is compact: actions control is icon-only (no "Actions" label).
    expect(screen.queryByText('Actions')).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Open workspace shortcuts'),
    ).not.toBeInTheDocument();
    expect(getComputedStyle(screen.getByRole('textbox')).minHeight).toBe(
      '56px',
    );
  });

  it('keeps topbar-owned scope controls and shell context labels out of the prompt bar', () => {
    render(
      <ConversationComposerShellProvider
        contextLabel="Default Workspace · Default Brand"
        draftScopeKey="acme:thread-1:3"
        portalTarget={null}
        scopeControls={<button type="button">Change workspace scope</button>}
        shellState="canvas"
      >
        <AgentChatInput onSend={vi.fn()} />
      </ConversationComposerShellProvider>,
    );

    expect(
      screen.queryByText('Default Workspace · Default Brand'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Change workspace scope' }),
    ).not.toBeInTheDocument();
  });

  it('adds pasted image files to the prompt attachments', () => {
    const addFiles = vi.fn();
    const file = new File(['image'], 'image.png', { type: 'image/png' });

    render(<AgentChatInput onSend={vi.fn()} addFiles={addFiles} />);

    fireEvent.paste(screen.getByTestId('agent-chat-input-shell'), {
      clipboardData: { files: [file] },
    });

    expect(addFiles).toHaveBeenCalledWith([file]);
  });

  it('renders image attachments above the editor with a remove action', () => {
    const removeAttachment = vi.fn();
    const file = new File(['image'], 'image.png', { type: 'image/png' });

    render(
      <AgentChatInput
        onSend={vi.fn()}
        attachments={[
          {
            file,
            id: 'attachment-1',
            kind: 'image',
            name: 'image.png',
            previewUrl: 'blob:image-preview',
            status: UploadStatus.COMPLETED,
          },
        ]}
        removeAttachment={removeAttachment}
      />,
    );

    const removeButton = screen.getByRole('button', {
      name: 'Remove image.png',
    });

    expect(screen.getByAltText('image.png')).toBeInTheDocument();
    fireEvent.click(removeButton);
    expect(removeAttachment).toHaveBeenCalledWith('attachment-1');
  });

  it('presents interrupted attachment recovery without pretending it can upload', () => {
    render(
      <AgentChatInput
        attachments={[
          {
            error: 'Upload was interrupted. Reattach this file to retry.',
            id: 'attachment-1',
            kind: 'video',
            name: 'draft.mp4',
            previewUrl: '',
            status: UploadStatus.FAILED,
          },
        ]}
        onSend={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('draft.mp4: failed')).toBeInTheDocument();
    expect(screen.getByText('Reattach')).toBeInTheDocument();
  });

  it('renders an authorized typed surface reference without changing the draft', () => {
    render(
      <ConversationComposerShellProvider
        contextLabel="Research"
        draftScopeKey="acme:thread-1:3"
        portalTarget={null}
        references={[
          {
            authorization: 'authorized',
            id: 'video-123',
            kind: 'research-trend-video',
            label: 'Three viral hook patterns',
          },
        ]}
        shellState="canvas"
      >
        <AgentChatInput onSend={vi.fn()} />
      </ConversationComposerShellProvider>,
    );

    expect(screen.getByText('Three viral hook patterns')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).not.toHaveTextContent(
      'Three viral hook patterns',
    );
  });

  it('leaves the next composer empty when sending swaps the composer out', async () => {
    // The first message of a conversation replaces the empty-state composer
    // with the thread's: the new one reads the saved draft on mount.
    render(<SwapsComposerOnSend />);

    const user = userEvent.setup();
    await user.type(
      await screen.findByRole('textbox'),
      'schedule my posts for the week',
    );
    fireEvent.click(await screen.findByLabelText('Send message'));

    await waitFor(() => {
      expect(screen.getByRole('textbox')).not.toHaveTextContent(
        'schedule my posts',
      );
    });
  });

  it('dispatches a selected trusted action without clearing or sending the draft', async () => {
    const dispatchAction = vi.fn(() => ({
      message: 'Opened Publishing. Explicit approval is still required.',
      status: 'dispatched' as const,
    }));
    const onSend = vi.fn();

    render(
      <ConversationComposerShellProvider
        contextLabel="Conversation"
        dispatchAction={dispatchAction}
        draftScopeKey="acme:thread-1:3"
        portalTarget={null}
        shellState="canvas"
      >
        <AgentChatInput onSend={onSend} />
      </ConversationComposerShellProvider>,
    );

    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox'), '/publish');
    expect(await screen.findByRole('textbox')).toHaveTextContent('/publish');
    fireEvent.click(await screen.findByLabelText('Send message'));

    await waitFor(() => {
      expect(dispatchAction).toHaveBeenCalledWith(
        expect.objectContaining({
          action: expect.objectContaining({ name: 'publish' }),
        }),
      );
    });
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveTextContent('/publish');
    expect(
      await screen.findByText(
        'Opened Publishing. Explicit approval is still required.',
      ),
    ).toBeInTheDocument();
  });

  it('shows and sends the selected surface artifact as a typed reference', async () => {
    const onSend = vi.fn();
    storeState.composerSeed = {
      content: 'Discuss this selected visual',
      nonce: 1,
      threadId: null,
    };

    render(
      <ConversationComposerShellProvider
        artifactReferences={[
          {
            label: 'Launch visual · v3',
            reference: {
              brandId: 'brand-1',
              kind: 'ingredient',
              organizationId: 'organization-1',
              recordId: 'ingredient-v3',
              serializer: 'ingredient',
            },
          },
        ]}
        brandId="brand-1"
        contextLabel="Studio · Image"
        draftScopeKey="acme:thread-1:3"
        portalTarget={null}
        shellState="canvas"
      >
        <AgentChatInput onSend={onSend} />
      </ConversationComposerShellProvider>,
    );

    expect(screen.getByText('Launch visual · v3')).toBeInTheDocument();
    fireEvent.click(await screen.findByLabelText('Send message'));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        'Discuss this selected visual',
        undefined,
        undefined,
        {
          artifactReferences: [
            {
              brandId: 'brand-1',
              kind: 'ingredient',
              organizationId: 'organization-1',
              recordId: 'ingredient-v3',
              serializer: 'ingredient',
            },
          ],
          brandId: 'brand-1',
          generationMode: 'auto',
        },
      );
    });
  });

  it('exposes selected surface artifact references in the composer context', () => {
    render(
      <ConversationComposerShellProvider
        artifactReferences={[
          {
            brandId: 'brand-1',
            kind: 'post',
            organizationId: 'org-1',
            recordId: 'post-1',
            serializer: 'post',
          },
        ]}
        contextLabel="Brand Workspace overview"
        draftScopeKey="acme:thread-1:3"
        portalTarget={null}
        shellState="canvas"
      >
        <AgentChatInput onSend={vi.fn()} />
      </ConversationComposerShellProvider>,
    );

    // Tray shows the typed reference chip label (no separate "N reference" count).
    expect(screen.getByText('^post:post-1')).toBeInTheDocument();
  });

  it('marks a stale cross-brand post as skipped and accepts the remaining prompt', async () => {
    storeState.activeThreadId = 'thread-bound';
    storeState.threads = [{ id: 'thread-bound', brandId: 'brand-2' }];
    const onSend = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<AgentChatInput onSend={onSend} />);
    fireEvent.pointerDown(screen.getByLabelText('Add context'));
    fireEvent.click(
      await screen.findByRole('menuitem', {
        name: 'Reference library content',
      }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Reference Launch post' }),
    );
    const tile = await screen.findByLabelText(
      'Referenced content: Launch post: Skipped',
    );
    expect(within(tile).getByText('Skipped')).toBeInTheDocument();
    await user.hover(tile);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'brand does not match',
    );
    const editor = screen.getByRole('textbox');
    await user.click(editor);
    await user.type(editor, 'Continue anyway{Enter}');
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend.mock.calls[0]?.[3].artifactReferences).toBeUndefined();
  });

  it('opens the library picker from the reference toolbar control', async () => {
    render(<AgentChatInput onSend={vi.fn()} />);

    fireEvent.pointerDown(screen.getByLabelText('Add context'));
    fireEvent.click(
      await screen.findByRole('menuitem', {
        name: 'Reference library content',
      }),
    );

    expect(
      await screen.findByRole('heading', { name: 'Reference library content' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Reference Launch post' }),
    ).toBeInTheDocument();
  });

  it('attaches a library pick as a removable visual tile (no caret token)', async () => {
    render(<AgentChatInput onSend={vi.fn()} />);

    fireEvent.pointerDown(screen.getByLabelText('Add context'));
    fireEvent.click(
      await screen.findByRole('menuitem', {
        name: 'Reference library content',
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Reference Launch post' }),
    );

    const tray = await screen.findByRole('group', {
      name: 'Composer attachments and references',
    });
    expect(
      within(tray).getByLabelText('Referenced content: Launch post'),
    ).toBeInTheDocument();
    expect(screen.queryByText('^Launch post')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove reference Launch post' }),
    );
    expect(
      screen.queryByLabelText('Referenced content: Launch post'),
    ).not.toBeInTheDocument();
  });

  it('sends the draft when Enter is pressed without a modifier', async () => {
    const onSend = vi.fn();
    storeState.composerSeed = {
      content: 'Ship the composer fix',
      nonce: 1,
      threadId: null,
    };

    render(<AgentChatInput onSend={onSend} />);

    const composer = screen.getByRole('textbox');
    await waitFor(() =>
      expect(composer).toHaveTextContent('Ship the composer fix'),
    );

    fireEvent.keyDown(composer, { key: 'Enter' });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        'Ship the composer fix',
        undefined,
        undefined,
        {
          generationMode: 'auto',
        },
      );
    });
  });

  it('inserts a newline instead of sending on Shift+Enter', async () => {
    const onSend = vi.fn();
    storeState.composerSeed = {
      content: 'First line',
      nonce: 1,
      threadId: null,
    };

    render(<AgentChatInput onSend={onSend} />);

    const composer = screen.getByRole('textbox');
    await waitFor(() => expect(composer).toHaveTextContent('First line'));

    fireEvent.keyDown(composer, { key: 'Enter', shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('adds a line break instead of sending on Cmd/Ctrl+Enter', async () => {
    const onSend = vi.fn();
    storeState.composerSeed = {
      content: 'First line',
      nonce: 1,
      threadId: null,
    };

    render(<AgentChatInput onSend={onSend} />);

    const composer = screen.getByRole('textbox');
    await waitFor(() => expect(composer).toHaveTextContent('First line'));
    const breaksBefore = composer.querySelectorAll('br').length;

    // The editor reads "Mod" as Ctrl outside macOS, which is what jsdom reports.
    fireEvent.keyDown(composer, { ctrlKey: true, key: 'Enter' });

    expect(onSend).not.toHaveBeenCalled();
    expect(composer.querySelectorAll('br').length).toBeGreaterThan(
      breaksBefore,
    );
  });

  it('does not send on Enter when the composer is empty', () => {
    const onSend = vi.fn();

    render(<AgentChatInput onSend={onSend} />);

    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('does not send on Enter while an IME composition is active', async () => {
    const onSend = vi.fn();
    storeState.composerSeed = {
      content: 'こんにちは',
      nonce: 1,
      threadId: null,
    };

    render(<AgentChatInput onSend={onSend} />);

    const composer = screen.getByRole('textbox');
    await waitFor(() => expect(composer).toHaveTextContent('こんにちは'));

    fireEvent.compositionStart(composer);
    fireEvent.keyDown(composer, {
      isComposing: true,
      key: 'Enter',
      keyCode: 229,
    });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('does not send on Enter when the composer is disabled', async () => {
    const onSend = vi.fn();
    storeState.composerSeed = {
      content: 'Held while disabled',
      nonce: 1,
      threadId: null,
    };

    render(<AgentChatInput disabled onSend={onSend} />);

    const composer = screen.getByRole('textbox');
    await waitFor(() =>
      expect(composer).toHaveTextContent('Held while disabled'),
    );

    fireEvent.keyDown(composer, { key: 'Enter' });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('routes Enter only to the focused composer when two are mounted', async () => {
    const onSendFirst = vi.fn();
    const onSendSecond = vi.fn();
    storeState.composerSeed = {
      content: 'Route to the focused composer',
      nonce: 1,
      threadId: null,
    };

    render(
      <>
        <AgentChatInput onSend={onSendFirst} />
        <AgentChatInput onSend={onSendSecond} />
      </>,
    );

    const composers = screen.getAllByRole('textbox');
    expect(composers).toHaveLength(2);
    await waitFor(() =>
      expect(composers[0]).toHaveTextContent('Route to the focused composer'),
    );

    fireEvent.keyDown(composers[0], { key: 'Enter' });

    await waitFor(() => {
      expect(onSendFirst).toHaveBeenCalledWith(
        'Route to the focused composer',
        undefined,
        undefined,
        {
          generationMode: 'auto',
        },
      );
    });
    expect(onSendSecond).not.toHaveBeenCalled();
  });

  it('changes the empty placeholder to drop it here? while a file is dragged over the prompt bar', async () => {
    const view = render(<AgentChatInput onSend={vi.fn()} />);

    await waitFor(() => {
      expect(
        document.querySelector(
          '[data-placeholder="Ask for help with content, review, or planning…"]',
        ),
      ).toBeTruthy();
    });

    view.rerender(
      <AgentChatInput dragState={{ isActive: true }} onSend={vi.fn()} />,
    );

    await waitFor(() => {
      expect(
        document.querySelector('[data-placeholder="drop it here?"]'),
      ).toBeTruthy();
    });
    expect(screen.queryByText('Drop files here')).not.toBeInTheDocument();
  });

  it('takes focus when it mounts and nothing else is being typed in', async () => {
    render(
      <>
        <button type="button">Open conversation</button>
        <AgentChatInput onSend={vi.fn()} />
      </>,
    );
    screen.getByRole('button', { name: 'Open conversation' }).focus();

    await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus());
  });

  it('leaves focus in the field being typed in when it mounts late', async () => {
    const renderPage = (hasComposer: boolean) => (
      <>
        <input aria-label="Avatar ID" />
        {hasComposer ? <AgentChatInput onSend={vi.fn()} /> : null}
      </>
    );
    const view = render(renderPage(false));
    const field = screen.getByLabelText('Avatar ID');
    field.focus();

    view.rerender(renderPage(true));
    await waitFor(() => expect(screen.getAllByRole('textbox')).toHaveLength(2));
    // The composer schedules its focus for a later frame, and so does the editor.
    for (let frame = 0; frame < 3; frame += 1) {
      await act(
        () =>
          new Promise<void>((resolve) => {
            window.requestAnimationFrame(() => resolve());
          }),
      );
    }

    expect(field).toHaveFocus();
  });

  it.each([0, 1, 2, 3])(
    'leaves focus in a field entered %i frames after it mounts',
    (framesBeforeFocus) => {
      vi.useFakeTimers({
        toFake: ['requestAnimationFrame', 'cancelAnimationFrame'],
      });
      const advanceFrames = (count: number) => {
        for (let frame = 0; frame < count; frame += 1) {
          act(() => {
            vi.advanceTimersToNextFrame();
          });
        }
      };
      try {
        render(
          <>
            <input aria-label="Clip title" />
            <AgentChatInput onSend={vi.fn()} />
          </>,
        );
        expect(screen.getAllByRole('textbox')).toHaveLength(2);
        const field = screen.getByLabelText('Clip title');

        advanceFrames(framesBeforeFocus);
        field.focus();
        advanceFrames(4);

        expect(field).toHaveFocus();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([0, 1, 2, 3])(
    'keeps the context menu open when it is opened %i frames after it mounts',
    async (framesBeforeOpen) => {
      // The editor loads on demand, so load it before controlling the frames.
      const preload = render(<AgentChatInput onSend={vi.fn()} />);
      await screen.findByRole('textbox');
      preload.unmount();

      vi.useFakeTimers({
        toFake: ['requestAnimationFrame', 'cancelAnimationFrame'],
      });
      const advanceFrames = (count: number) => {
        for (let frame = 0; frame < count; frame += 1) {
          act(() => {
            vi.advanceTimersToNextFrame();
          });
        }
      };
      try {
        render(<AgentChatInput onSend={vi.fn()} />);
        expect(screen.getByRole('textbox')).toBeInTheDocument();

        advanceFrames(framesBeforeOpen);
        fireEvent.pointerDown(screen.getByLabelText('Add context'));
        advanceFrames(4);

        fireEvent.click(
          screen.getByRole('menuitem', { name: 'Reference library content' }),
        );
        expect(
          screen.getByRole('button', { name: 'Reference Launch post' }),
        ).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('takes focus when it mounts inside the dialog that has focus', async () => {
    render(
      <div data-state="open" role="dialog" tabIndex={-1}>
        <button type="button">Open conversation</button>
        <AgentChatInput onSend={vi.fn()} />
      </div>,
    );
    screen.getByRole('button', { name: 'Open conversation' }).focus();

    await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus());
  });
});
