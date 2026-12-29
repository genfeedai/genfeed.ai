import { createMessageLog } from '@app-tests/message-log.fake';
import {
  createFakePostsApi,
  DRAFT_POST,
  type StoredPost,
} from '@app-tests/post-detail.harness';
import {
  CredentialPlatform,
  IngredientCategory,
  IngredientFormat,
  Platform,
  PostCategory,
} from '@genfeedai/contracts';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import type { GlobalModalGalleryConfig } from '@genfeedai/props/modals/global-modals.props';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePostDetailMedia } from '@/features/posts/hooks/use-post-detail/use-post-detail-media';

/** The media dialogs the page has open. */
const dialogs = vi.hoisted(() => ({
  gallery: null as unknown,
  illustration: null as {
    initialPrompt?: string;
    onConfirm: (imageId: string) => Promise<void>;
    platform?: string;
    postId?: string;
  } | null,
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useGalleryModal: () => ({
      openGallery: (options: unknown) => {
        dialogs.gallery = options;
      },
    }),
    useGenerateIllustrationModal: () => ({
      openGenerateIllustration: (options: typeof dialogs.illustration) => {
        dialogs.illustration = options;
      },
    }),
  }),
);
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const image = (id: string) =>
  ({ category: IngredientCategory.IMAGE, id }) as IIngredient;
const video = (id: string) =>
  ({ category: IngredientCategory.VIDEO, id }) as IIngredient;
const ids = (ingredients: Array<{ id: string }> = []) =>
  ingredients.map(({ id }) => id);

function renderMedia(post: Partial<StoredPost> = {}) {
  const api = createFakePostsApi([
    {
      ...DRAFT_POST,
      ingredients: ['old'],
      platform: CredentialPlatform.INSTAGRAM,
      ...post,
    },
    {
      description: 'Reply',
      id: 'child-1',
      ingredients: [],
      order: 1,
      parentId: 'post-1',
      platform: CredentialPlatform.INSTAGRAM,
    },
  ]);
  const log = createMessageLog();
  const saving: boolean[] = [];
  const view = renderHook(() => {
    const [current, setPost] = useState<IPost | null>(api.read('post-1'));
    const [selected, setSelected] = useState<IIngredient[]>([image('old')]);
    const [isSaving, setIsSaving] = useState(false);
    const media = usePostDetailMedia({
      fetchPost: async () => setPost(api.read('post-1')),
      getPostsService: api.getPostsService,
      handleUpdateChild: (childId, updates) =>
        setPost(
          (previous) =>
            previous && {
              ...previous,
              children: previous.children?.map((child) =>
                child.id === childId ? { ...child, ...updates } : child,
              ),
            },
        ),
      notificationsService: log.notificationsService,
      post: current,
      setIsSavingIngredients: (next) => {
        saving.push(next === true);
        setIsSaving(next);
      },
      setPost,
      setSelectedIngredients: setSelected,
      sortedChildren: current?.children ?? [],
    });
    return { isSaving, media, post: current, selected };
  });

  return {
    ...view,
    api,
    messages: log.messages,
    /** Whether the page was ever told that it is saving. */
    wasSaving: () => saving.includes(true),
    openGallery: (postId: string, current: IIngredient[] = []) => {
      act(() => view.result.current.media.handleSelectMedia(postId, current));
      return dialogs.gallery as GlobalModalGalleryConfig | null;
    },
    pick: async (...picked: IIngredient[]) => {
      const gallery = dialogs.gallery as {
        onSelect: (selected: IIngredient[]) => Promise<void>;
      };
      await act(() => gallery.onSelect(picked));
    },
  };
}

describe('usePostDetailMedia', () => {
  beforeEach(() => {
    dialogs.gallery = null;
    dialogs.illustration = null;
  });

  describe('what the gallery offers', () => {
    it.each([CredentialPlatform.TIKTOK, CredentialPlatform.YOUTUBE])(
      'offers one video for an empty %s draft',
      (platform) => {
        expect(renderMedia({ platform }).openGallery('post-1')).toMatchObject({
          category: IngredientCategory.VIDEO,
          maxSelectableItems: 1,
        });
      },
    );

    it('keeps offering images for a TikTok photo carousel', () => {
      const gallery = renderMedia({
        platform: CredentialPlatform.TIKTOK,
      }).openGallery('post-1', [image('a'), image('b')]);

      expect(gallery).toMatchObject({
        category: IngredientCategory.IMAGE,
        selectedReferences: ['a', 'b'],
      });
      expect(gallery?.maxSelectableItems).toBeGreaterThan(1);
    });

    it('offers square images up to the Instagram carousel limit, with the current one selected', () => {
      const gallery = renderMedia().openGallery('post-1', [image('a')]);

      expect(gallery).toMatchObject({
        category: IngredientCategory.IMAGE,
        format: IngredientFormat.SQUARE,
        maxSelectableItems: 20,
        selectedId: 'a',
      });
      expect(gallery?.selectedReferences).toBeUndefined();
    });

    it("reads the platform from the post's account when the post has none", () => {
      const gallery = renderMedia({
        credential: {
          platform: CredentialPlatform.YOUTUBE,
        } as IPost['credential'],
        platform: undefined,
      }).openGallery('post-1');

      expect(gallery?.category).toBe(IngredientCategory.VIDEO);
    });

    it('does not open for a post that is not on the page', () => {
      expect(renderMedia().openGallery('missing')).toBeNull();
    });
  });

  describe('attaching what was picked', () => {
    it('saves the slides in the arranged order, each once', async () => {
      const page = renderMedia();
      page.openGallery('post-1');

      await page.pick(image('c'), image('a'), image('c'), image('b'));

      expect(page.api.find('post-1')).toMatchObject({
        ingredients: ['c', 'a', 'b'],
      });
      expect(page.api.find('post-1').category).toBeUndefined();
      expect(ids(page.result.current.selected)).toEqual(['c', 'a', 'b']);
      expect(ids(page.result.current.post?.ingredients)).toEqual([
        'c',
        'a',
        'b',
      ]);
      expect(page.wasSaving()).toBe(true);
      expect(page.result.current.isSaving).toBe(false);
    });

    it('saves media picked for a reply on the reply only', async () => {
      const page = renderMedia();
      page.openGallery('child-1');

      await page.pick(image('a'));

      expect(page.api.find('child-1').ingredients).toEqual(['a']);
      expect(page.api.find('post-1').ingredients).toEqual(['old']);
      expect(ids(page.result.current.post?.children?.[0].ingredients)).toEqual([
        'a',
      ]);
      expect(ids(page.result.current.selected)).toEqual(['old']);
    });

    it.each(['post-1', 'child-1'])(
      'detaches everything from %s when the selection is emptied',
      async (postId) => {
        const page = renderMedia();
        page.api.find(postId).ingredients = ['a'];
        page.openGallery(postId, [image('a')]);

        await page.pick();

        expect(page.api.find(postId).ingredients).toEqual([]);
      },
    );

    it.each([
      [CredentialPlatform.TIKTOK, [image('a'), image('b')], PostCategory.IMAGE],
      [CredentialPlatform.TIKTOK, [video('a')], PostCategory.VIDEO],
      [CredentialPlatform.TIKTOK, [], PostCategory.TEXT],
      [CredentialPlatform.YOUTUBE, [video('a')], PostCategory.VIDEO],
    ])(
      'makes a %s post holding %j a %s post',
      async (platform, picked, category) => {
        const page = renderMedia({ platform });
        page.openGallery('post-1');

        await page.pick(...picked);

        expect(page.api.find('post-1')).toMatchObject({
          category,
          ingredients: ids(picked),
        });
        expect(page.result.current.post?.category).toBe(category);
      },
    );
  });

  describe('reordering in the editor', () => {
    it('saves the new order without opening the gallery', async () => {
      const page = renderMedia();

      await act(() =>
        page.result.current.media.handleChangeMedia('post-1', [
          image('b'),
          image('a'),
        ]),
      );

      expect(dialogs.gallery).toBeNull();
      expect(page.api.find('post-1').ingredients).toEqual(['b', 'a']);
      expect(ids(page.result.current.selected)).toEqual(['b', 'a']);
    });

    it('says so and keeps the old order when saving fails', async () => {
      const page = renderMedia();
      page.api.refuse = () => new Error('down');

      await act(() =>
        page.result.current.media.handleChangeMedia('post-1', [image('a')]),
      );

      expect(page.messages).toEqual([['error', 'Failed to update post media']]);
      expect(ids(page.result.current.selected)).toEqual(['old']);
      expect(page.result.current.isSaving).toBe(false);
    });
  });

  describe('generating an illustration', () => {
    const generate = async (page: ReturnType<typeof renderMedia>) => {
      act(() =>
        page.result.current.media.handleGenerateIllustration(
          'post-1',
          'draw a fox',
          Platform.INSTAGRAM,
        ),
      );
      expect(dialogs.illustration).toMatchObject({
        initialPrompt: 'draw a fox',
        platform: Platform.INSTAGRAM,
        postId: 'post-1',
      });
      await act(async () => dialogs.illustration?.onConfirm('image-1'));
    };

    it('attaches the generated image and shows it on the post', async () => {
      const page = renderMedia();

      await generate(page);

      expect(page.api.find('post-1').ingredients).toEqual(['image-1']);
      expect(ids(page.result.current.post?.ingredients)).toEqual(['image-1']);
      expect(page.messages).toEqual([
        ['success', 'Illustration generated and attached!'],
      ]);
      expect(page.wasSaving()).toBe(true);
      expect(page.result.current.isSaving).toBe(false);
    });

    it('says so when it could not be attached', async () => {
      const page = renderMedia();
      page.api.refuse = () => new Error('down');

      await generate(page);

      expect(page.messages).toEqual([
        ['error', 'Failed to attach illustration to post'],
      ]);
      expect(ids(page.result.current.post?.ingredients)).toEqual(['old']);
      expect(page.result.current.isSaving).toBe(false);
    });
  });
});
