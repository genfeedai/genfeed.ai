import type { GiftPage } from '@data/gift-pages';
import type { GiftLocale } from '@data/gift-paths';
import Card from '@ui/card/Card';
import Image from 'next/image';
import { GiftNote } from './gift-note';

const languageNames = {
  en: 'English',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
  he: 'עברית',
  hi: 'हिन्दी',
  ar: 'العربية',
  ta: 'தமிழ்',
};
const exampleLabels = {
  en: 'Example',
  fr: 'Exemple',
  de: 'Beispiel',
  es: 'Ejemplo',
  he: 'דוגמה',
  hi: 'उदाहरण',
  ar: 'مثال',
  ta: 'உதாரணம்',
};

export function GiftDisplay({ page }: { page: GiftPage }) {
  const { locale, title, subtitle, dates, links, example, parent, languages } =
    page;
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
    calendar: 'gregory',
  });
  return (
    <main
      lang={locale}
      dir={locale === 'he' || locale === 'ar' ? 'rtl' : 'ltr'}
      className="mx-auto min-h-screen max-w-5xl space-y-12 px-5 py-8 [overflow-wrap:anywhere] md:px-12 md:py-12"
    >
      <nav className="flex flex-wrap items-center justify-between gap-5 print:hidden">
        <a href={parent?.path ?? '/'} className="max-w-lg font-semibold">
          {parent?.title ?? 'Genfeed'}
        </a>
        <div className="flex flex-wrap gap-4">
          {Object.entries(languages)
            .filter(([lang]) => lang !== 'x-default')
            .map(([lang, url]) => (
              <a
                key={lang}
                href={new URL(url).pathname}
                hrefLang={lang}
                lang={lang}
                aria-current={lang === locale ? 'page' : undefined}
                className="py-2 underline-offset-4 aria-current:underline"
              >
                {languageNames[lang as GiftLocale]}
              </a>
            ))}
        </div>
      </nav>
      <header className="max-w-3xl space-y-5">
        {dates.length > 0 && (
          <div className="flex flex-wrap gap-3 text-sm text-muted-foreground">
            {dates.map((date) => (
              <time key={date} dateTime={date}>
                {format.format(new Date(date))}
              </time>
            ))}
          </div>
        )}
        <h1 className="font-serif text-4xl leading-tight tracking-tight md:text-6xl">
          {title}
        </h1>
        {example && <p className="text-xl leading-relaxed">{subtitle}</p>}
      </header>
      {example && (
        <Image
          src={page.ogImage ?? `/og/gifts${page.path}`}
          unoptimized
          width={1200}
          height={630}
          alt=""
          className="w-full rounded-2xl print:hidden"
        />
      )}
      {example && (
        <figure className="space-y-4 rounded-3xl border border-border bg-muted/40 p-7 md:p-12 print:hidden">
          <figcaption className="text-sm text-muted-foreground">
            {exampleLabels[locale]}
          </figcaption>
          <blockquote className="max-w-2xl font-serif text-3xl leading-snug">
            {example}
          </blockquote>
        </figure>
      )}
      {links.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {links.map((link) => (
            <a key={link.path} href={link.path}>
              <Card isInteractive className="h-full">
                <h2 className="text-xl font-semibold">{link.title}</h2>
                <p>{link.description}</p>
              </Card>
            </a>
          ))}
        </div>
      ) : (
        page.kind === 'recipient' && <GiftNote locale={locale} />
      )}
    </main>
  );
}
