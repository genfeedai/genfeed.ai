import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import '@testing-library/jest-dom/vitest';
import type { PostModalSchema } from '@genfeedai/client/schemas';
import { IngredientCategory, ModalEnum } from '@genfeedai/contracts';
import type { ICredential, IPost } from '@genfeedai/contracts/interfaces';
import {
  closeModal,
  isModalOpen,
  openModal,
} from '@genfeedai/helpers/ui/modal/modal.helper';
import { calculateTweetLength } from '@helpers/formatting/tweet-length/tweet-length.helper';
import {
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactElement, type ReactNode, useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ModalPost from '@/components/modals/content/post/ModalPost';

const mocks = vi.hoisted(() => ({
  createThread: vi.fn(),
  ensureFromPost: vi.fn(),
  publishTargetNow: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  generateDraftText: vi.fn(),
  getSlackChannels: vi.fn(),
  openGallery: vi.fn(),
  openUpload: vi.fn(),
}));

function render(ui: ReactElement, client = createTestQueryClient()) {
  return rtlRender(ui, { wrapper: queryClientWrapper(client) });
}

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useGalleryModal: () => ({
      closeGallery: vi.fn(),
      openGallery: mocks.openGallery,
    }),
    useUploadModal: () => ({
      closeUpload: vi.fn(),
      openUpload: mocks.openUpload,
    }),
  }),
);
vi.mock('@ui/display/video-player/VideoPlayer', () => ({
  default: ({ ariaLabel }: { ariaLabel?: string }) => (
    <div role="img" aria-label={`Playable ${ariaLabel}`} />
  ),
}));
vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/main${path}` }),
}));
const brandContext = vi.hoisted(() => ({
  brandId: 'brand-workspace',
  selectedBrand: undefined as { scope: string } | undefined,
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => brandContext,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
// The real Modal is a Dialog, so its body can use the Dialog's title and
// description parts.
vi.mock('@ui/modals/modal/Modal', async () => {
  const { Dialog } = await import('@ui/primitives/dialog');

  return {
    default: ({
      children,
      isBodyScrollable = true,
      modalBoxClassName,
    }: {
      children: ReactNode;
      isBodyScrollable?: boolean;
      modalBoxClassName?: string;
    }) => (
      <Dialog open>
        <div
          className={modalBoxClassName}
          data-testid="modal-body"
          data-scrollable={String(isBodyScrollable)}
        >
          {children}
        </div>
      </Dialog>
    ),
  };
});
// One getter for every render, as the real hook returns.
const getService = vi.hoisted(() => async () => mocks);
vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));
vi.mock('@/hooks/ui/use-crud-modal/use-crud-modal', async () => {
  const { useForm } = await import('react-hook-form');
  const { standardSchemaResolver } = await import(
    '@hookform/resolvers/standard-schema'
  );
  const { postModalSchema } = await import('@genfeedai/client/schemas');
  return {
    useCrudModal: ({
      defaultValues,
      customSubmitHandler,
    }: {
      defaultValues: PostModalSchema;
      customSubmitHandler: (
        service: unknown,
        entity: null,
        data: PostModalSchema,
      ) => Promise<unknown>;
    }) => {
      const formRef = useRef<HTMLFormElement>(null);
      const form = useForm<PostModalSchema>({
        defaultValues,
        resolver: standardSchemaResolver(postModalSchema),
        mode: 'onChange',
      });
      return {
        form,
        formRef,
        closeModal: vi.fn(),
        isSubmitting: false,
        // The real hook shows a rejected submit as a failed save; mirror that.
        onSubmit: form.handleSubmit(async (data) => {
          try {
            await customSubmitHandler(mocks, null, data);
          } catch {
            NotificationsService.getInstance().error('Failed to create');
          }
        }),
      };
    },
  };
});
// The TipTap prompt editor needs a real DOM layout; a textarea keeps this test
// on the modal flow.
vi.mock('@ui/prompt-editor/PromptEditor', async () => {
  const { Textarea } = await import('@ui/primitives/textarea');
  return {
    default: ({
      ariaLabel,
      value,
      onValueChange,
    }: {
      ariaLabel?: string;
      value?: string;
      onValueChange?: (value: string) => void;
    }) => (
      <Textarea
        aria-label={ariaLabel}
        value={value}
        onChange={(event) => onValueChange?.(event.target.value)}
      />
    ),
  };
});
vi.mock('@/components/editors/LazyRichTextEditor', async () => {
  const { Textarea } = await import('@ui/primitives/textarea');
  return {
    default: ({
      value,
      onChange,
    }: {
      value: string;
      onChange: (value: string) => void;
    }) => (
      <Textarea
        aria-label="Post content"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    ),
  };
});

describe('ModalPost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.post.mockResolvedValue({ id: 'new-post' });
    mocks.patch.mockResolvedValue({ id: 'existing-post' });
    mocks.createThread.mockResolvedValue([{ id: 'thread-root' }]);
    mocks.ensureFromPost.mockResolvedValue({ id: 'release-1' });
    mocks.publishTargetNow.mockResolvedValue(undefined);
  });
  it('keeps a manually opened composer open when it mounts', () => {
    openModal(ModalEnum.POST_COMPOSE);
    render(
      <ModalPost
        credentials={[]}
        modalId={ModalEnum.POST_COMPOSE}
        onConfirm={vi.fn()}
      />,
    );
    expect(isModalOpen(ModalEnum.POST_COMPOSE)).toBe(true);
    closeModal(ModalEnum.POST_COMPOSE);
  });
  it('submits a generated draft by updating its saved post instead of creating another', async () => {
    mocks.generateDraftText.mockResolvedValue({
      brandedReceipt: {
        compliance: 'unverified',
        id: 'receipt-1',
        isReplayed: false,
        revision: 4,
        state: 'needs_review',
      },
      description: 'Generated post',
      postId: 'generated-post',
    });
    const user = userEvent.setup();
    render(<ModalPost credentials={[]} modalId={ModalEnum.POST_COMPOSE} />);
    await user.click(screen.getByRole('button', { name: 'Draft with AI' }));
    await user.type(
      screen.getByRole('textbox', { name: 'What do you want to post about?' }),
      'Launch',
    );
    await user.click(screen.getByRole('button', { name: 'Generate draft' }));
    await screen.findByRole('link', { name: 'View receipt' });
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith(
        'generated-post',
        expect.objectContaining({ description: 'Generated post' }),
      ),
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it('seeds a new draft and lets the author edit before saving', async () => {
    const user = userEvent.setup();
    render(
      <ModalPost
        credentials={[]}
        modalId={ModalEnum.POST_COMPOSE}
        initialDescription="A useful hook"
      />,
    );
    const editor = screen.getByRole('textbox', { name: 'Post content' });
    expect(editor).toHaveValue('A useful hook');
    await user.type(editor, ' revised');
    expect(mocks.post).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'A useful hook revised',
          targetExecutionState: 'draft',
        }),
      ),
    );
  });
  it('saves a manually written X draft without an account', async () => {
    const user = userEvent.setup();
    render(<ModalPost credentials={[]} modalId={ModalEnum.POST_COMPOSE} />);
    await user.type(
      screen.getByRole('textbox', { name: 'Post content' }),
      'A manual tweet',
    );
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'A manual tweet',
          platform: 'twitter',
          credentialId: undefined,
          targetExecutionState: 'draft',
        }),
      ),
    );
    expect(mocks.patch).not.toHaveBeenCalled();
  });
  it('edits the existing draft instead of creating another post', async () => {
    const user = userEvent.setup();
    render(
      <ModalPost
        credentials={[]}
        modalId={ModalEnum.POST_COMPOSE}
        post={
          {
            id: 'existing-post',
            description: 'Original',
            platform: 'twitter',
          } as IPost
        }
      />,
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Post content' }),
      ' edited',
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith(
        'existing-post',
        expect.objectContaining({ description: 'Original edited' }),
      ),
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it('keeps rich-text formatting when editing a non-Twitter draft', async () => {
    const user = userEvent.setup();
    render(
      <ModalPost
        credentials={[]}
        modalId={ModalEnum.POST_COMPOSE}
        post={
          {
            id: 'existing-post',
            description: '<p>Original</p>',
            platform: 'instagram',
          } as IPost
        }
      />,
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Post content' }),
      ' edited',
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith(
        'existing-post',
        expect.objectContaining({ description: '<p>Original</p> edited' }),
      ),
    );
  });

  describe('destination composer', () => {
    const xAccount = {
      externalHandle: 'acme_x',
      id: 'cred-x',
      label: 'Acme on X',
      platform: 'twitter',
    } as unknown as ICredential;
    const linkedinAccount = {
      id: 'cred-li',
      label: 'Acme on LinkedIn',
      platform: 'linkedin',
    } as unknown as ICredential;

    function renderComposer() {
      return render(
        <ModalPost
          isComposer
          credentials={[xAccount, linkedinAccount]}
          modalId={ModalEnum.POST_COMPOSE}
        />,
      );
    }

    async function goToContent(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: 'Next: content' }));
    }

    async function writeCaption(
      user: ReturnType<typeof userEvent.setup>,
      text: string,
    ) {
      await user.click(screen.getByRole('textbox', { name: 'Post content' }));
      await user.paste(text);
    }

    it('groups both steps in a compact dialog away from the close button', () => {
      renderComposer();
      expect(screen.getByTestId('modal-body')).toHaveClass('max-w-xl');
      expect(
        within(
          screen.getByRole('navigation', { name: 'New post steps' }),
        ).getByRole('list'),
      ).toHaveClass('justify-start');
    });

    it('lists connected accounts and the article and newsletter destinations', () => {
      renderComposer();
      expect(
        screen.getByRole('button', { name: '@acme_x, X' }),
      ).toHaveAttribute('aria-pressed', 'false');
      expect(
        screen.getByRole('button', { name: 'Acme on LinkedIn, LinkedIn' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('radio', { name: 'Article' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('radio', { name: 'Newsletter' }),
      ).toBeInTheDocument();
      expect(screen.queryByText('Channel')).not.toBeInTheDocument();
    });

    it('starts a public brand on its Genfeed profile', () => {
      brandContext.selectedBrand = { scope: 'PUBLIC' };
      const profile = {
        id: 'cred-gf',
        isConnected: true,
        label: 'Genfeed profile',
        platform: 'genfeed',
      } as unknown as ICredential;
      render(
        <ModalPost
          isComposer
          credentials={[xAccount, profile]}
          modalId={ModalEnum.POST_COMPOSE}
        />,
      );
      brandContext.selectedBrand = undefined;

      expect(
        screen.getByRole('button', { name: 'Genfeed profile' }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(
        screen.getByRole('button', { name: '@acme_x, X' }),
      ).toHaveAttribute('aria-pressed', 'false');
    });

    it('does not offer Restream as a post target', () => {
      const restreamAccount = {
        id: 'cred-rs',
        label: 'Acme Restream',
        platform: 'restream',
      } as unknown as ICredential;
      render(
        <ModalPost
          isComposer
          credentials={[xAccount, restreamAccount]}
          modalId={ModalEnum.POST_COMPOSE}
        />,
      );
      expect(
        screen.getByRole('button', { name: '@acme_x, X' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Acme Restream' }),
      ).not.toBeInTheDocument();
    });

    it.each([
      ['google_ads', 'Acme Google Ads'],
      ['x_ads', 'Acme X Ads'],
      ['google_search_console', 'Acme Search Console'],
    ])('does not offer %s as a post target', (platform, label) => {
      render(
        <ModalPost
          isComposer
          credentials={[
            xAccount,
            {
              id: `cred-${platform}`,
              label,
              platform,
            } as unknown as ICredential,
          ]}
          modalId={ModalEnum.POST_COMPOSE}
        />,
      );
      expect(
        screen.getByRole('button', { name: '@acme_x, X' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: label }),
      ).not.toBeInTheDocument();
    });

    describe('media', () => {
      const video = {
        category: IngredientCategory.VIDEO,
        id: 'video-1',
        ingredientUrl: 'https://cdn.example/video-1.mp4',
        metadataDuration: 42,
        metadataLabel: 'Launch teaser',
        metadataHeight: 1920,
        metadataWidth: 1080,
      };
      const youtubeAccount = {
        id: 'cred-yt',
        label: 'Acme on YouTube',
        platform: 'youtube',
      } as unknown as ICredential;

      async function pickLibraryVideo(
        user: ReturnType<typeof userEvent.setup>,
      ) {
        mocks.openGallery.mockImplementationOnce(
          ({ onSelect }: { onSelect: (items: unknown[]) => void }) =>
            onSelect([video]),
        );
        await user.click(screen.getByRole('button', { name: 'Library video' }));
      }

      it('scrolls only the fields so the steps and actions stay in reach', async () => {
        const user = userEvent.setup();
        renderComposer();
        await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
        await goToContent(user);

        // The modal body does not scroll; the fields do, on their own.
        expect(screen.getByTestId('modal-body')).toHaveAttribute(
          'data-scrollable',
          'false',
        );
        const fields = screen
          .getByRole('textbox', { name: 'Post content' })
          .closest('.overflow-y-auto');
        expect(fields).not.toBeNull();
        expect(fields).not.toContainElement(
          screen.getByRole('navigation', { name: 'New post steps' }),
        );
        expect(fields).not.toContainElement(
          screen.getByRole('button', { name: 'Cancel' }),
        );
        expect(fields).not.toContainElement(
          screen.getByRole('button', { name: 'Back' }),
        );
      });

      it('asks where the post goes before what it says', async () => {
        const user = userEvent.setup();
        renderComposer();

        expect(
          screen.queryByRole('textbox', { name: 'Post content' }),
        ).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
        await goToContent(user);

        expect(screen.getByRole('list', { name: 'Post to' })).toHaveTextContent(
          '@acme_x',
        );
        expect(
          screen.getByRole('button', { name: 'Library video' }),
        ).toBeInTheDocument();
        expect(
          screen.getByRole('textbox', { name: 'Post content' }),
        ).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Edit' }));
        expect(
          screen.getByRole('button', { name: '@acme_x, X' }),
        ).toHaveAttribute('aria-pressed', 'true');
      });

      it('previews a picked Library video and saves its identity in the draft', async () => {
        const user = userEvent.setup();
        renderComposer();
        await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
        await goToContent(user);
        await pickLibraryVideo(user);

        expect(
          screen.getByRole('img', { name: 'Playable Launch teaser' }),
        ).toBeInTheDocument();
        expect(screen.getByText('0:42')).toBeInTheDocument();
        expect(screen.getByText('1080×1920')).toBeInTheDocument();

        await writeCaption(user, 'Watch this');
        await user.click(screen.getByRole('button', { name: 'Save draft' }));

        await waitFor(() =>
          expect(mocks.post).toHaveBeenCalledWith(
            expect.objectContaining({
              category: 'VIDEO',
              credentialId: 'cred-x',
              ingredients: ['video-1'],
            }),
          ),
        );
      });

      it('saves Reel placement with an Instagram video draft', async () => {
        const user = userEvent.setup();
        render(
          <ModalPost
            isComposer
            credentials={[
              {
                id: 'cred-ig',
                label: 'Acme on Instagram',
                platform: 'instagram',
              } as ICredential,
            ]}
            modalId={ModalEnum.POST_COMPOSE}
          />,
        );
        await user.click(
          screen.getByRole('button', { name: 'Acme on Instagram, Instagram' }),
        );
        await goToContent(user);
        await pickLibraryVideo(user);
        await writeCaption(user, 'Instagram test');
        await user.click(screen.getByRole('button', { name: 'Save draft' }));

        await waitFor(() =>
          expect(mocks.post).toHaveBeenCalledWith(
            expect.objectContaining({
              credentialId: 'cred-ig',
              ingredients: ['video-1'],
              targetSettings: { aiGenerated: true, placement: 'reel' },
            }),
          ),
        );
      });

      it('removes a picked video so it is not saved', async () => {
        const user = userEvent.setup();
        renderComposer();
        await goToContent(user);
        await pickLibraryVideo(user);
        await user.click(
          screen.getByRole('button', { name: 'Remove Launch teaser' }),
        );

        expect(
          screen.queryByRole('img', { name: 'Playable Launch teaser' }),
        ).not.toBeInTheDocument();
        await writeCaption(user, 'No media');
        await user.click(screen.getByRole('button', { name: 'Save draft' }));
        await waitFor(() =>
          expect(mocks.post).toHaveBeenCalledWith(
            expect.objectContaining({ ingredients: [] }),
          ),
        );
      });

      it('attaches uploaded videos', async () => {
        const user = userEvent.setup();
        mocks.openUpload.mockImplementationOnce(
          ({ onComplete }: { onComplete: (items: unknown[]) => void }) =>
            onComplete([video]),
        );
        renderComposer();
        await goToContent(user);
        await user.click(screen.getByRole('button', { name: 'Upload video' }));

        expect(
          screen.getByRole('img', { name: 'Playable Launch teaser' }),
        ).toBeInTheDocument();
      });

      it('says which destinations need a video before delivery', async () => {
        const user = userEvent.setup();
        render(
          <ModalPost
            isComposer
            credentials={[xAccount, youtubeAccount]}
            modalId={ModalEnum.POST_COMPOSE}
          />,
        );
        await user.click(
          screen.getByRole('button', { name: 'Acme on YouTube, YouTube' }),
        );
        await goToContent(user);

        expect(
          screen.getByText(
            'YouTube needs a video before it can be published or scheduled.',
          ),
        ).toBeInTheDocument();
      });

      it('says YouTube image posts are off when an image is attached', async () => {
        const user = userEvent.setup();
        const notifyError = vi.spyOn(
          NotificationsService.getInstance(),
          'error',
        );
        const reason =
          'YouTube image posts are off until Google opens them to Genfeed. Attach a video instead.';
        mocks.openUpload.mockImplementationOnce(
          ({ onComplete }: { onComplete: (items: unknown[]) => void }) =>
            onComplete([
              {
                category: IngredientCategory.IMAGE,
                id: 'image-1',
                ingredientUrl: 'https://cdn.example/image-1.png',
                metadataLabel: 'Launch poster',
              },
            ]),
        );
        render(
          <ModalPost
            isComposer
            credentials={[youtubeAccount]}
            modalId={ModalEnum.POST_COMPOSE}
          />,
        );
        await user.click(
          screen.getByRole('button', { name: 'Acme on YouTube, YouTube' }),
        );
        await goToContent(user);
        await user.click(screen.getByRole('button', { name: 'Upload image' }));

        expect(screen.getByText(reason)).toBeInTheDocument();
        expect(
          screen.queryByText(/YouTube needs a video/),
        ).not.toBeInTheDocument();

        await user.type(
          screen.getByRole('textbox', { name: 'Title' }),
          'Poster',
        );
        await writeCaption(user, 'Look at this');
        await user.click(screen.getByRole('button', { name: 'Publish now' }));

        await waitFor(() => expect(notifyError).toHaveBeenCalledWith(reason));
        expect(mocks.post).not.toHaveBeenCalled();
      });

      it('keeps the YouTube audience and says why publishing was refused', async () => {
        const user = userEvent.setup();
        const notifyError = vi.spyOn(
          NotificationsService.getInstance(),
          'error',
        );
        mocks.publishTargetNow.mockRejectedValueOnce({
          response: {
            data: {
              errors: [
                {
                  detail: 'YouTube requires Privacy.',
                  status: '400',
                  title: 'Invalid channel target',
                },
              ],
            },
            status: 400,
          },
        });
        render(
          <ModalPost
            isComposer
            credentials={[youtubeAccount]}
            modalId={ModalEnum.POST_COMPOSE}
          />,
        );
        await user.click(
          screen.getByRole('button', { name: 'Acme on YouTube, YouTube' }),
        );
        await goToContent(user);
        await pickLibraryVideo(user);
        await user.type(
          screen.getByRole('textbox', { name: 'Title' }),
          'Teaser',
        );
        await writeCaption(user, 'Watch this');
        await user.click(
          screen.getByRole('radio', { name: "Yes, it's made for kids" }),
        );
        await user.click(screen.getByRole('button', { name: 'Publish now' }));

        await waitFor(() =>
          expect(notifyError).toHaveBeenCalledWith(
            'Saved as a draft, but publishing failed: YouTube requires Privacy.',
          ),
        );
        expect(mocks.post).toHaveBeenCalledWith(
          expect.objectContaining({
            credentialId: 'cred-yt',
            targetSettings: { madeForKids: true, privacyStatus: 'public' },
            visibility: 'public',
          }),
        );
      });

      it('does not publish to a video platform without a video', async () => {
        const user = userEvent.setup();
        const notifyError = vi.spyOn(
          NotificationsService.getInstance(),
          'error',
        );
        notifyError.mockClear();
        render(
          <ModalPost
            isComposer
            credentials={[xAccount, youtubeAccount]}
            modalId={ModalEnum.POST_COMPOSE}
          />,
        );
        await user.click(
          screen.getByRole('button', { name: 'Acme on YouTube, YouTube' }),
        );
        await goToContent(user);
        await user.type(
          screen.getByRole('textbox', { name: 'Title' }),
          'Teaser',
        );
        await writeCaption(user, 'Watch this');
        await user.click(screen.getByRole('button', { name: 'Publish now' }));

        await waitFor(() => expect(notifyError).toHaveBeenCalled());
        expect(notifyError.mock.calls).toEqual([
          ['Attach a video before publishing or scheduling this post.'],
        ]);
        expect(mocks.publishTargetNow).not.toHaveBeenCalled();
        expect(mocks.post).not.toHaveBeenCalled();
        notifyError.mockRestore();
      });
    });

    it('creates one post per selected account', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await user.click(
        screen.getByRole('button', { name: 'Acme on LinkedIn, LinkedIn' }),
      );
      await goToContent(user);
      await writeCaption(user, 'Shipping today');
      await user.click(screen.getByRole('button', { name: 'Save draft' }));

      await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
      expect(mocks.post).toHaveBeenCalledWith(
        expect.objectContaining({
          credentialId: 'cred-x',
          description: 'Shipping today',
          format: 'standard',
          platform: 'twitter',
        }),
      );
      expect(mocks.post).toHaveBeenCalledWith(
        expect.objectContaining({
          credentialId: 'cred-li',
          platform: 'linkedin',
        }),
      );
    });

    it('sends the Slack channel chosen for a selected Slack account with the post', async () => {
      // Radix Select relies on pointer-capture and layout APIs jsdom omits.
      Element.prototype.hasPointerCapture = () => false;
      Element.prototype.setPointerCapture = () => undefined;
      Element.prototype.releasePointerCapture = () => undefined;
      Element.prototype.scrollIntoView = () => undefined;
      mocks.getSlackChannels.mockResolvedValue([
        { id: 'C01', isPrivate: false, name: 'announcements' },
      ]);
      const user = userEvent.setup();
      render(
        <ModalPost
          isComposer
          credentials={[
            xAccount,
            {
              id: 'cred-slack',
              label: 'Acme Slack',
              platform: 'slack',
            } as unknown as ICredential,
          ]}
          modalId={ModalEnum.POST_COMPOSE}
        />,
      );
      await user.click(
        screen.getByRole('button', { name: 'Acme Slack, Slack' }),
      );
      await goToContent(user);
      await writeCaption(user, 'Shipping today');
      await waitFor(() => expect(screen.getByRole('combobox')).toBeEnabled());
      await user.click(screen.getByRole('combobox'));
      await user.click(
        await screen.findByRole('option', { name: '#announcements' }),
      );
      await user.click(screen.getByRole('button', { name: 'Save draft' }));

      await waitFor(() =>
        expect(mocks.post).toHaveBeenCalledWith(
          expect.objectContaining({
            credentialId: 'cred-slack',
            targetSettings: { channelId: 'C01' },
          }),
        ),
      );
    });

    it('offers draft, publish now and schedule instead of date and lifecycle fields', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);

      expect(screen.queryByText(/Scheduled Date/)).not.toBeInTheDocument();
      expect(screen.queryByText('Lifecycle')).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Save draft' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Schedule' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Publish now' }),
      ).toBeInTheDocument();
    });

    it('keeps publish and schedule unavailable without an account', async () => {
      const user = userEvent.setup();
      renderComposer();
      await goToContent(user);
      await writeCaption(user, 'No account yet');

      expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled();
      expect(
        screen.getByRole('button', { name: 'Publish now' }),
      ).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
    });

    it('saves a draft and publishes it right away', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      await writeCaption(user, 'Ship it');
      await user.click(screen.getByRole('button', { name: 'Publish now' }));

      await waitFor(() =>
        expect(mocks.publishTargetNow).toHaveBeenCalledWith(
          'release-1',
          'new-post',
        ),
      );
      expect(mocks.ensureFromPost).toHaveBeenCalledWith('new-post');
      expect(mocks.post).toHaveBeenCalledWith(
        expect.objectContaining({ targetExecutionState: 'draft' }),
      );
    });

    it('never publishes when saving a draft', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      await writeCaption(user, 'Just a draft');
      await user.click(screen.getByRole('button', { name: 'Save draft' }));

      await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
      expect(mocks.post).toHaveBeenCalledWith(
        expect.objectContaining({ targetExecutionState: 'draft' }),
      );
      expect(mocks.publishTargetNow).not.toHaveBeenCalled();
    });

    it('asks for a date before scheduling', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      await writeCaption(user, 'Later');
      await user.click(screen.getByRole('button', { name: 'Schedule' }));

      expect(screen.getByText('Publish at')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Schedule post' }),
      ).toBeDisabled();
      expect(mocks.post).not.toHaveBeenCalled();
    });

    it('derives a long post for X from the length of the text', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      await writeCaption(user, 'a'.repeat(400));
      await user.click(screen.getByRole('button', { name: 'Save draft' }));

      await waitFor(() =>
        expect(mocks.post).toHaveBeenCalledWith(
          expect.objectContaining({
            credentialId: 'cred-x',
            format: 'long-form',
          }),
        ),
      );
      expect(mocks.createThread).not.toHaveBeenCalled();
    });

    it('keeps the 25k limit on X long posts', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      await writeCaption(user, 'a'.repeat(25_001));

      expect(screen.getByText('25001 / 25000')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    });

    it('shows a neutral X count past 280 and does not block', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      await writeCaption(user, 'a'.repeat(281));

      expect(screen.getByText('281')).toBeInTheDocument();
      expect(screen.queryByText(/281 \//)).not.toBeInTheDocument();
      expect(screen.queryByText(/long posts/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled();
    });

    it('tells a person whose X account has no long posts, keeping the text', async () => {
      const user = userEvent.setup();
      render(
        <ModalPost
          isComposer
          credentials={[
            {
              ...xAccount,
              warmupSignals: {
                twitterAuthorized: {
                  evidence: [
                    {
                      key: 'profile-completeness-signal',
                      value: { subscriptionType: 'None' },
                    },
                  ],
                },
              },
            } as unknown as ICredential,
          ]}
          modalId={ModalEnum.POST_COMPOSE}
        />,
      );
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      await writeCaption(user, 'a'.repeat(281));

      expect(
        screen.getByText(/X will probably refuse this post/),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled();
    });

    it('warns that an X post with a link uses more credits', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);

      await writeCaption(user, 'Plain post without a link');
      expect(
        screen.queryByText(/link in an X post uses more credits/i),
      ).not.toBeInTheDocument();

      await writeCaption(user, 'New drop https://genfeed.ai/drop');
      expect(
        screen.getByText(/link in an X post uses more credits/i),
      ).toBeInTheDocument();
    });

    it('splits the text into a thread through the existing thread path', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      await writeCaption(user, `${'word '.repeat(70).trim()}.`);
      await user.click(
        screen.getByRole('switch', { name: 'Split into thread' }),
      );
      await user.click(screen.getByRole('button', { name: 'Save draft' }));

      await waitFor(() => expect(mocks.createThread).toHaveBeenCalledTimes(1));
      const { posts } = mocks.createThread.mock.calls[0][0] as {
        posts: { credentialId: string; description: string }[];
      };
      expect(posts.length).toBeGreaterThan(1);
      expect(posts.every((item) => item.credentialId === 'cred-x')).toBe(true);
      expect(
        posts.every((item) => calculateTweetLength(item.description) <= 280),
      ).toBe(true);
      expect(mocks.post).not.toHaveBeenCalled();
    });

    it('only offers the thread option when an X account is selected', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(
        screen.getByRole('button', { name: 'Acme on LinkedIn, LinkedIn' }),
      );
      await goToContent(user);
      expect(
        screen.queryByRole('switch', { name: 'Split into thread' }),
      ).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await goToContent(user);
      expect(
        screen.getByRole('switch', { name: 'Split into thread' }),
      ).toBeInTheDocument();
    });

    it('hands off to the article editor and drops selected accounts', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      await user.click(screen.getByRole('radio', { name: 'Article' }));

      expect(
        screen.getByRole('button', { name: '@acme_x, X' }),
      ).toHaveAttribute('aria-pressed', 'false');
      expect(
        screen.queryByRole('textbox', { name: 'Post content' }),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Continue' }));
      expect(isModalOpen(ModalEnum.ARTICLE)).toBe(true);
      expect(mocks.post).not.toHaveBeenCalled();
      closeModal(ModalEnum.ARTICLE);
    });

    it('hands off to the newsletter editor', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('radio', { name: 'Newsletter' }));
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      expect(isModalOpen(ModalEnum.NEWSLETTER)).toBe(true);
      closeModal(ModalEnum.NEWSLETTER);
    });

    it('selecting an account clears an article destination', async () => {
      const user = userEvent.setup();
      renderComposer();
      await user.click(screen.getByRole('radio', { name: 'Article' }));
      await user.click(screen.getByRole('button', { name: '@acme_x, X' }));
      expect(screen.getByRole('radio', { name: 'Article' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(
        screen.getByRole('button', { name: 'Next: content' }),
      ).toBeInTheDocument();
    });
  });
});
