import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { Platform } from '@genfeedai/contracts';
import type { PostDraftGeneratorProps } from '@genfeedai/props/modals/modal.props';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PostDraftGenerator from '@/components/modals/content/post/PostDraftGenerator';

interface DraftRequest {
  brandId: string;
  format?: string;
  platform: string;
  prompt: string;
  requestKey: string;
}

const world = vi.hoisted(() => ({
  brandId: 'brand-workspace',
  messages: [] as string[],
  server: null as unknown as DraftsServer,
}));

/**
 * Writes and saves one draft per request key: a key it has seen gets the draft
 * it already saved, as the API does.
 */
class DraftsServer {
  readonly drafts: DraftRequest[] = [];
  /** The next request fails with this before a draft is saved. */
  refusal: unknown = null;
  /** The next draft is saved, but its answer never arrives. */
  losesAnswer = false;
  receiptState = 'needs_review';
  gate = Promise.resolve();

  generateDraftText = async (request: DraftRequest) => {
    const { refusal } = this;
    this.refusal = null;
    if (refusal) throw refusal;
    let index = this.drafts.findIndex(
      ({ requestKey }) => requestKey === request.requestKey,
    );
    if (index < 0) index = this.drafts.push(request) - 1;
    if (this.losesAnswer) {
      this.losesAnswer = false;
      throw new Error('connection lost');
    }
    await this.gate;
    return {
      brandedReceipt: {
        compliance: 'unverified',
        id: `receipt-${index + 1}`,
        isReplayed: false,
        revision: 4,
        state: this.receiptState,
      },
      description: `Draft about ${this.drafts[index]?.prompt}`,
      postId: `post-${index + 1}`,
    };
  };
}

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => world.server,
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => world.messages.push(message),
    }),
  },
}));
vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: 'brand',
    href: (path: string) => `/acme/main${path}`,
  }),
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: world.brandId }),
}));
// The TipTap editor needs a real DOM layout; a textarea keeps these tests on
// the generator's own behaviour.
vi.mock('@ui/prompt-editor/PromptEditor', () => ({
  default: ({
    ariaLabel,
    value,
    isDisabled,
    onValueChange,
    onSubmit,
  }: {
    ariaLabel?: string;
    value?: string;
    isDisabled?: boolean;
    onValueChange?: (value: string) => void;
    onSubmit?: () => void;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      disabled={isDisabled}
      onChange={(event) => onValueChange?.(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          onSubmit?.();
        }
      }}
    />
  ),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

/** The composer's editor: it holds the draft it was handed. */
function Host({ isDisabled }: { isDisabled?: boolean }) {
  const [draft, setDraft] = useState<Parameters<
    PostDraftGeneratorProps['onGenerate']
  > | null>(null);
  return (
    <>
      <PostDraftGenerator
        isDisabled={isDisabled}
        onGenerate={(...generated) => setDraft(generated)}
        platform={Platform.TWITTER}
      />
      <output aria-label="Editor">
        {draft ? `${draft[0]} ${JSON.stringify(draft[1])}` : ''}
      </output>
    </>
  );
}

function openGenerator(props: { isDisabled?: boolean } = {}) {
  const user = userEvent.setup();
  const view = render(<Host {...props} />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
  return { ...view, user };
}

const editor = () => screen.getByRole('status', { name: 'Editor' });
const prompt = () =>
  screen.getByRole('textbox', { name: 'What do you want to post about?' });
const generateButton = () =>
  screen.getByRole('button', { name: 'Generate draft' });

describe('PostDraftGenerator', () => {
  beforeEach(() => {
    world.brandId = 'brand-workspace';
    world.messages = [];
    world.server = new DraftsServer();
  });

  it('puts the generated X draft in the editor and saves it under the brand', async () => {
    const { user } = openGenerator();
    expect(generateButton()).toBeDisabled();

    await user.type(prompt(), ' Product launch ');
    await user.click(generateButton());

    await waitFor(() =>
      expect(editor()).toHaveTextContent(
        'Draft about Product launch {"postId":"post-1","receiptId":"receipt-1","receiptState":"needs_review"}',
      ),
    );
    expect(world.server.drafts).toEqual([
      {
        brandId: 'brand-workspace',
        format: undefined,
        platform: Platform.TWITTER,
        prompt: 'Product launch',
        requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    ]);
  });

  it('generates from the keyboard once there is text', async () => {
    const { user } = openGenerator();

    await user.type(prompt(), '{Enter}');
    expect(world.server.drafts).toEqual([]);

    await user.type(prompt(), 'Product launch{Enter}');
    await waitFor(() =>
      expect(editor()).toHaveTextContent('Draft about Product launch'),
    );
  });

  it('keeps the prompt and send button disabled while the host is disabled', () => {
    openGenerator({ isDisabled: true });

    expect(prompt()).toBeDisabled();
    expect(generateButton()).toBeDisabled();
  });

  it.each([
    ['needs_review', /provisional style/, true],
    ['ready', /provisional style/, false],
  ])(
    'links a %s draft to its receipt and says whether it is provisional',
    async (receiptState, note, isShown) => {
      world.server.receiptState = receiptState;
      const { user } = openGenerator();
      await user.type(prompt(), 'Product launch{Enter}');

      const link = await screen.findByRole('link', { name: 'View receipt' });

      expect(link).toHaveAttribute(
        'href',
        expect.stringContaining(
          'receiptId=receipt-1&settings=brand%2Fagent%2Freceipts',
        ),
      );
      expect(screen.queryAllByText(note)).toHaveLength(isShown ? 1 : 0);
    },
  );

  it.each([
    ['reference_post_unavailable', 'Paste its text'],
    ['brand_identity_integrity_failed', 'approve it again'],
  ])('says what to fix after %s', async (code, advice) => {
    world.server.refusal = { errors: [{ code, status: '422' }] };
    const { user } = openGenerator();

    await user.type(prompt(), 'Remix{Enter}');

    await waitFor(() =>
      expect(world.messages).toEqual([expect.stringContaining(advice)]),
    );
  });

  it('gets the same draft back when the first answer was lost, then a new one', async () => {
    world.server.losesAnswer = true;
    const { user } = openGenerator();
    await user.type(prompt(), 'Launch');
    await user.click(generateButton());
    await waitFor(() => expect(world.messages).toHaveLength(1));

    await user.click(generateButton());
    await waitFor(() => expect(editor()).toHaveTextContent('"post-1"'));
    expect(world.server.drafts).toHaveLength(1);

    await user.click(generateButton());
    await waitFor(() => expect(editor()).toHaveTextContent('"post-2"'));
    expect(world.server.drafts).toHaveLength(2);
  });

  it('writes a new draft when the prompt changed after a lost answer', async () => {
    world.server.losesAnswer = true;
    const { user } = openGenerator();
    await user.type(prompt(), 'Launch{Enter}');
    await waitFor(() => expect(world.messages).toHaveLength(1));

    await user.type(prompt(), ' party{Enter}');

    await waitFor(() =>
      expect(editor()).toHaveTextContent('Draft about Launch party'),
    );
  });

  it('keeps the prompt and the editor after a failed generation', async () => {
    world.server.refusal = new Error('Model unavailable');
    const { user } = openGenerator();

    await user.type(prompt(), 'Launch{Enter}');

    await waitFor(() => expect(world.messages).toHaveLength(1));
    expect(editor()).toBeEmptyDOMElement();
    expect(prompt()).toHaveValue('Launch');
    expect(generateButton()).toBeEnabled();
  });

  it('drops a draft that arrives after the brand was switched', async () => {
    let answer: () => void = () => undefined;
    world.server.gate = new Promise((resolve) => {
      answer = resolve;
    });
    const { rerender, user } = openGenerator();
    await user.type(prompt(), 'Launch{Enter}');
    await screen.findByRole('button', { name: /Generating/ });

    world.brandId = 'brand-other';
    rerender(<Host />);
    await act(async () => answer());

    expect(editor()).toBeEmptyDOMElement();
    expect(screen.queryByRole('link', { name: 'View receipt' })).toBeNull();
    expect(generateButton()).toBeEnabled();
  });
});
