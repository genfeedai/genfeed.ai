import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { filmCopy } from './film-copy';
import {
  clearFilmDraft,
  type FilmDraft,
  filmDraftKey,
  readFilmDraft,
  saveFilmDraft,
} from './film-draft';
import { FilmStart } from './film-start';

const draft: FilmDraft = {
  answers: { recipient: 'mum' },
  asksRecipient: false,
  cast: [{ id: 'lead', name: 'Mia', age: '33', role: 'mum', looks: {} }],
  email: '',
  extras: [],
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
});
