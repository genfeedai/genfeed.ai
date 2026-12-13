import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { filmCopy } from './film-copy';
import { type FilmDraft, readFilmDraft, saveFilmDraft } from './film-draft';
import { FilmStart } from './film-start';

const draft: FilmDraft = {
  answers: { recipient: 'mum' },
  cast: [{ id: 'lead', name: 'Mia', age: '33', role: 'mum', description: '' }],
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
    const now = Date.now();
    saveFilmDraft('test', draft);
    expect(readFilmDraft('test', now)).toEqual(draft);
    expect(readFilmDraft('test', now + 8 * 24 * 60 * 60 * 1000)).toBeNull();
    expect(window.localStorage.getItem('test')).toBeNull();
  });
});
