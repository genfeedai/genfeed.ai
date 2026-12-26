import {
  collectionDocument,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import { installFakeHttpRoutes } from '@services/__mocks__/http-routes.fake';
import { PromptsService } from '@services/content/prompts.service';
import { describe, expect, it } from 'vitest';

const service = new PromptsService('prompts-token');

describe('PromptsService', () => {
  it('returns the prompt a remix creates', async () => {
    installFakeHttpRoutes(service, {
      'POST prompt-1/remix': resourceDocument(
        { original: 'A red fox' },
        { id: 'prompt-2' },
      ),
    });

    expect(await service.postRemix('prompt-1')).toMatchObject({
      id: 'prompt-2',
      original: 'A red fox',
    });
  });

  it('returns the enhanced prompt', async () => {
    installFakeHttpRoutes(service, {
      'PATCH prompt-1/enhance': resourceDocument(
        { enhanced: 'A red fox at dawn' },
        { id: 'prompt-1' },
      ),
    });

    expect(await service.postEnhance('prompt-1')).toMatchObject({
      enhanced: 'A red fox at dawn',
      id: 'prompt-1',
    });
  });

  it('pages through prompts that never produced a generation', async () => {
    installFakeHttpRoutes(service, {
      'GET admin/without-generation?page=2': collectionDocument(
        [{ id: 'prompt-3', original: 'Unused' }],
        { pagination: { limit: 1, page: 2, pages: 3, total: 3 } },
      ),
    });

    const page = await service.findAdminWithoutGeneration({ page: 2 });

    expect(page.items.map((prompt) => prompt.id)).toEqual(['prompt-3']);
    expect(page).toMatchObject({ page: 2, totalPages: 3 });
  });
});
