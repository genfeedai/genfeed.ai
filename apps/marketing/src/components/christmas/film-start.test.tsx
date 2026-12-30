import { CHRISTMAS_RECIPIENTS } from '@genfeedai/contracts/constants';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filmCopy } from './film-copy';
import {
  clearFilmDraft,
  type FilmDraft,
  filmDraftKey,
  readFilmDraft,
  saveFilmDraft,
} from './film-draft';
import FilmQuestionnaire from './film-questionnaire';
import { FilmStart } from './film-start';

vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const draft: FilmDraft = {
  answers: { recipient: 'mum' },
  asksRecipient: false,
  cast: [{ id: 'lead', name: 'Mia', age: '33', role: 'mum', looks: {} }],
  email: '',
  extras: [],
  format: 'portrait',
  narrator: 'voice',
  pets: [],
  step: 2,
};

describe('starting the Christmas film', () => {
  afterEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('links to the questionnaire page with the gift and the ad tags, never other parameters', () => {
    window.history.replaceState(
      null,
      '',
      '/de/christmas/mum?utm_source=meta&fbclid=F1&utm_term=&session=x',
    );
    render(<FilmStart locale="de" recipient="mum" />);
    const link = screen.getByRole('link', { name: filmCopy('de').t('start') });
    expect(link.getAttribute('href')).toBe(
      '/de/christmas/start?recipient=mum&fbclid=F1&utm_source=meta',
    );
  });

  it('adds a film to a photos order under that order’s private link', () => {
    render(<FilmStart locale="en" photoOrderToken="a/b" />);
    expect(
      screen
        .getByRole('link', { name: filmCopy('en').t('upsell') })
        .getAttribute('href'),
    ).toBe('/christmas/photos/a%2Fb/film');
  });

  it('forgets saved answers after a week', () => {
    saveFilmDraft('test', draft);
    const now = Date.now();
    expect(readFilmDraft('test', now)).toEqual(draft);
    expect(readFilmDraft('test', now + 8 * 24 * 60 * 60 * 1000)).toBeNull();
    expect(window.localStorage.getItem('test')).toBeNull();
  });

  it('forgets saved answers dated in the future', () => {
    saveFilmDraft('test', draft);
    expect(readFilmDraft('test', Date.now() - 60_000)).toBeNull();
    expect(window.localStorage.getItem('test')).toBeNull();
  });

  it('clears only the answers that were submitted', () => {
    saveFilmDraft('test', draft);
    clearFilmDraft('test', { ...draft, email: 'other@example.com' });
    expect(readFilmDraft('test')).toEqual(draft);
    clearFilmDraft('test', draft);
    expect(window.localStorage.getItem('test')).toBeNull();
  });

  it('sends a Valentine’s visitor to the Valentine’s questionnaire', () => {
    render(<FilmStart locale="fr" recipient="partner" slug="valentines-day" />);
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      '/fr/valentines-day/start?recipient=partner',
    );
    expect(filmDraftKey('valentines-day', 'partner')).not.toBe(
      filmDraftKey('christmas', 'partner'),
    );
  });

  it('keeps answers per gift and per photos order, never storing the order link', () => {
    const keys = [
      filmDraftKey('christmas', 'partner'),
      filmDraftKey('christmas', 'kids'),
      filmDraftKey('christmas', 'partner', 'secret-a'),
      filmDraftKey('christmas', 'partner', 'secret-b'),
    ];
    expect(new Set(keys).size).toBe(4);
    expect(keys.join()).not.toContain('secret');
    expect(filmDraftKey('christmas', 'kids', 'secret-a')).toBe(keys[2]);
  });

  it.each(['en', 'de', 'fr', 'es'] as const)(
    'shows a decorative picture on every gift and none on the next question (%s)',
    (locale) => {
      vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
      render(
        <FilmQuestionnaire isStandalone locale={locale} slug="christmas" />,
      );
      const { recipient } = filmCopy(locale);
      const pictures = CHRISTMAS_RECIPIENTS.map((who) => {
        // The exact name: the picture adds nothing for a screen reader.
        const tile = screen.getByRole('radio', { name: recipient(who) });
        const picture = tile.querySelector('img');
        expect(tile.firstElementChild).toBe(picture);
        expect(picture).toHaveAttribute('alt', '');
        return picture?.getAttribute('src');
      });
      expect(new Set(pictures).size).toBe(6);

      const partner = screen.getByRole('radio', { name: recipient('partner') });
      fireEvent.click(partner.querySelector('img') ?? partner, { detail: 1 });
      expect(
        screen.queryByRole('radio', { name: recipient('mum') }),
      ).toBeNull();
      for (const tile of screen.getAllByRole('radio')) {
        expect(tile.querySelector('img')).toBeNull();
      }
    },
  );

  it('keeps another occasion’s gifts free of Christmas pictures', () => {
    render(
      <FilmQuestionnaire isStandalone locale="en" slug="valentines-day" />,
    );
    const partner = screen.getByRole('radio', {
      name: filmCopy('en', 'valentines-day').recipient('partner'),
    });
    expect(partner.querySelector('img')).toBeNull();
  });
});
