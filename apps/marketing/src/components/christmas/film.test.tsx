import { GIFT_ROUTES } from '@data/gift-paths';
import {
  CHRISTMAS_RECIPIENTS,
  EVENT_PAGES,
  FILM_TYPES,
  VALENTINES_RECIPIENTS,
} from '@genfeedai/contracts/constants';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventApiError } from './christmas-api';
import { filmCopy } from './film-copy';
import { filmDraftKey } from './film-draft';
import { FilmHero } from './film-landing';
import { FilmOrderPage } from './film-order';
import FilmQuestionnaire from './film-questionnaire';
import { questions, sample } from './film-questions';

const capture = vi.fn();
vi.mock('@website-src/analytics/posthog-client', () => ({
  captureWebsiteAnalyticsEvent: (...args: unknown[]) => capture(...args),
  isWebsiteAnalyticsEnabled: () => true,
}));
function funnel() {
  return capture.mock.calls
    .filter(([name]) => name === 'film_questionnaire')
    .map(([, properties]) => properties);
}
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

const draftKey = filmDraftKey('christmas', 'partner');
const page = <FilmQuestionnaire slug="christmas" isStandalone locale="en" />;

describe('Christmas film', () => {
  beforeEach(() => {
    capture.mockClear();
    // biome-ignore lint/suspicious/noDocumentCookie: synthetic consent
    document.cookie = 'genfeed_consent=granted; Path=/';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    window.localStorage.clear();
    window.history.replaceState(null, '', '/christmas/start?recipient=partner');
  });
  afterEach(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: reset synthetic consent
    document.cookie = 'genfeed_consent=; Max-Age=0; Path=/';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });
  it.each(['en', 'fr', 'de', 'es'] as const)(
    'has localized recipient examples, questions and samples in %s',
    (locale) => {
      const { example, gift } = filmCopy(locale);
      expect(new Set(CHRISTMAS_RECIPIENTS.map(gift)).size).toBe(6);
      expect(new Set(CHRISTMAS_RECIPIENTS.map(example)).size).toBe(6);
      for (const type of FILM_TYPES) {
        const steps = questions(type);
        expect(steps.every((q) => q.label[locale])).toBe(true);
        expect(steps.filter((q) => !q.when).length).toBeGreaterThanOrEqual(15);
        expect(sample('christmas', type, locale, ['Mia'])).toContain('Mia');
      }
    },
  );
  it('does not track denied consent, private orders or signed previews', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: synthetic denial
    document.cookie = 'genfeed_consent=denied; Path=/';
    const first = render(page);
    fireEvent.click(screen.getByText(filmCopy('en').t('next')));
    first.unmount();
    // biome-ignore lint/suspicious/noDocumentCookie: synthetic consent
    document.cookie = 'genfeed_consent=granted; Path=/';
    render(
      <FilmQuestionnaire
        slug="christmas"
        isStandalone
        locale="en"
        photoOrderToken="secret"
      />,
    ).unmount();
    window.history.replaceState(
      null,
      '',
      '/christmas/start?previewToken=secret',
    );
    render(page);
    expect(funnel()).toEqual([]);
  });
  it.each(['describe', 'together'])(
    'walks the questionnaire and requests a private poster with %s',
    async (mode) => {
      const { t } = filmCopy('en');
      preview.mockReset().mockResolvedValue({ token: 'poster' });
      upload.mockClear();
      render(page);
      const scope = within(document.body);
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
              files: [
                new File(['test'], 'private.txt', { type: 'text/plain' }),
              ],
            },
          });
          expect(funnel().at(-1)).toMatchObject({
            action: 'validation_blocked',
            reason: 'file_type',
          });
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
      // The answers so far are on the device; the photo never is.
      const saved = window.localStorage.getItem(draftKey) ?? '';
      expect(saved).toContain('mia@example.com');
      expect(saved).not.toContain('test.jpg');
      expect(
        funnel().filter((x) => x.action === 'step_completed'),
      ).toHaveLength(
        questions('couple').filter((q) => !q.when || q.when.equals === mode)
          .length,
      );
      expect(funnel().filter((x) => x.reason === 'email')).toHaveLength(1);
      if (mode === 'describe')
        preview.mockRejectedValueOnce(new EventApiError(429, 'secret'));
      else upload.mockRejectedValueOnce(new TypeError('secret'));
      fireEvent.click(scope.getByText(t('start')));
      await waitFor(() =>
        expect(funnel().at(-1)).toMatchObject({
          action: 'submit_failed',
          stage: mode === 'describe' ? 'preview' : 'upload',
          reason: mode === 'describe' ? 'rate_limit' : 'network',
        }),
      );
      expect(preview).toHaveBeenCalledTimes(mode === 'describe' ? 1 : 0);
      preview.mockClear();
      upload.mockClear();
      const assign = vi.fn();
      vi.stubGlobal('location', { ...window.location, assign });
      let finish = (_: { token: string }) => {};
      preview.mockReturnValue(new Promise((done) => (finish = done)));
      fireEvent.click(scope.getByText(t('start')));
      await waitFor(() => expect(preview).toHaveBeenCalled());
      // While the preview is on its way the answers cannot change.
      fireEvent.change(scope.getByLabelText(t('email')), {
        target: { value: 'late@example.com' },
      });
      expect(scope.getByDisplayValue('mia@example.com')).toBeTruthy();
      expect(window.localStorage.getItem(draftKey)).not.toContain('late@');
      // Nor can the phone's Back reopen an earlier question.
      vi.stubGlobal('location', {
        ...window.location,
        search: '?recipient=partner&step=1',
        assign,
      });
      fireEvent(window, new PopStateEvent('popstate'));
      expect(scope.getByLabelText(t('email'))).toBeTruthy();
      expect(
        scope.queryByRole('radio', { name: filmCopy('en').gift('mum') }),
      ).toBeNull();
      finish({ token: 'poster' });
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
      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith('/christmas/film/poster'),
      );
      expect(
        funnel()
          .slice(mode === 'describe' ? -3 : -4)
          .map((x) => x.action),
      ).toEqual([
        'submit_started',
        ...(mode === 'describe' ? [] : ['upload_requested']),
        'preview_requested',
        'submit_succeeded',
      ]);
      if (mode === 'describe')
        expect(funnel().some((x) => x.action === 'upload_requested')).toBe(
          false,
        );
      expect(JSON.stringify(funnel())).not.toMatch(
        /Mia|mia@|secret|private|poster|Glasses|test.jpg|partner|https:|Bruno/,
      );
      expect(window.localStorage.getItem(draftKey)).toBeNull();
    },
  );
  it('keeps the step in the address, so Back returns to the previous question', async () => {
    const { t } = filmCopy('en');
    const [first, second] = questions('couple');
    render(page);
    expect(screen.getByText(first.label.en)).toBeTruthy();
    expect(window.location.search).toBe('?recipient=partner');
    fireEvent.click(screen.getByText(t('next')));
    expect(screen.getByText(second.label.en)).toBeTruthy();
    expect(window.location.search).toBe('?recipient=partner&step=2');
    // The phone's Back button.
    window.history.back();
    await screen.findByText(first.label.en);
    expect(window.location.search).toBe('?recipient=partner&step=1');
    window.history.forward();
    await screen.findByText(second.label.en);
    // The page's own Back button goes through the same history.
    fireEvent.click(screen.getByText(t('back')));
    await screen.findByText(first.label.en);
    expect(funnel().map((x) => [x.action, x.step])).toEqual([
      ['started', 1],
      ['step_viewed', 1],
      ['step_completed', 1],
      ['step_viewed', 2],
      ['step_viewed', 1],
      ['step_viewed', 2],
      ['step_viewed', 1],
    ]);
    // A step past the first unanswered question is not reachable, and Back
    // from there goes to the question before the one shown.
    window.history.replaceState(null, '', '/christmas/start?step=9');
    window.dispatchEvent(new PopStateEvent('popstate'));
    const all = questions('couple');
    const people = all.findIndex((q) => q.key === 'people');
    await screen.findByText(all[people].label.en);
    expect(funnel().at(-1)).toEqual({
      action: 'validation_blocked',
      reason: 'people',
      locale: 'en',
      step: people + 1,
    });
    expect(screen.getByText(t('next')).closest('button')).toBeDisabled();
    fireEvent.click(screen.getByText(t('back')));
    await screen.findByText(all[people - 1].label.en);
    expect(window.location.search).toBe(`?step=${people}`);
  });
  it('restores the saved answers after a reload, but not the photos', async () => {
    const { t } = filmCopy('en');
    const all = questions('couple');
    const people = all.findIndex((q) => q.key === 'people');
    const first = render(page);
    for (let i = 0; i < people; i++)
      fireEvent.click(screen.getByText(t('next')));
    for (const [field, value] of [
      ['name', 'Mia'],
      ['age', '33'],
      ['role', 'lead'],
    ] as const)
      fireEvent.change(screen.getByLabelText(t(field)), { target: { value } });
    fireEvent.click(screen.getByText(t('next')));
    const after = all[people + 1].label.en;
    expect(screen.getByText(after)).toBeTruthy();
    first.unmount();
    // A reload, on the same step.
    render(page);
    expect(screen.getByText(after)).toBeTruthy();
    fireEvent.click(screen.getByText(t('back')));
    await screen.findByText(all[people].label.en);
    expect(screen.getByDisplayValue('Mia')).toBeTruthy();
    expect(screen.getByDisplayValue('33')).toBeTruthy();
    expect(screen.getByText(t('next')).closest('button')).toBeEnabled();
  });
  it('keeps each gift link’s answers apart', () => {
    const { gift } = filmCopy('en');
    const first = render(page);
    fireEvent.click(screen.getByRole('radio', { name: gift('mum') }));
    first.unmount();
    window.history.replaceState(null, '', '/christmas/start?recipient=kids');
    const second = render(page);
    expect(screen.getByRole('radio', { name: gift('kids') })).toBeChecked();
    second.unmount();
    window.history.replaceState(null, '', '/christmas/start?recipient=partner');
    render(page);
    expect(screen.getByRole('radio', { name: gift('mum') })).toBeChecked();
  });
  it('starts over from the gift in the link when the saved answers are unreadable', () => {
    const kidsKey = filmDraftKey('christmas', 'kids');
    window.localStorage.setItem(kidsKey, '{"version":1,"draft":{"cast":[]}}');
    window.history.replaceState(null, '', '/christmas/start?recipient=kids');
    render(page);
    expect(window.localStorage.getItem(kidsKey)).toBeNull();
    expect(
      screen.getByRole('radio', { name: filmCopy('en').gift('kids') }),
    ).toBeChecked();
  });
  it('lets visitors play the sample film', () => {
    render(<FilmHero locale="en" />);
    expect(
      screen.getByRole('button', { name: 'Play video' }),
    ).toBeInTheDocument();
  });

  it('offers playback when the finished film arrives', async () => {
    get.mockResolvedValue({
      slug: 'christmas',
      names: ['Mia'],
      paid: true,
      tier: 'classic',
      phase: 'ready',
      filmType: 'kids',
      addons: [],
      files: {},
      scenes: [],
      videoUrl: 'https://test.invalid/movie.mp4',
      regenerations: 0,
    });
    render(<FilmOrderPage slug="christmas" token="private" locale="en" />);
    expect(
      await screen.findByRole('button', { name: 'Play video' }),
    ).toBeInTheDocument();
  });

  it('approves the edited narration and disables further changes at the limit', async () => {
    get.mockResolvedValue({
      slug: 'christmas',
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
    render(<FilmOrderPage slug="christmas" token="private" locale="en" />);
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

  it('asks a Valentine’s buyer about Valentine’s recipients only', () => {
    window.history.replaceState(null, '', '/valentines-day/start');
    render(
      <FilmQuestionnaire
        slug="valentines-day"
        isStandalone={false}
        locale="en"
      />,
    );
    const { recipient: label } = filmCopy('en', 'valentines-day');
    for (const recipient of VALENTINES_RECIPIENTS)
      expect(screen.getByText(label(recipient))).toBeInTheDocument();
    for (const recipient of ['kids', 'mum', 'grandparents'] as const)
      expect(screen.queryByText(filmCopy('en').gift(recipient))).toBeNull();
  });

  it.each(GIFT_ROUTES)('asks a %s buyer about its own recipients', (slug) => {
    window.history.replaceState(null, '', `/${slug}/start`);
    render(<FilmQuestionnaire slug={slug} isStandalone={false} locale="en" />);
    const { recipient: label, t } = filmCopy('en', slug);
    const { recipients } = EVENT_PAGES[slug].film;
    const labels = recipients.map(label);
    expect(new Set(labels).size).toBe(recipients.length);
    for (const text of labels) {
      expect(text).toMatch(/^For /);
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(`${t('title')} ${labels.join(' ')}`).not.toMatch(/christmas/i);
  });

  it('never warns a birthday buyer about a late arrival or a deadline', async () => {
    get.mockResolvedValue({
      slug: 'birthday',
      names: ['Mia'],
      paid: false,
      tier: 'classic',
      phase: 'preview',
      filmType: 'two-adults',
      addons: [],
      extraPeople: 0,
      hasLetter: false,
      files: {},
      regenerations: 0,
      currency: 'eur',
    });
    render(<FilmOrderPage slug="birthday" token="private" locale="en" />);
    const { t } = filmCopy('en', 'birthday');
    expect(
      await screen.findByRole('button', { name: new RegExp(t('buy')) }),
    ).toBeEnabled();
    expect(screen.queryByText(t('notGuaranteed'))).toBeNull();
    expect(t('notice')).not.toContain('deadline');
  });

  it.each([
    ['2027-02-13T10:59:00Z', false],
    ['2027-02-13T11:01:00Z', true],
    ['2027-12-20T12:00:00Z', true],
  ])('sells at %s, warning about a late arrival: %s', async (at, isLate) => {
    get.mockResolvedValue({
      slug: 'valentines-day',
      names: ['Mia'],
      paid: false,
      tier: 'classic',
      phase: 'preview',
      filmType: 'couple',
      addons: [],
      extraPeople: 0,
      hasLetter: false,
      files: {},
      regenerations: 0,
      currency: 'eur',
    });
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(at));
    render(<FilmOrderPage slug="valentines-day" token="private" locale="en" />);
    const { t } = filmCopy('en', 'valentines-day');
    const buy = await screen.findByRole('button', {
      name: new RegExp(t('buy')),
    });
    expect(buy).toBeEnabled();
    expect(!!screen.queryByText(t('notGuaranteed'))).toBe(isLate);
    expect(screen.queryByText(t('radio'))).toBeNull();
  });
});
