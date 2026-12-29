import { collectionDocument } from '@services/__mocks__/http.mock';
import { ElementsService } from '@services/elements/elements.service';
import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ElementsService', () => {
  it('puts every element collection under its own key', async () => {
    const keys = [
      'blacklists',
      'cameraMovements',
      'cameras',
      'lenses',
      'lightings',
      'moods',
      'scenes',
      'sounds',
      'styles',
    ];
    vi.spyOn(axios, 'get').mockResolvedValue({
      data: {
        data: Object.fromEntries(
          keys.map((key) => [
            key,
            collectionDocument([{ id: `${key}-1`, label: key }]),
          ]),
        ),
      },
    });

    const elements = await ElementsService.findAllElements('elements-token');

    expect(
      Object.fromEntries(
        Object.entries(elements).map(([key, rows]) => [
          key,
          rows.map((row: { id: string }) => row.id),
        ]),
      ),
    ).toEqual(Object.fromEntries(keys.map((key) => [key, [`${key}-1`]])));
  });
});
