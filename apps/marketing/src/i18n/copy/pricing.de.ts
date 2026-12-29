import type { PricingCopyBuilder, ScanLimitToken } from './pricing-types';

function scanLimit(limit: ScanLimitToken): string {
  if (limit === null) return 'Unbegrenzt';
  if (limit.per === 'week') return `${limit.max} pro Woche`;
  if (limit.per === 'day') return `${limit.max} pro Tag`;
  return `${limit.max} alle ${limit.hours} Stunden`;
}

function freeScans(limit: ScanLimitToken): string {
  if (limit === null) {
    return 'Unbegrenzte Trend- und Wettbewerber-Anzeigen-Scans';
  }
  const plural = limit.max === 1 ? '' : 's';
  const window =
    limit.per === 'week'
      ? 'pro Woche'
      : limit.per === 'day'
        ? 'pro Tag'
        : `alle ${limit.hours} Stunden`;
  return `${limit.max} Trend-Scan${plural} und ${limit.max} Wettbewerber-Anzeigen-Scan${plural} ${window}`;
}

export const buildPricingCopyDe: PricingCopyBuilder = (t) => {
  const payg = 'Nutzungsbasiert';
  const trialOffer = `Es gibt keine kostenlosen Credits. Starten Sie mit ${t.usd(t.starterPayUsd)}: Das ergibt ${t.usd(t.starterValueUsd)} an Credits, und Genfeed schreibt damit Ihre ersten Posts für X, Instagram und LinkedIn, während es Ihre Marke liest.`;
  const term =
    t.launch === null
      ? null
      : `${t.launch.months} Monate zu ${t.usd(t.launch.launchPrice)}, danach ${t.usd(t.launch.price)}`;
  const proWithPrice = `${t.proName} (${t.usd(t.proPrice)}/Monat)`;
  const teamWithPrice = `${t.teamName} (${t.usd(t.teamPrice)}/Monat)`;
  const scaleWithPrice = `${t.scaleName} (${t.usd(t.scalePrice)}/Monat)`;

  return {
    compare: {
      featureHeader: 'Funktion',
      included: 'Enthalten',
      labels: {
        adScans: 'Scans von Wettbewerber-Anzeigen',
        agentModel: 'Agent-Modell',
        api: 'API-Anfragen',
        brands: 'Marken und Kanäle',
        byok: 'Eigener Schlüssel',
        credits: 'Enthaltene Credits / Monat',
        inbox: 'Posteingang und Workflows',
        playTrends: 'Trendvideos in Genfeed abspielen',
        postsPerDay: 'Beiträge pro Tag und Konto',
        quality: 'Alle Qualitätsstufen, Ultra inklusive',
        rescan: 'Beobachtete Wettbewerber für Sie neu gescannt',
        saveRemix: 'Scan-Ergebnisse speichern und remixen',
        seats: 'Plätze',
        storage: 'Speicherung nicht veröffentlichter Videos',
        training: 'Training des Markenmodells',
        trendScans: 'Trend-Scans in Ihrer Nische',
        trendsFeed: 'Markttrend-Feed',
        workspaces: 'Kunden-Workspaces',
      },
      title: 'Tarife vergleichen',
      words: {
        afterTopUp: 'Nach einer Aufladung',
        apiPerMinute: (rate) => `${rate}/Min.`,
        custom: 'Individuell',
        days: (count) => `${count} Tage`,
        default: 'Standard',
        number: t.fmt,
        postsAfterTopUp: (count) => `${count} nach einer Aufladung`,
        postsRange: (min, max) => `${min} bis ${max}`,
        scans: scanLimit,
        unlimited: 'Unbegrenzt',
        yourChoice: 'Ihre Wahl',
      },
    },
    cta: {
      connectAgent: 'Agent verbinden',
      related: [
        {
          description: 'Alles, was Genfeed erstellt, plant und veröffentlicht.',
          href: '/features',
          label: 'Funktionen',
        },
        {
          description: 'Antworten auf die häufigsten Fragen.',
          href: '/faq',
          label: 'FAQ',
        },
        {
          description: 'Die API, die CLI und der MCP-Server, mit Beispielen.',
          href: '/developers',
          label: 'Für Entwickler',
        },
      ],
      relatedTitle: 'Weiterlesen',
      signUp: 'Starten',
      title: `Richten Sie Ihre Marke kostenlos ein und starten Sie mit ${t.usd(t.starterPayUsd)}.`,
    },
    doneWithYou: {
      cta: 'Gespräch buchen',
      includes: [
        'Täglich neue Inhalte',
        'Wöchentlicher Recap-Call',
        'Monatliche KPI-Auswertung',
        '3 Monate Mindestlaufzeit',
        'Nutzung und Werbung extra',
      ],
      name: 'Gemeinsam mit Ihnen',
    },
    faq: {
      items: [
        {
          answer: trialOffer,
          question: 'Wie fange ich an?',
        },
        {
          answer: `Mehr Scans Ihrer Nische und der Anzeigen von Wettbewerbern: ${scanLimit(t.scans.creator)} mit Creator, ${scanLimit(t.scans.pro)} mit Pro, ${scanLimit(t.scans.team)} mit Team und ${scanLimit(t.scans.scale)} mit Scale, gegenüber ${scanLimit(t.scans.free)} bei ${payg}. Ein Tarif scannt außerdem die Wettbewerber neu, die Sie beobachten, spielt Trendvideos in Genfeed ab und bringt den Posteingang, Workflows, mehr Beiträge pro Tag und die Wahl des Agent-Modells mit. Scan-Ergebnisse zu speichern und zu remixen steht jedem Konto offen.`,
          question: 'Was schaltet ein Tarif frei?',
        },
        {
          answer:
            'Sie sehen den Preis jedes Auftrags in Credits, bevor er startet. Credits kommen mit Ihrem Tarif oder aus einer Aufladung im Nutzungsmodell.',
          question: 'Wie funktionieren Credits?',
        },
        ...(term === null
          ? []
          : [
              {
                answer: `${term}.`,
                question: `Wie lange gilt der Einführungspreis für ${t.proName}?`,
              },
            ]),
        {
          answer: `Nicht veröffentlichte Videos werden im Nutzungsmodell ${t.retentionPaygDays} Tage und mit einem Abonnement ${t.retentionSubscriptionDays} Tage aufbewahrt. Ein Video, das an einen geplanten, pausierten, gerade veröffentlichten, veröffentlichten oder fehlgeschlagenen Beitrag angehängt ist, bleibt erhalten. Ein Video, das nur an einen Entwurf oder einen abgebrochenen oder übersprungenen Beitrag angehängt ist, bleibt nicht erhalten. Bilder sind nicht betroffen. Laden Sie ein Video vor Ablauf herunter, um es zu behalten.`,
          question: 'Wie lange werden meine Videos gespeichert?',
        },
        {
          answer:
            'Ja für Bilder, Video und Stimme, oder überlassen Sie es der automatischen Zuweisung. Mit einem Tarif wählen Sie außerdem das Modell, mit dem Ihr Agent denkt.',
          question: 'Wähle ich das KI-Modell selbst?',
        },
        {
          answer:
            'Ja. Verbinden Sie Claude, ChatGPT, Codex, Cursor oder einen beliebigen MCP-Client. Ihr Agent entwirft und plant mit dem Kontext Ihrer Marke, und Sie prüfen und veröffentlichen im Dashboard. Ihr Agent kann auch Bilder, Video und Audio erzeugen.',
          question: 'Kann ich meinen eigenen Agenten verwenden?',
        },
        {
          answer: `Ja, in jedem Tarif. ${t.creatorName}, ${t.proName}, ${t.teamName} und ${t.scaleName} haben höhere Limits.`,
          question: 'Gibt es eine API?',
        },
      ],
      title: 'Fragen',
    },
    trialOffer,
    jsonLd: {
      description: `Richten Sie Ihre Marke kostenlos ein und starten Sie mit ${t.usd(t.starterPayUsd)}. ${proWithPrice} bringt alle Apps und monatliche Credits mit. ${scaleWithPrice} bringt unbegrenzte Plätze und Kunden-Workspaces für Agenturen mit. Gemeinsam mit Ihnen kostet ab ${t.usd(t.doneWithYouMonthlyPrice)}/Monat bei 3 Monaten Mindestlaufzeit, wir betreuen Ihre Inhalte gemeinsam mit Ihnen.`,
      name: 'Genfeed Preise',
      offers: {
        enterprise:
          'Enterprise-Tarif mit individuellen Produktionskonditionen, individuellen API-Limits und persönlichem Support.',
        payg: 'Credits, die pro Ergebnis bezahlt werden, ohne monatliche Gebühr. Kaufen Sie Credit-Pakete für Bilder, Video, Stimme und Artikel.',
        creator: `Für Solo-Creator: die kostenpflichtigen Apps, ${t.fmt(t.creatorCredits)} Credits pro Monat, saubere Exporte und ein Agent-Modell Ihrer Wahl.`,
        pro: `Für Creator und einzelne Marken: alle Apps, ein Kontingent von ${t.fmt(t.proCredits)} Credits, saubere Exporte und ein Agent-Modell Ihrer Wahl.`,
        team: `Für kleine Teams und Agenturen: ${t.fmt(t.teamSeats)} Plätze, ${t.fmt(t.teamWorkspaces)} Kunden-Workspaces, ein gemeinsames Kontingent von ${t.fmt(t.teamCredits)} Credits und höhere API-Limits.`,
        scale: `Für Agenturen: unbegrenzte Plätze und Kunden-Workspaces, ein gemeinsames Kontingent von ${t.fmt(t.scaleCredits)} Credits, saubere Exporte, Training des Markenmodells und höhere API-Limits.`,
      },
      productDescription:
        'Das Content-Studio, das Sie aus Ihrem eigenen Agenten steuern: Videos, Bilder, Stimme und Marketing-Inhalte erstellen, prüfen, veröffentlichen und auswerten.',
    },
    meta: {
      description: `${proWithPrice} für Creator, ${teamWithPrice} für kleine Teams, ${scaleWithPrice} für Agenturen, Gemeinsam mit Ihnen ab ${t.usd(t.doneWithYouMonthlyPrice)}/Monat, nach einem Gespräch.`,
      title: 'Preise: Creator, Pro, Team, Scale und Nutzungsbasiert',
    },
    outputs: {
      creditsRange: (credits, maxCredits) =>
        maxCredits === undefined
          ? `${t.fmt(credits)} Credits`
          : `${t.fmt(credits)}–${t.fmt(maxCredits)} Credits`,
      labels: [
        'Bild (1K–2K)',
        'Bild (4K)',
        'Kurzvideo (8 Sek.)',
        'Avatar-Clip (4 Sek.)',
        'Sprachaufnahme (1.000 Zeichen)',
        'Artikel / SEO-Beitrag',
      ],
      note: (markupPercent) =>
        `Die Bildpreise gelten für FLUX.3, die Videopreise für MiniMax H3 in 768P und 2K ohne Referenzvideo. Andere Modelle werden je Modell zum Preis des Anbieters plus ${markupPercent === null ? 'eine feste Marge' : `${markupPercent} %`} berechnet, und Studio zeigt vor dem Start die genauen Credits an.`,
      priceInStudio: 'In Studio',
      pricedByLength: 'Nach Länge berechnet',
      title: 'Was Ergebnisse kosten',
    },
    planCtas: {
      creator: `${t.creatorName} starten`,
      payg: 'Credits kaufen',
      pro: `${t.proName} starten`,
      scale: `${t.scaleName} starten`,
      team: `${t.teamName} starten`,
    },
    planFeatures: {
      creator: [
        `Trend-Scans und Scans von Wettbewerber-Anzeigen: jeweils ${scanLimit(t.scans.creator)}`,
        'Posteingang und Workflows',
        `${t.postsMin} bis ${t.postsMax} Beiträge pro Tag und Konto`,
        'Wahl des Agent-Modells',
        `${t.fmt(t.apiRateCreator)} API-Anfragen/Min.`,
      ],
      payg: [
        freeScans(t.scans.free),
        '1 Platz, 1 Workspace',
        'Unbegrenzte Marken und Kanäle',
        `${t.fmt(t.apiRateFree)} API-Anfragen/Min.`,
      ],
      pro: [
        `Trend-Scans in Ihrer Nische: ${scanLimit(t.scans.pro)}`,
        `Scans von Wettbewerber-Anzeigen: ${scanLimit(t.scans.pro)}`,
        'Beobachtete Wettbewerber für Sie neu gescannt',
        'Trendvideos in Genfeed abspielen',
        'Posteingang und Workflows',
        `${t.postsMin} bis ${t.postsMax} Beiträge pro Tag und Konto`,
        'Agent-Modell frei wählbar',
        'Eigener Schlüssel',
      ],
      scale: [
        `Trend-Scans und Scans von Wettbewerber-Anzeigen: jeweils ${scanLimit(t.scans.scale)}`,
        `Alles aus ${t.teamName}`,
        'Unbegrenzte Plätze und Kunden-Workspaces',
        'Training des Markenmodells',
        `${t.fmt(t.apiRateScale)} API-Anfragen/Min.`,
      ],
      team: [
        `Trend-Scans und Scans von Wettbewerber-Anzeigen: jeweils ${scanLimit(t.scans.team)}`,
        `Alles aus ${t.proName}`,
        `${t.fmt(t.teamSeats)} Plätze`,
        `${t.fmt(t.teamWorkspaces)} Kunden-Workspaces`,
        `${t.fmt(t.apiRateTeam)} API-Anfragen/Min.`,
      ],
    },
    plans: {
      creditsIncluded: (credits) => `${t.fmt(credits)} Credits inklusive`,
      customCreditTerms: 'Individuelle Credit-Konditionen',
      enterpriseLink:
        'Individuelle Konditionen? Sprechen Sie mit uns über Enterprise',
      from: 'Ab',
      getStarted: 'Starten',
      launchBadge: 'Einführungspreis',
      launchTerm: term,
      monthlySubscription: 'Monatliches Abonnement',
      noMonthlyFee: 'Keine monatliche Gebühr',
      paygName: payg,
      perMonth: '/Monat',
      topUpFrom: `Aufladen ab ${t.usd(t.paygMinPurchase)}`,
      retainer: 'Retainer',
    },
    title: 'Preise',
  };
};
