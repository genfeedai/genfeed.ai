import { PersonaAvailabilityMode } from '@genfeedai/contracts';
import {
  axiosResponse,
  collectionDocument,
  installMockHttp,
} from '@services/__mocks__/http.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Persona, PersonasService } from './personas.service';

describe('PersonasService', () => {
  let service: PersonasService;

  beforeEach(() => {
    service = new PersonasService('personas-token');
  });

  it('reuses a singleton per token', () => {
    const first = PersonasService.getInstance('tok');
    expect(PersonasService.getInstance('tok')).toBe(first);
  });

  it('posts the sheet-prompt body and returns the composed prompt', async () => {
    const post = vi.fn().mockResolvedValue({
      data: { prompt: 'CHARACTER REFERENCE SHEET PRESET v1.0.0\n...' },
    });
    (service as unknown as { instance: { post: typeof post } }).instance = {
      post,
    };

    const result = await service.composeSheetPrompt({
      description: 'a tall woman',
      isNonHumanoid: true,
    });

    expect(post).toHaveBeenCalledWith('/sheet-prompt', {
      description: 'a tall woman',
      isNonHumanoid: true,
    });
    expect(result.prompt).toContain('CHARACTER REFERENCE SHEET PRESET');
  });

  it('looks up which characters use the assets as references', async () => {
    const usage = [
      {
        characters: [{ handle: 'vincent', id: 'p1', label: 'Vincent' }],
        ingredientId: 'img-1',
      },
    ];
    const post = vi.fn().mockResolvedValue({ data: { data: usage } });
    (service as unknown as { instance: { post: typeof post } }).instance = {
      post,
    };

    const result = await service.findReferenceUsage(['img-1', 'img-1']);

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      '/reference-usage',
      { ingredientIds: ['img-1'] },
      { signal: undefined },
    );
    expect(result).toEqual(usage);
  });

  it('splits a lookup larger than the endpoint cap into several requests', async () => {
    const post = vi.fn().mockResolvedValue({ data: { data: [] } });
    (service as unknown as { instance: { post: typeof post } }).instance = {
      post,
    };
    const ids = Array.from({ length: 101 }, (_, index) => `img-${index}`);

    await service.findReferenceUsage(ids);

    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0][1].ingredientIds).toHaveLength(100);
    expect(post.mock.calls[1][1].ingredientIds).toEqual(['img-100']);
  });

  it('creates a persona from an approved sheet', async () => {
    const post = vi.fn().mockResolvedValue({
      data: { data: { handle: 'anna', id: 'p1', label: 'Anna' } },
    });
    (service as unknown as { instance: { post: typeof post } }).instance = {
      post,
    };

    const persona = await service.createFromSheet({
      assetId: 'img-1',
      handle: 'anna',
      label: 'Anna',
    });

    expect(post).toHaveBeenCalledWith('/from-sheet', {
      assetId: 'img-1',
      handle: 'anna',
      label: 'Anna',
    });
    expect(persona).toBeInstanceOf(Persona);
    expect(persona.handle).toBe('anna');
  });

  it('patches character availability and maps the response', async () => {
    const patch = vi.fn().mockResolvedValue({
      data: {
        data: { id: 'p1', type: 'persona', attributes: { label: 'Anna' } },
      },
    });
    (service as unknown as { instance: { patch: typeof patch } }).instance = {
      patch,
    };

    await service.updateAvailability('p1', {
      brandIds: ['b2'],
      mode: PersonaAvailabilityMode.SELECTED_BRANDS,
    });

    expect(patch).toHaveBeenCalledWith('/p1/availability', {
      brandIds: ['b2'],
      mode: PersonaAvailabilityMode.SELECTED_BRANDS,
    });
  });

  it('moves the owning brand through the ownership route', async () => {
    const patch = vi.fn().mockResolvedValue({
      data: {
        data: { id: 'p1', type: 'persona', attributes: { label: 'Anna' } },
      },
    });
    (service as unknown as { instance: { patch: typeof patch } }).instance = {
      patch,
    };

    await service.moveOwnership('p1', 'b2');

    expect(patch).toHaveBeenCalledWith('/p1/owner', { brandId: 'b2' });
  });

  it('maps availability fields onto character list items', async () => {
    vi.spyOn(service, 'findAllPages').mockResolvedValue([
      new Persona({
        availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
        availableBrandCount: 3,
        availableBrandIds: [],
        handle: 'anna',
        id: 'p1',
        isShared: true,
        label: 'Anna',
        owningBrandId: 'b1',
        owningBrandName: 'Podcast',
      }),
    ]);

    await expect(service.listCharacters()).resolves.toEqual([
      expect.objectContaining({
        availableBrandCount: 3,
        isShared: true,
        owningBrandName: 'Podcast',
      }),
    ]);
  });

  it('lists one server page of characters when a page is requested', async () => {
    const findAll = vi
      .spyOn(service, 'findAll')
      .mockResolvedValue([new Persona({ id: 'p2', label: 'Ben' })]);
    const findAllPages = vi.spyOn(service, 'findAllPages');
    const signal = new AbortController().signal;

    const result = await service.listCharacters({ limit: 15, page: 2 }, signal);

    expect(findAll).toHaveBeenCalledWith({ limit: 15, page: 2 }, signal);
    expect(findAllPages).not.toHaveBeenCalled();
    expect(result).toEqual([expect.objectContaining({ id: 'p2' })]);
  });

  it('lists every character across pages when no page is requested', async () => {
    const findAllPages = vi
      .spyOn(service, 'findAllPages')
      .mockResolvedValue([new Persona({ id: 'p3', label: 'Cy' })]);

    const result = await service.listCharacters();

    expect(findAllPages).toHaveBeenCalledWith({}, undefined);
    expect(result).toEqual([expect.objectContaining({ id: 'p3' })]);
  });

  it('lists every character for an explicit brand', async () => {
    const findAllPages = vi
      .spyOn(service, 'findAllPages')
      .mockResolvedValue([new Persona({ id: 'p1', label: 'Anna' })]);
    const signal = new AbortController().signal;

    const result = await service.listAllCharacters({ brandId: 'b2', signal });

    expect(findAllPages).toHaveBeenCalledWith({ brandId: 'b2' }, signal);
    expect(result).toEqual([expect.objectContaining({ id: 'p1' })]);
  });

  it('manages ordered character references through the references routes', async () => {
    const items = [{ ingredientId: 'img-2', position: 0 }];
    const get = vi.fn().mockResolvedValue({ data: { data: items } });
    const post = vi.fn().mockResolvedValue({ data: { data: items } });
    const put = vi.fn().mockResolvedValue({ data: { data: items } });
    const del = vi.fn().mockResolvedValue({ data: { data: items } });
    (service as unknown as { instance: unknown }).instance = {
      delete: del,
      get,
      post,
      put,
    };

    expect(await service.listReferences('p1')).toEqual(items);
    expect(await service.addReferences('p1', ['img-2'])).toEqual(items);
    expect(await service.reorderReferences('p1', ['img-2', 'img-1'])).toEqual(
      items,
    );
    expect(await service.removeReference('p1', 'img-1')).toEqual(items);

    expect(get).toHaveBeenCalledWith('/p1/references');
    expect(post).toHaveBeenCalledWith('/p1/references', {
      ingredientIds: ['img-2'],
    });
    expect(put).toHaveBeenCalledWith('/p1/references', {
      ingredientIds: ['img-2', 'img-1'],
    });
    expect(del).toHaveBeenCalledWith('/p1/references/img-1');
  });
  it('maps a character page while preserving its server pagination', async () => {
    const http = installMockHttp(service);
    http.get.mockResolvedValue(
      axiosResponse(
        collectionDocument([{ id: 'p2', label: 'Ben', handle: 'ben' }], {
          pagination: { limit: 15, page: 2, pages: 5, total: 61 },
        }),
      ),
    );
    const page = await service.listCharactersPage(
      { limit: 15, page: 2 },
      new AbortController().signal,
    );
    expect(page).toMatchObject({
      page: 2,
      total: 61,
      totalPages: 5,
      items: [expect.objectContaining({ id: 'p2', label: 'Ben' })],
    });
    expect(page.items[0].referenceIngredientIds).toEqual([]);
  });

  it('sends a typed character search and leaves a blank one out', async () => {
    const http = installMockHttp(service);
    http.get.mockResolvedValue(axiosResponse(collectionDocument([])));

    await service.listCharactersPage({ page: 1, search: ' ben ' });
    await service.listCharactersPage({ page: 1, search: '  ' });

    expect(http.get.mock.calls.map(([, config]) => config.params)).toEqual([
      { page: 1, search: 'ben' },
      { page: 1 },
    ]);
  });
});
