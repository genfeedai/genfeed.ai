import {
  AssetScope,
  IngredientCategory,
  IngredientLineageDirection,
  TagBulkAction,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { Avatar } from '@genfeedai/models/ai/avatar.model';
import { Ingredient } from '@genfeedai/models/content/ingredient.model';
import { GIF } from '@genfeedai/models/ingredients/gif.model';
import { Image } from '@genfeedai/models/ingredients/image.model';
import { Music } from '@genfeedai/models/ingredients/music.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { Voice } from '@genfeedai/models/ingredients/voice.model';
import {
  axiosResponse,
  collectionDocument,
  installMockHttp,
  type MockHttpInstance,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import { IngredientsService } from '@services/content/ingredients.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  fetchDownloadBlob,
  saveDownloadBlob,
  ingredientDownloadFilenameForBlob,
} = vi.hoisted(() => ({
  fetchDownloadBlob: vi.fn(),
  saveDownloadBlob: vi.fn(),
  ingredientDownloadFilenameForBlob: vi.fn(
    () => 'Test Image-image-ing-123.png',
  ),
}));
vi.mock('@genfeedai/helpers/media/download/download.helper', () => ({
  fetchDownloadBlob,
  ingredientDownloadFilenameForBlob,
  saveDownloadBlob,
}));

describe('IngredientsService', () => {
  const token = 'ingredients-token';
  let service: IngredientsService;
  let http: MockHttpInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    IngredientsService.clearInstance();
    service = new IngredientsService('ingredients', token);
    http = installMockHttp(service);
  });

  const ingredient = {
    category: IngredientCategory.IMAGE,
    id: 'ing-123',
    metadata: { label: 'Test Image' },
  } as const;

  it('downloads the original straight from the CDN with a signed URL', async () => {
    const blob = new Blob(['png'], { type: 'image/png' });
    http.post.mockResolvedValue(
      axiosResponse(
        resourceDocument(
          {
            state: 'READY',
            url: 'https://cdn.genfeed.ai/ingredients/ing-123?Signature=abc',
          },
          { id: 'ing-123', type: 'media-delivery-grants' },
        ),
      ),
    );
    fetchDownloadBlob.mockResolvedValue(blob);

    await service.downloadOriginal(ingredient as IIngredient);

    expect(http.post).toHaveBeenCalledWith(
      'https://api.genfeed.ai/v1/ingredients/ing-123/original-grant',
    );
    expect(fetchDownloadBlob).toHaveBeenCalledWith(
      'https://cdn.genfeed.ai/ingredients/ing-123?Signature=abc',
    );
    expect(http.get).not.toHaveBeenCalled();
    expect(saveDownloadBlob).toHaveBeenCalledWith(
      blob,
      'Test Image-image-ing-123.png',
    );
  });

  it('relays the original through the API when the CDN is unreachable', async () => {
    const blob = new Blob(['png'], { type: 'image/png' });
    http.post.mockResolvedValue(
      axiosResponse(
        resourceDocument(
          {
            state: 'READY',
            url: 'https://cdn.genfeed.ai/ingredients/ing-123?Signature=abc',
          },
          { id: 'ing-123', type: 'media-delivery-grants' },
        ),
      ),
    );
    fetchDownloadBlob.mockRejectedValue(new TypeError('Failed to fetch'));
    http.get.mockResolvedValue({ data: blob });

    await service.downloadOriginal(ingredient as IIngredient);

    expect(http.get).toHaveBeenCalledWith(
      'https://api.genfeed.ai/v1/ingredients/ing-123/original-download',
      { responseType: 'blob', timeout: 600_000 },
    );
    expect(saveDownloadBlob).toHaveBeenCalledWith(
      blob,
      'Test Image-image-ing-123.png',
    );
  });

  it.each([
    ['image-1', 'png', 'image/png'],
    ['video-1', 'mp4', 'video/mp4'],
  ])(
    'downloads the watermarked %s straight from the CDN',
    async (id, extension, mimeType) => {
      const blob = new Blob([extension], { type: mimeType });
      http.post.mockResolvedValue(
        axiosResponse(
          resourceDocument(
            {
              filename: `${id}-watermarked.${extension}`,
              url: `https://cdn.genfeed.ai/exports/watermarked/${id}.${extension}`,
            },
            { id, type: 'ingredient-exports' },
          ),
        ),
      );
      fetchDownloadBlob.mockResolvedValue(blob);

      await service.downloadWatermarked(id);

      expect(http.post).toHaveBeenCalledWith(
        `https://api.genfeed.ai/v1/ingredients/${id}/export`,
        undefined,
        { timeout: 600_000 },
      );
      expect(fetchDownloadBlob).toHaveBeenCalledWith(
        `https://cdn.genfeed.ai/exports/watermarked/${id}.${extension}`,
      );
      expect(saveDownloadBlob).toHaveBeenCalledWith(
        blob,
        `${id}-watermarked.${extension}`,
      );
    },
  );

  it('surfaces the API reason when the watermarked export is refused', async () => {
    http.post.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), {
        isAxiosError: true,
        response: {
          data: { errors: [{ detail: 'Invalid brand watermark settings' }] },
          status: 400,
        },
      }),
    );

    await expect(service.downloadWatermarked('image-1')).rejects.toMatchObject({
      message: 'Invalid brand watermark settings',
      name: 'WatermarkExportError',
    });
    expect(saveDownloadBlob).not.toHaveBeenCalled();
  });

  describe('constructor model mapping', () => {
    const cases: Array<[string, unknown]> = [
      ['avatars', Avatar],
      ['gifs', GIF],
      ['images', Image],
      ['ingredients', Ingredient],
      ['musics', Music],
      ['videos', Video],
      ['voices', Voice],
      ['unknown-category', Ingredient],
    ];

    it.each(cases)('maps %s to its model class', (category, model) => {
      const categoryService = new IngredientsService(category, token);
      expect(categoryService.model).toBe(model);
    });
  });

  describe('getInstance', () => {
    it('supports the (category, token) signature and caches per key', () => {
      const first = IngredientsService.getInstance('videos', token);
      expect(first).toBeInstanceOf(IngredientsService);
      expect(IngredientsService.getInstance('videos', token)).toBe(first);
      expect(IngredientsService.getInstance('images', token)).not.toBe(first);
    });

    it('supports the single token signature with the default category', () => {
      const instance = IngredientsService.getInstance(token);
      expect(instance).toBe(IngredientsService.getInstance(token));
      expect(instance.model).toBe(Ingredient);
    });

    it('clearInstance clears a specific key or everything', () => {
      const scoped = IngredientsService.getInstance('videos', token);
      IngredientsService.clearInstance('videos', token);
      expect(IngredientsService.getInstance('videos', token)).not.toBe(scoped);

      const all = IngredientsService.getInstance(token);
      IngredientsService.clearInstance();
      expect(IngredientsService.getInstance(token)).not.toBe(all);
    });
  });

  describe('post', () => {
    it.each([
      [IngredientCategory.VIDEO],
      [IngredientCategory.IMAGE],
      [IngredientCategory.MUSIC],
      [IngredientCategory.AVATAR],
      ['custom-type'],
    ])('serializes and POSTs to /%s for typed creates', async (type) => {
      http.post.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Item' }, { id: 'ing_1' })),
      );

      const result = await service.post(type, { label: 'Item' });

      expect(http.post).toHaveBeenCalledWith(`/${type}`, { label: 'Item' });
      expect(result.id).toBe('ing_1');
    });

    it('falls back to the BaseService post for plain bodies', async () => {
      http.post.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Plain' }, { id: 'ing_2' })),
      );

      const result = await service.post({ label: 'Plain' });

      expect(http.post).toHaveBeenCalledWith('', { label: 'Plain' });
      expect(result.id).toBe('ing_2');
    });
  });

  it('findChildren GETs the children collection', async () => {
    http.get.mockResolvedValue(
      axiosResponse(collectionDocument([{ id: 'child_1', label: 'Child' }])),
    );

    const result = await service.findChildren('ing_1');

    expect(http.get).toHaveBeenCalledWith('ing_1/children');
    expect(result[0].id).toBe('child_1');
  });

  describe('findLineage', () => {
    it('GETs one lineage page with its pagination and hidden count', async () => {
      http.get.mockResolvedValue(
        axiosResponse({
          ...collectionDocument([{ id: 'ref_1', label: 'Sheet' }], {
            pagination: { limit: 24, page: 2, pages: 3, total: 55 },
          }),
          meta: { hiddenCount: 4 },
        }),
      );
      const signal = new AbortController().signal;

      const result = await service.findLineage(
        'ing_1',
        IngredientLineageDirection.MADE_FROM,
        { page: 2, signal },
      );

      expect(http.get).toHaveBeenCalledWith('ing_1/lineage/made-from', {
        params: { limit: undefined, page: 2 },
        signal,
      });
      expect(result).toMatchObject({
        hasNext: true,
        hiddenCount: 4,
        page: 2,
        pageSize: 24,
        total: 55,
        totalPages: 3,
      });
      expect(result.items[0]?.id).toBe('ref_1');
    });

    it('reports no hidden items when the API sends none', async () => {
      http.get.mockResolvedValue(axiosResponse(collectionDocument([])));

      const result = await service.findLineage(
        'ing_1',
        IngredientLineageDirection.USED_IN,
      );

      expect(http.get.mock.calls[0]?.[0]).toBe('ing_1/lineage/used-in');
      expect(result).toMatchObject({
        hasNext: false,
        hiddenCount: 0,
        items: [],
      });
    });
  });

  describe('versions', () => {
    const document = () => ({
      ...collectionDocument([
        { id: 'a', label: 'First' },
        { id: 'b', label: 'Second' },
      ]),
      meta: {
        activeVersionId: 'b',
        isLineageAvailable: true,
        rootId: 'a',
        versions: [
          { id: 'a', isActive: false, number: 1, relation: 'original' },
          { id: 'b', isActive: true, number: 2, relation: 'version' },
        ],
      },
    });

    it('reads the history with its items in version order', async () => {
      http.get.mockResolvedValue(axiosResponse(document()));

      const history = await service.findVersions('b');

      expect(http.get.mock.calls[0]?.[0]).toBe('b/versions');
      expect(history).toMatchObject({
        activeVersionId: 'b',
        ingredientId: 'b',
        isLineageAvailable: true,
        rootId: 'a',
      });
      expect(history.items.map((item) => item.id)).toEqual(['a', 'b']);
      expect(history.versions.map((entry) => entry.number)).toEqual([1, 2]);
    });

    it('PATCHes the chosen version and returns the new history', async () => {
      http.patch.mockResolvedValue(axiosResponse(document()));

      const history = await service.setActiveVersion('a', 'b');

      expect(http.patch).toHaveBeenCalledWith('a/versions/active', {
        versionId: 'b',
      });
      expect(history.activeVersionId).toBe('b');
    });
  });

  describe('findByIds', () => {
    it('returns [] without a request for empty ids', async () => {
      const result = await service.findByIds([]);
      expect(result).toEqual([]);
      expect(http.get).not.toHaveBeenCalled();
    });

    it('GETs the batch endpoint with comma-joined ids', async () => {
      http.get.mockResolvedValue(
        axiosResponse(collectionDocument([{ id: 'ing_1', label: 'A' }])),
      );

      const { signal } = new AbortController();
      const result = await service.findByIds(['ing_1', 'ing_2'], signal);

      expect(http.get).toHaveBeenCalledWith('batch?ids=ing_1,ing_2', {
        signal,
      });
      expect(result).toHaveLength(1);
    });
  });

  describe('uploads', () => {
    it('postUpload POSTs form data and reports progress', async () => {
      http.post.mockImplementation(
        (
          _url: string,
          _body: FormData,
          config: {
            onUploadProgress: (event: {
              loaded: number;
              total?: number;
            }) => void;
          },
        ) => {
          config.onUploadProgress({ loaded: 50, total: 100 });
          config.onUploadProgress({ loaded: 100 });
          return Promise.resolve(
            axiosResponse(resourceDocument({ label: 'Up' }, { id: 'ing_up' })),
          );
        },
      );
      const progress = vi.fn();
      const formData = new FormData();

      const result = await service.postUpload(formData, progress);

      expect(http.post).toHaveBeenCalledWith(
        'upload',
        formData,
        expect.objectContaining({ timeout: 300_000 }),
      );
      expect(progress).toHaveBeenNthCalledWith(1, 50, 50, 100);
      expect(progress).toHaveBeenNthCalledWith(2, 0, 100, 0);
      expect(result.id).toBe('ing_up');
    });

    it('retains upload rejection and forwards only caller-owned presentation options', async () => {
      const failure = {
        errors: [{ status: '413', detail: 'Upload rejected permanently' }],
      };
      http.post.mockRejectedValue(failure);
      const formData = new FormData();
      await expect(
        service.postUpload(formData, undefined, {
          handledErrorStatuses: [413, 415, 422],
        }),
      ).rejects.toBe(failure);
      expect(http.post).toHaveBeenCalledWith(
        'upload',
        formData,
        expect.objectContaining({
          timeout: 300_000,
          handledErrorStatuses: [413, 415, 422],
          onUploadProgress: expect.any(Function),
        }),
      );
    });

    it('getPresignedUploadUrl POSTs file metadata and extracts the resource', async () => {
      http.post.mockResolvedValue(
        axiosResponse(
          resourceDocument(
            {
              expiresIn: 900,
              publicUrl: 'https://cdn/x.png',
              s3Key: 'uploads/x.png',
              uploadUrl: 'https://s3/upload',
            },
            { id: 'upload_1' },
          ),
        ),
      );

      const result = await service.getPresignedUploadUrl(
        'x.png',
        'image/png',
        'IMAGE',
        2048,
      );

      expect(http.post).toHaveBeenCalledWith('upload/presigned', {
        category: 'IMAGE',
        contentType: 'image/png',
        filename: 'x.png',
        sizeBytes: 2048,
      });
      expect(result).toMatchObject({
        id: 'upload_1',
        s3Key: 'uploads/x.png',
        uploadUrl: 'https://s3/upload',
      });
    });

    it('getPresignedUploadUrl passes on who can see the upload', async () => {
      http.post.mockResolvedValue(
        axiosResponse(resourceDocument({}, { id: 'upload_2' })),
      );

      await service.getPresignedUploadUrl(
        'x.png',
        'image/png',
        'IMAGE',
        2048,
        AssetScope.USER,
      );

      expect(http.post.mock.calls[0]?.[1]).toMatchObject({
        scope: AssetScope.USER,
      });
    });

    it('confirmUpload POSTs the upload confirmation', async () => {
      http.post.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Done' }, { id: 'ing_c' })),
      );

      const result = await service.confirmUpload('upload_1');

      expect(http.post).toHaveBeenCalledWith('upload/confirm/upload_1');
      expect(result.id).toBe('ing_c');
    });

    it('uploadDirectToS3 rejects local uploads without key metadata', async () => {
      const file = new File(['bytes'], 'x.png', { type: 'image/png' });

      await expect(
        service.uploadDirectToS3(file, 'https://files.local/v1/files/upload'),
      ).rejects.toThrow('self-hosted uploads require { key, type }');
    });
  });

  describe('item actions', () => {
    it('vote POSTs the entity to /votes', async () => {
      http.post.mockResolvedValue(axiosResponse(undefined));

      await service.vote('ing_1');

      expect(http.post).toHaveBeenCalledTimes(1);
      const [url, body] = http.post.mock.calls[0];
      expect(String(url)).toMatch(/\/votes$/);
      expect(body).toEqual({ entity: 'ing_1', entityModel: 'Ingredient' });
    });

    it('unvote DELETEs /votes with the entity query', async () => {
      http.delete.mockResolvedValue(axiosResponse(undefined));

      await service.unvote('ing_1');

      expect(http.post).not.toHaveBeenCalled();
      const [url, config] = http.delete.mock.calls[0];
      expect(String(url)).toMatch(/\/votes$/);
      expect(config).toEqual({ params: { entity: 'ing_1' } });
    });

    it('postClone POSTs to the clone endpoint', async () => {
      http.post.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Clone' }, { id: 'ing_cl' })),
      );

      const result = await service.postClone('ing_1');

      expect(http.post).toHaveBeenCalledWith('ing_1/clone');
      expect(result.id).toBe('ing_cl');
    });

    it('postUpscale POSTs upscale params', async () => {
      http.post.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Up' }, { id: 'ing_u' })),
      );

      await service.postUpscale('ing_1', { scale: 2 });

      expect(http.post).toHaveBeenCalledWith('ing_1/upscale', { scale: 2 });
    });

    it('patchMetadata serializes and PATCHes metadata', async () => {
      http.patch.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Meta' }, { id: 'ing_m' })),
      );

      await service.patchMetadata('ing_1', { label: 'Meta' });

      expect(http.patch).toHaveBeenCalledWith('ing_1/metadata', {
        label: 'Meta',
      });
    });

    it('patchMetadata rejects server-owned metadata fields at compile time', () => {
      // The request contract carries a label and a description only.
      const request = (
        patch: Parameters<IngredientsService['patchMetadata']>[1],
      ) => patch;

      expect(request({ description: 'Notes', label: 'Meta' })).toEqual({
        description: 'Notes',
        label: 'Meta',
      });
      // @ts-expect-error width is a server-owned metadata field
      request({ width: 1280 });
      // @ts-expect-error the metadata id is server-owned
      request({ id: 'metadata-1', label: 'Meta' });
    });

    it('refreshMetadata POSTs to the metadata endpoint', async () => {
      http.post.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Fresh' }, { id: 'ing_f' })),
      );

      await service.refreshMetadata('ing_1');

      expect(http.post).toHaveBeenCalledWith('ing_1/metadata');
    });

    it('patchTags wraps tag ids in the data envelope', async () => {
      http.patch.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Tagged' }, { id: 'ing_t' })),
      );

      await service.patchTags('ing_1', ['tag_1', 'tag_2']);

      expect(http.patch).toHaveBeenCalledWith('ing_1/tags', {
        data: { attributes: { tags: ['tag_1', 'tag_2'] } },
      });
    });

    it('bulkTag POSTs the selection and one tag, and reads the counts', async () => {
      const counts = {
        changed: 2,
        failed: 0,
        failedIds: [],
        skipped: 1,
        skippedIds: ['c'],
      };
      http.post.mockResolvedValue(axiosResponse(counts));

      const result = await service.bulkTag({
        action: TagBulkAction.ADD,
        ids: ['a', 'b', 'c'],
        tagId: 'tag_1',
      });

      expect(http.post).toHaveBeenCalledWith('tags/bulk', {
        action: 'add',
        ids: ['a', 'b', 'c'],
        tagId: 'tag_1',
      });
      expect(result).toEqual(counts);
    });

    it('bulkTag also reads counts wrapped in a JSON API resource', async () => {
      http.post.mockResolvedValue(
        axiosResponse(
          resourceDocument(
            { changed: 1, failed: 0, skipped: 0 },
            { id: 'bulk_tag' },
          ),
        ),
      );

      const result = await service.bulkTag({
        action: TagBulkAction.REMOVE,
        ids: ['a'],
        tagId: 'tag_1',
      });

      expect(result).toMatchObject({ changed: 1, failed: 0, skipped: 0 });
    });

    it('bulkTag lets a failed request reach the caller', async () => {
      http.post.mockRejectedValue(new Error('Over the limit'));

      await expect(
        service.bulkTag({
          action: TagBulkAction.ADD,
          ids: ['a'],
          tagId: 'tag_1',
        }),
      ).rejects.toThrow('Over the limit');
    });

    it('moveToFolder sends the folder id, and null to take the asset out of its folder', async () => {
      http.patch.mockResolvedValue(
        axiosResponse(resourceDocument({}, { id: 'ing_1' })),
      );

      await service.moveToFolder('ing_1', 'folder_1');
      await service.moveToFolder('ing_1', null);

      expect(http.patch).toHaveBeenNthCalledWith(1, 'ing_1', {
        folderId: 'folder_1',
      });
      expect(http.patch).toHaveBeenNthCalledWith(2, 'ing_1', {
        folderId: null,
      });
    });

    it('bulkDelete DELETEs with the serialized body', async () => {
      http.delete.mockResolvedValue(
        axiosResponse(resourceDocument({ deletedCount: 2 }, { id: 'bulk_1' })),
      );

      const result = await service.bulkDelete({
        ids: ['a', 'b'],
        type: 'ingredients-delete',
      });

      expect(http.delete).toHaveBeenCalledWith('', {
        data: { ids: ['a', 'b'], type: 'ingredients-delete' },
      });
      expect(result).toMatchObject({ deletedCount: 2 });
    });

    it('bulkDelete reads the plain response from the registered API route', async () => {
      const response = {
        deleted: ['a'],
        failed: ['b'],
        message: 'Successfully deleted 1 ingredient(s), failed to delete 1',
      };
      http.delete.mockResolvedValue(axiosResponse(response));
      expect(
        await service.bulkDelete({
          ids: ['a', 'b'],
          type: 'ingredients-delete',
        }),
      ).toEqual(response);
    });

    it('bulkRestore POSTs the ids and returns each outcome', async () => {
      const response = { failed: ['b'], restored: ['a'] };
      http.post.mockResolvedValue(axiosResponse(response));

      const result = await service.bulkRestore(['a', 'b']);

      expect(http.post).toHaveBeenCalledWith('restore', { ids: ['a', 'b'] });
      expect(result).toEqual(response);
    });

    it('getPosts GETs the posts using an ingredient', async () => {
      http.get.mockResolvedValue(
        axiosResponse(collectionDocument([{ id: 'post_1', label: 'Post' }])),
      );

      const result = await service.getPosts('ing_1');

      expect(http.get).toHaveBeenCalledWith('ing_1/posts');
      expect(result[0]).toMatchObject({ id: 'post_1' });
    });
  });
});
