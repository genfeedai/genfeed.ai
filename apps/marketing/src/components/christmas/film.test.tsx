import { FILM_RECIPIENTS, FILM_TYPES } from '@genfeedai/contracts/constants';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { filmCopy } from './film-copy';
import { FilmOrderPage } from './film-order';
import { questions, sample } from './film-questions';
import { FilmStart } from './film-start';

const preview = vi.fn();
const upload = vi.fn(async () => ({ uploadId: 'file' }));
const get = vi.fn();
const update = vi.fn(async () => undefined);
vi.mock('./christmas-api', async (original) => ({
  ...(await original<typeof import('./christmas-api')>()),
  previewFilm: (body: unknown) => preview(body),
  uploadEventPhoto: () => upload(),
  getFilm: () => get(),
  updateFilm: (...args: []) => update(...args),
}));

/** Fills a dog and an `other` pet, checking each gate on the way. */
function addPets(scope: ReturnType<typeof within>) {
  const { t } = filmCopy('en');
  const isBlocked = () =>
    scope.getByRole('button', { name: t('next') }).hasAttribute('disabled');
  const type = (field: HTMLElement, value: string) =>
    fireEvent.change(field, { target: { value } });
  fireEvent.click(scope.getByText(t('addPet')));
  expect(isBlocked()).toBe(true);
  type(scope.getByLabelText(t('petName')), 'Bruno');
  type(scope.getByLabelText(t('appearance')), 'Brown beagle, white paws');
  expect(isBlocked()).toBe(false);
  fireEvent.click(scope.getByText(t('addPet')));
  expect(scope.queryByText(t('addPet'))).toBeNull();
  const second = within(scope.getByRole('group', { name: `${t('pet')} 2` }));
  type(second.getByLabelText(t('petName')), 'Pip');
  type(second.getByLabelText(t('appearance')), 'Grey, one floppy ear');
  fireEvent.click(second.getByRole('radio', { name: t('other') }));
  expect(isBlocked()).toBe(true);
  type(second.getByLabelText(t('otherSpecies')), 'Rabbit');
  expect(isBlocked()).toBe(false);
}

describe('Christmas film', () => {
  it.each(['en', 'fr', 'de', 'es'] as const)(
    'has localized recipient examples, questions and samples in %s',
    (locale) => {
      const { example, gift } = filmCopy(locale);
      expect(new Set(FILM_RECIPIENTS.map(gift)).size).toBe(6);
      expect(new Set(FILM_RECIPIENTS.map(example)).size).toBe(6);
      for (const type of FILM_TYPES) {
        const steps = questions(type);
        expect(steps.every((q) => q.label[locale])).toBe(true);
        expect(steps.filter((q) => !q.when).length).toBeGreaterThanOrEqual(15);
        expect(sample(type, locale, ['Mia'])).toContain('Mia');
      }
    },
  );
  it.each(['describe', 'together'])(
    'walks the questionnaire and requests a private poster with %s',
    async (mode) => {
      const { t } = filmCopy('en');
      preview
        .mockReset()
        .mockRejectedValue(new Error('stop before navigation'));
      upload.mockClear();
      render(<FilmStart locale="en" />);
      fireEvent.click(screen.getByText(t('start')));
      const scope = within(await screen.findByRole('dialog'));
      for (const q of questions('couple')) {
        if (q.when && q.when.equals !== mode) continue;
        expect(scope.getByText(q.label.en)).toBeTruthy();
        if (q.key === 'people') {
          for (const field of ['name', 'age', 'role'] as const)
            fireEvent.change(scope.getByLabelText(t(field)), {
              target: {
                value:
                  field === 'name' ? 'Mia' : field === 'age' ? '33' : 'lead',
              },
            });
        } else if (q.type === 'pets') {
          if (mode === 'describe') addPets(scope);
        } else if (q.key === 'photoMode' || q.key === 'tone') {
          const option = q.options?.find(
            (o) => o.value === (q.key === 'tone' ? 'quiet' : mode),
          );
          fireEvent.click(scope.getByText(option?.label.en ?? ''));
        } else if (q.type === 'photos') {
          fireEvent.change(scope.getByLabelText(/JPG/), {
            target: {
              files: [new File(['test'], 'test.jpg', { type: 'image/jpeg' })],
            },
          });
        } else if (q.type === 'descriptions' || q.type === 'text') {
          fireEvent.change(scope.getByRole('textbox'), {
            target: {
              value: q.type === 'descriptions' ? 'Glasses' : 'A walk together',
            },
          });
        }
        fireEvent.click(scope.getByText(t('next')));
      }
      expect(scope.getByText(t('notice'))).toBeTruthy();
      expect(upload).not.toHaveBeenCalled();
      // Listening to a sample never changes the pick.
      const play = vi
        .spyOn(window.HTMLMediaElement.prototype, 'play')
        .mockResolvedValue();
      const bill = await scope.findByRole('button', {
        name: `${t('playSample')}: Bill`,
      });
      const george = scope.getByRole('radio', { name: /^George/ });
      fireEvent.click(bill);
      expect(play).toHaveBeenCalledOnce();
      expect(george.getAttribute('aria-checked')).toBe('true');
      play.mockRestore();
      if (mode === 'describe')
        fireEvent.click(scope.getByRole('radio', { name: /^Bill/ }));
      fireEvent.change(scope.getByLabelText(t('email')), {
        target: { value: 'mia@example.com' },
      });
      fireEvent.click(scope.getByText(t('start')));
      await waitFor(() =>
        expect(preview).toHaveBeenCalledWith(
          expect.objectContaining({
            names: ['Mia'],
            email: 'mia@example.com',
            narrator:
              mode === 'describe'
                ? 'pqHfZKP75CvOlQylNhV4'
                : 'JBFqnCBsd6RMkjVDRZzb',
            descriptions: mode === 'describe' ? ['Glasses'] : undefined,
            uploadIds: mode === 'describe' ? undefined : ['file'],
            pets:
              mode === 'describe'
                ? [
                    {
                      name: 'Bruno',
                      species: 'dog',
                      appearance: 'Brown beagle, white paws',
                    },
                    {
                      name: 'Pip',
                      species: 'other',
                      otherSpecies: 'Rabbit',
                      appearance: 'Grey, one floppy ear',
                    },
                  ]
                : undefined,
          }),
        ),
      );
      expect(upload).toHaveBeenCalledTimes(mode === 'describe' ? 0 : 1);
    },
  );
  it('approves the edited narration and disables further changes at the limit', async () => {
    get.mockResolvedValue({
      names: ['Mia'],
      paid: true,
      tier: 'classic',
      phase: 'review',
      filmType: 'kids',
      addons: ['book', 'song', 'radio'],
      files: {},
      scenes: [
        { id: 'one', narration: 'Snow.', url: 'https://test.invalid/art.jpg' },
      ],
      regenerations: 3,
    });
    render(<FilmOrderPage token="private" locale="en" />);
    fireEvent.change(await screen.findByDisplayValue('Snow.'), {
      target: { value: 'The first snow.' },
    });
    expect(
      screen.getByRole('button', { name: /Redraw/ }).hasAttribute('disabled'),
    ).toBe(true);
    fireEvent.click(screen.getByText(filmCopy('en').t('approve')));
    expect(update).toHaveBeenCalledWith('private', {
      lines: ['The first snow.'],
    });
  });
});
