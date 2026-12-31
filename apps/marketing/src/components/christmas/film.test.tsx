import { GIFT_ROUTES } from '@data/gift-paths';
import {
  CHRISTMAS_FILM,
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
import { filmFromPrice } from './christmas-format';
import { filmCopy } from './film-copy';
import { filmDraftKey } from './film-draft';
import { flowCopy } from './film-flow-copy';
import { FilmHero, FilmOffer } from './film-landing';
import { FilmOrderPage } from './film-order';
import FilmQuestionnaire from './film-questionnaire';
import { questions, sample } from './film-questions';

// The router's address; by default the same as the address bar's.
const routerSearch = vi.fn(() => window.location.search);
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(routerSearch()),
}));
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
    scope.getByRole('button', { name: t('start') }).hasAttribute('disabled');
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

const f = flowCopy('en');
/** A format tile, whose name also carries its note. */
const format = (key: 'portrait' | 'landscape') => new RegExp(`^${f(key)}`);
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const pick = (name: string) =>
  fireEvent.click(screen.getByRole('radio', { name }));
const next = () => press(filmCopy('en').t('next'));
const label = (key: string) =>
  questions('couple').find((q) => q.key === key)?.label.en ?? '';
/** The couple's story questions with the answers these tests give. */
const COUPLE = [
  ['duration', '6 to 15 years'],
  ['meeting', 'Through friends'],
  ['memory', f('surprise')],
  ['gesture', 'A long hug'],
  ['tone', null],
] as const;
/** The quiet mood, by whatever name the questionnaire gives it. */
const QUIET =
  questions('couple')
    .find((q) => q.key === 'tone')
    ?.options?.find((o) => o.value === 'quiet')?.label.en ?? '';
function answerStory() {
  for (const [key, answer] of COUPLE) {
    expect(screen.getByRole('heading', { name: label(key) })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: filmCopy('en').t('next') }),
    ).toBeDisabled();
    pick(answer ?? QUIET);
    next();
  }
}
const typeName = (value: string, row = 0) =>
  fireEvent.change(screen.getAllByLabelText(filmCopy('en').t('name'))[row], {
    target: { value },
  });
const photo = (name: string, type: string) =>
  new File(['test'], name, { type });

const draftKey = filmDraftKey('christmas', 'partner');
const page = <FilmQuestionnaire slug="christmas" isStandalone locale="en" />;

describe('Christmas film', () => {
  beforeEach(() => {
    capture.mockClear();
    // biome-ignore lint/suspicious/noDocumentCookie: synthetic consent
    document.cookie = 'genfeed_consent=granted; Path=/';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: () => 'blob:photo',
        revokeObjectURL: () => undefined,
      }),
    );
    routerSearch.mockImplementation(() => window.location.search);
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
  it('starts on the visible step when consent arrives after navigation', async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: simulate consent choices
    document.cookie = 'genfeed_consent=denied; Path=/';
    render(page);
    pick('6 to 15 years');
    next();
    await screen.findByRole('heading', { name: label('meeting') });
    window.dispatchEvent(new Event('genfeed:consent:change'));
    expect(funnel()).toEqual([]);
    // biome-ignore lint/suspicious/noDocumentCookie: simulate consent choices
    document.cookie = 'genfeed_consent=granted; Path=/';
    window.dispatchEvent(new Event('genfeed:consent:change'));
    window.dispatchEvent(new Event('genfeed:consent:change'));
    expect(funnel()).toEqual([
      { action: 'started', locale: 'en', step: 2 },
      { action: 'step_viewed', locale: 'en', step: 2 },
    ]);
  });
  it('does not start tracking after the form has unmounted', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: synthetic denial
    document.cookie = 'genfeed_consent=denied; Path=/';
    const form = render(page);
    form.unmount();
    // biome-ignore lint/suspicious/noDocumentCookie: synthetic consent
    document.cookie = 'genfeed_consent=granted; Path=/';
    window.dispatchEvent(new Event('genfeed:consent:change'));
    expect(funnel()).toEqual([]);
  });
  it('does not track denied consent, private orders or signed previews', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: synthetic denial
    document.cookie = 'genfeed_consent=denied; Path=/';
    const first = render(page);
    pick('6 to 15 years');
    next();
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
  it.each(['en', 'fr', 'de', 'es'] as const)(
    'shows the starting price on every question in %s',
    (locale) => {
      const { t } = filmCopy(locale);
      render(
        <FilmQuestionnaire slug="christmas" isStandalone locale={locale} />,
      );
      // Read from the page as the buyer sees it, spacing aside.
      const shown = () => document.body.textContent?.replace(/\s+/g, ' ');
      const price = `${t('from')} ${filmFromPrice(CHRISTMAS_FILM, locale)}`;
      expect(shown()).toContain(price.replace(/\s+/g, ' '));
      fireEvent.click(screen.getAllByRole('radio')[0]);
      fireEvent.click(screen.getByRole('button', { name: t('next') }));
      expect(shown()).toContain(price.replace(/\s+/g, ' '));
    },
  );
  it('holds Next while a photo picked after "no photo" converts', async () => {
    vi.stubGlobal('createImageBitmap', () => new Promise(() => undefined));
    render(page);
    answerStory();
    typeName('Mia');
    next();
    press(f('noPhoto'));
    press(filmCopy('en').t('back'));
    // The phone's history moves the step back a moment later.
    const file = await screen.findByLabelText('Mia');
    const nextButton = () =>
      screen.getByRole('button', { name: filmCopy('en').t('next') });
    expect(nextButton()).toBeEnabled();
    fireEvent.change(file, {
      target: { files: [photo('phone.tiff', 'image/tiff')] },
    });
    expect(nextButton()).toBeDisabled();
  });
  it.each(['describe', 'together'])(
    'walks the questionnaire and requests a private poster with %s',
    async (mode) => {
      const { t } = filmCopy('en');
      preview.mockReset().mockResolvedValue({ token: 'poster' });
      upload.mockClear();
      render(page);
      const scope = within(document.body);
      answerStory();
      typeName('Mia');
      next();
      // The face comes from a photo, or from taps when there is none.
      const file = scope.getByLabelText('Mia');
      // A phone starts upright; the buyer can still choose the wide film.
      expect(
        scope.getByRole('radio', { name: format('portrait') }),
      ).toBeChecked();
      if (mode === 'describe')
        fireEvent.click(
          scope.getByRole('radio', { name: format('landscape') }),
        );
      if (mode === 'together') {
        fireEvent.change(file, {
          target: { files: [photo('private.txt', 'text/plain')] },
        });
        await waitFor(() =>
          expect(funnel().at(-1)).toMatchObject({
            action: 'validation_blocked',
            reason: 'file_type',
          }),
        );
        expect(scope.getByText(f('photoProblem'))).toBeTruthy();
        fireEvent.change(file, {
          target: { files: [photo('test.jpg', 'image/jpeg')] },
        });
        next();
      } else {
        press(f('noPhoto'));
        for (const look of ['20–39', 'Fair']) pick(look);
        expect(scope.getByRole('button', { name: t('next') })).toBeDisabled();
        fireEvent.click(
          within(
            scope.getByRole('radiogroup', { name: `Mia: ${f('hair')}` }),
          ).getAllByRole('radio')[0],
        );
        fireEvent.change(scope.getByLabelText(`Mia: ${f('note')}`), {
          target: { value: 'Glasses' },
        });
        next();
      }
      // The buyer reads the start of their own story before the email.
      expect(
        scope.getByText(sample('christmas', 'couple', 'en', ['Mia']) ?? ''),
      ).toBeTruthy();
      expect(scope.getByText(t('notice'))).toBeTruthy();
      expect(upload).not.toHaveBeenCalled();
      fireEvent.change(scope.getByLabelText(t('email')), {
        target: { value: 'mia@example.com' },
      });
      press(f('more'));
      if (mode === 'describe') addPets(scope);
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
      // The answers so far are on the device; the photo never is.
      const saved = window.localStorage.getItem(draftKey) ?? '';
      expect(saved).toContain('mia@example.com');
      expect(saved).not.toContain('test.jpg');
      expect(
        funnel().filter((x) => x.action === 'step_completed'),
      ).toHaveLength(mode === 'describe' ? 8 : 7);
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
            format: mode === 'describe' ? 'landscape' : 'portrait',
            // The "from" price of the page, not a longer film.
            tier: 'classic',
            narrator:
              mode === 'describe'
                ? 'pqHfZKP75CvOlQylNhV4'
                : 'JBFqnCBsd6RMkjVDRZzb',
            descriptions:
              mode === 'describe'
                ? [expect.stringMatching(/twenties.*fair skin.*Glasses$/)]
                : undefined,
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
      // The tapped words are the story's answers, under their own questions.
      const { answers } = preview.mock.calls[0][0];
      const answered = (key: string) =>
        answers[questions('couple').findIndex((q) => q.key === key)];
      expect(answers).toHaveLength(questions('couple').length);
      expect(answered('duration')).toBe('6 to 15 years');
      expect(answered('memory')).toBe('');
      expect(answered('tone')).toBe('quiet');
      expect(answered('people')).toBe('Mia');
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
  it('starts with a wide film on a computer and an upright one on a phone', () => {
    for (const [isMouse, chosen] of [
      [true, 'landscape'],
      [false, 'portrait'],
    ] as const) {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: isMouse && query === '(pointer: fine)',
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
      window.localStorage.clear();
      window.history.replaceState(
        null,
        '',
        '/christmas/start?recipient=partner',
      );
      const form = render(page);
      answerStory();
      typeName('Mia');
      next();
      expect(screen.getByRole('radio', { name: format(chosen) })).toBeChecked();
      form.unmount();
    }
  });
  it('keeps the step in the address, so Back returns to the previous question', async () => {
    const { t } = filmCopy('en');
    const heading = (key: string) =>
      screen.findByRole('heading', { name: label(key) });
    render(page);
    await heading('duration');
    expect(window.location.search).toBe('?recipient=partner');
    pick('6 to 15 years');
    next();
    await heading('meeting');
    expect(window.location.search).toBe('?recipient=partner&step=2');
    // The phone's Back button.
    window.history.back();
    await heading('duration');
    expect(window.location.search).toBe('?recipient=partner&step=1');
    window.history.forward();
    await heading('meeting');
    // The page's own Back button goes through the same history.
    press(t('back'));
    await heading('duration');
    expect(
      funnel()
        .filter((x) => x.action !== 'validation_blocked')
        .map((x) => [x.action, x.step]),
    ).toEqual([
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
    await heading('meeting');
    expect(screen.getByRole('button', { name: t('next') })).toBeDisabled();
    press(t('back'));
    await heading('duration');
    expect(window.location.search).toBe('?step=1');
  });
  it('moves on at a tap, but not at a choice made with the keyboard', () => {
    // A press by finger or mouse counts 1; the keyboard's click counts 0.
    const tap = (name: string) =>
      fireEvent.click(screen.getByRole('radio', { name }), { detail: 1 });
    const isAt = (key: string) =>
      expect(screen.getByRole('heading', { name: label(key) })).toBeTruthy();
    render(page);
    tap('1 to 5 years');
    isAt('meeting');
    pick('At work');
    expect(screen.getByRole('radio', { name: 'At work' })).toBeChecked();
    isAt('meeting');
    // Their own words open a field instead of moving on.
    tap(f('own'));
    isAt('meeting');
    const field = screen.getByRole('textbox');
    expect(field).toHaveFocus();
    expect(
      screen.getByRole('button', { name: filmCopy('en').t('next') }),
    ).toBeDisabled();
    fireEvent.change(field, { target: { value: 'On a ferry' } });
    next();
    isAt('memory');
  });
  it('restores the saved answers after a reload, but not the photos', async () => {
    const first = render(page);
    answerStory();
    typeName('Mia');
    next();
    fireEvent.change(screen.getByLabelText('Mia'), {
      target: { files: [photo('test.jpg', 'image/jpeg')] },
    });
    next();
    expect(screen.getByLabelText(filmCopy('en').t('email'))).toBeTruthy();
    first.unmount();
    // A reload goes back to the photo, the one answer the device never keeps.
    render(page);
    expect(screen.getByRole('heading', { name: f('photo') })).toBeTruthy();
    press(filmCopy('en').t('back'));
    await screen.findByRole('heading', { name: f('names') });
    expect(screen.getByDisplayValue('Mia')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: filmCopy('en').t('next') }),
    ).toBeEnabled();
  });
  it('reads the gift from the router while the address bar still shows the landing page', () => {
    window.history.replaceState(null, '', '/christmas/grandparents');
    routerSearch.mockReturnValue('?recipient=grandparents');
    render(page);
    expect(
      screen.getByText(filmCopy('en').recipient('grandparents')),
    ).toBeTruthy();
    expect(screen.queryByText(filmCopy('en').recipient('partner'))).toBeNull();
  });
  it('asks who the film is for when the link does not say', () => {
    window.history.replaceState(null, '', '/christmas/start');
    render(page);
    for (const tile of screen.getAllByRole('radio'))
      expect(tile).not.toBeChecked();
    expect(
      screen.getByRole('button', { name: filmCopy('en').t('next') }),
    ).toBeDisabled();
    pick(filmCopy('en').recipient('partner'));
    next();
    expect(
      screen.getByRole('heading', { name: label('duration') }),
    ).toBeTruthy();
  });
  it('keeps each gift link’s answers apart', () => {
    const first = render(page);
    pick('6 to 15 years');
    first.unmount();
    window.history.replaceState(null, '', '/christmas/start?recipient=kids');
    const second = render(page);
    expect(screen.getByText(filmCopy('en').recipient('kids'))).toBeTruthy();
    for (const tile of screen.getAllByRole('radio'))
      expect(tile).not.toBeChecked();
    second.unmount();
    window.history.replaceState(null, '', '/christmas/start?recipient=partner');
    render(page);
    expect(screen.getByRole('radio', { name: '6 to 15 years' })).toBeChecked();
  });
  it.each([
    '{"version":1,"draft":{"cast":[]}}',
    '{"version":2,"draft":{"cast":[]}}',
    '{"version":3,"draft":{"cast":[]}}',
  ])(
    'starts over from the gift in the link when the saved answers are %s',
    (saved) => {
      const kidsKey = filmDraftKey('christmas', 'kids');
      window.localStorage.setItem(kidsKey, saved);
      window.history.replaceState(null, '', '/christmas/start?recipient=kids');
      render(page);
      expect(window.localStorage.getItem(kidsKey)).toBeNull();
      expect(screen.getByText(filmCopy('en').recipient('kids'))).toBeTruthy();
    },
  );
  it('lets visitors play the sample film', () => {
    render(<FilmHero locale="en" />);
    expect(
      screen.getByRole('button', { name: 'Play video' }),
    ).toBeInTheDocument();
  });

  it.each([
    ['en', 'film starring your grandparents'],
    ['de', 'Weihnachtsfilm mit deinen Großeltern'],
    ['fr', 'film de Noël dont vos grands-parents'],
    ['es', 'película de Navidad protagonizada'],
  ] as const)(
    'says it sells a film, and plays the sample told in %s',
    (locale, headline) => {
      const { container } = render(
        <FilmHero locale={locale} recipient="grandparents" />,
      );
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
        headline,
      );
      expect(container.querySelector('video')?.getAttribute('src')).toBe(
        `https://cdn.genfeed.ai/assets/events/christmas/film/sample/christmas-film-sample-${locale}.mp4`,
      );
      expect(
        screen.getByText(filmCopy(locale).t('fromExample'), { exact: false }),
      ).toBeTruthy();
    },
  );

  it.each([
    ['en', 'One payment, no subscription'],
    ['de', 'Einmal zahlen, kein Abo'],
    ['fr', 'Un seul paiement, sans abonnement'],
    ['es', 'Un solo pago, sin suscripción'],
  ] as const)(
    'says beside the first button that nothing renews (%s)',
    (locale, line) => {
      render(<FilmHero locale={locale} />);
      expect(
        screen.getAllByRole('listitem').map((item) => item.textContent),
      ).toContain(line);
    },
  );

  it.each([
    ['en', /48 hours .*27 December/, /14 days/],
    ['de', /48 Stunden .*27\. Dezember/, /14 Tagen/],
    ['fr', /48 heures .*27 décembre/, /14 jours/],
    ['es', /48 horas .*27 de diciembre/, /14 días/],
  ] as const)(
    'states each event’s own refund window (%s)',
    (locale, christmas, others) => {
      expect(filmCopy(locale).t('guarantee')).toMatch(christmas);
      expect(filmCopy(locale).t('guarantee')).not.toMatch(others);
      for (const slug of ['valentines-day', 'birthday'] as const) {
        expect(filmCopy(locale, slug).t('guarantee')).toMatch(others);
        expect(filmCopy(locale, slug).t('guarantee')).not.toMatch(christmas);
      }
    },
  );

  it('follows one family from their photo to watching the film', () => {
    const { container } = render(<FilmOffer locale="en" />);
    const pictures = Array.from(
      container.querySelectorAll('ol li img'),
      (img) => decodeURIComponent(img.getAttribute('src') ?? ''),
    );
    expect(pictures).toEqual([
      expect.stringContaining('/photos/family.webp'),
      expect.stringContaining('/characters/family.webp'),
      expect.stringContaining('/story-v2.webp'),
      expect.stringContaining('/watch-v2.webp'),
    ]);
  });

  it('opens with the photo proof and keeps the questionnaire one tap away', () => {
    const { container } = render(
      <FilmOffer locale="en" recipient="grandparents" />,
    );
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent(
      filmCopy('en').t('photoTitle'),
    );
    const links = container.querySelectorAll('[data-film-cta] a');
    expect(links).toHaveLength(4);
    for (const link of links)
      expect(link).toHaveAttribute(
        'href',
        '/christmas/start?recipient=grandparents',
      );
  });

  it('does not call one film length the most chosen, which no sales back up', async () => {
    const claim = /most (chosen|popular)/i;
    const landing = render(<FilmOffer locale="en" />);
    expect(landing.container).not.toHaveTextContent(claim);
    landing.unmount();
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
      currency: 'usd',
    });
    const { container } = render(
      <FilmOrderPage slug="valentines-day" token="private" locale="en" />,
    );
    await screen.findByRole('button', {
      name: new RegExp(filmCopy('en', 'valentines-day').t('buy')),
    });
    expect(container).not.toHaveTextContent(claim);
  });

  it('no longer sells the end-credits song, on the page or in an order', async () => {
    const { t } = filmCopy('en');
    const landing = render(<FilmOffer locale="en" />);
    expect(landing.container).toHaveTextContent(t('book'));
    expect(landing.container).not.toHaveTextContent(t('song'));
    landing.unmount();
    for (const order of [
      { paid: false, phase: 'preview' },
      { paid: true, phase: 'script' },
    ]) {
      get.mockResolvedValue({
        slug: 'christmas',
        names: ['Mia'],
        tier: 'classic',
        filmType: 'couple',
        addons: [],
        extraPeople: 0,
        hasLetter: false,
        files: {},
        scenes: [],
        regenerations: 0,
        currency: 'usd',
        ...order,
      });
      const { container, unmount } = render(
        <FilmOrderPage slug="christmas" token="private" locale="en" />,
      );
      expect(
        (await screen.findAllByText(t('book'), { exact: false })).length,
      ).toBeGreaterThan(0);
      expect(container).not.toHaveTextContent(t('song'));
      unmount();
    }
  });

  it('still hands a buyer the song they paid for', async () => {
    get.mockResolvedValue({
      slug: 'christmas',
      names: ['Mia'],
      paid: true,
      tier: 'classic',
      phase: 'ready',
      filmType: 'couple',
      addons: ['song'],
      extraPeople: 0,
      files: { song: 'https://test.invalid/song.mp3' },
      scenes: [],
      videoUrl: 'https://test.invalid/movie.mp4',
      regenerations: 0,
      currency: 'usd',
    });
    const { container } = render(
      <FilmOrderPage slug="christmas" token="private" locale="en" />,
    );
    await screen.findByRole('button', { name: 'Play video' });
    expect(container).toHaveTextContent(filmCopy('en').t('song'));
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
