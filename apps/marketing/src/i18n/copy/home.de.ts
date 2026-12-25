import { PLAN_COPY } from '@genfeedai/pricing';
import type { HomeCopy } from './home-types';

export const HOME_COPY_DE: HomeCopy = {
  agentFamilies: {
    Claude: 'Chat, Cowork oder Code',
    'Gemini CLI': 'CLI-Erweiterung installieren',
    Grok: 'Chat oder Grok Bot',
    Hermes: 'Desktop oder Terminal',
    'Meta Muse': 'Aus einem Chat verbinden',
    OpenAI: 'ChatGPT oder Codex',
    OpenClaw: 'Playbook und MCP-Einrichtung',
    Cursor: 'In Ihrem Editor verbinden',
  },
  agents: {
    body: 'Fügen Sie Genfeed über MCP hinzu und arbeiten Sie dort, wo Sie ohnehin arbeiten. Im Dashboard prüfen Sie Entwürfe, veröffentlichen und sehen, was funktioniert hat.',
    title: 'Starten Sie in Ihrem Agenten',
    appOnlyNote:
      'Verbundene YouTube-Kanäle funktionieren nur in der Genfeed-App. Ihre Daten und Aktionen sind von unserem MCP-Server, der externen API und den Konnektoren für KI-Agenten ausgeschlossen.',
  },
  asks: {
    body: 'Beginnen Sie mit einem Briefing oder einer Vorlage. Genfeed erstellt Entwürfe mit dem Kontext Ihrer Marke. Sie prüfen sie und veröffentlichen dann auf Ihren verbundenen Kanälen.',
    cta: 'Sehen, was der Agent macht',
    prompts: [
      {
        ask: 'Mach mir eine TikTok-Slideshow zu diesem Produkt',
        hrefLabel: 'Für Creator',
        result:
          'Sechs Slide-Entwürfe, ein Hook, eine Bildunterschrift und ein Call-to-Action, bereit zur Prüfung.',
      },
      {
        ask: 'Zwanzig Anzeigenvarianten für diesen Kunden, 9:16 und 1:1',
        hrefLabel: 'Für Agenturen',
        result:
          'Ein Paket in jedem Format, im Look der Marke, wartet auf die Prüfung, bevor etwas live geht.',
      },
      {
        ask: 'Mach aus diesem Video einen Artikel und veröffentliche ihn',
        hrefLabel: 'Für Gründer',
        result:
          'Ein Artikelentwurf in Ihrer Stimme und ein generiertes Titelbild, bereit zur Prüfung.',
      },
      {
        ask: 'Betreibe diese Persona einen Monat lang',
        hrefLabel: 'Für KI-Influencer',
        result:
          'Ein Monat Beiträge mit einem Gesicht und einer Stimme, bereit zur Prüfung und Planung.',
      },
      {
        ask: 'Entwickle fünf Ansätze für diese Kampagne',
        hrefLabel: 'Für Marketer',
        result:
          'Fünf Ansätze zur Prüfung, mit den verfügbaren Performance-Daten nach der Veröffentlichung.',
      },
      {
        ask: 'Shoote dieses Produkt für jeden Kanal',
        hrefLabel: 'Für E-Commerce',
        result:
          'Fotos, Video und Texte für jede Plattform, ausgehend von dem Produkt, das Sie schon verkaufen.',
      },
    ],
    title: 'Fragen Sie nach dem Ergebnis, nicht nach der Datei',
  },
  cta: { title: 'Starten Sie mit einem Briefing' },
  faq: { readAll: 'Alle Antworten lesen', title: 'Fragen' },
  hero: {
    agentsLabel: 'Funktioniert mit Ihrem Agenten',
    body: 'Agenten erkennen Trends, erstellen Video, Bilder, Beiträge und Artikel im Look Ihrer Marke, veröffentlichen auf Ihren Kanälen und werten aus, was funktioniert.',
    connectAgent: 'Agent verbinden',
    copyPrompt: {
      copied: 'Kopiert',
      errorMessage: 'Kopieren fehlgeschlagen. Versuchen Sie es erneut.',
      label: 'Prompt kopieren',
      successMessage: 'Prompt kopiert. Fügen Sie ihn in Ihren Agenten ein.',
    },
    start: (price) => `Für ${price} starten`,
    signUp: 'Loslegen',
    title: 'Ihr Content-Studio, betrieben von Agenten',
    titleLead: 'Ihr Content-Studio, betrieben von',
    videoAlt:
      'Generiertes Creator-Material, das hinter der Überschrift von Genfeed läuft',
  },
  how: {
    askMock: {
      answer:
        'Erledigt. Ein Artikel und fünf Beiträge warten in Ihrem Dashboard.',
      badges: ['1 Artikel', '5 Beiträge', '1 Titelbild'],
      prompt: 'Mach aus diesem Video einen Artikel und eine Woche Beiträge.',
    },
    body: 'Ihr Agent erledigt die Arbeit. Markengedächtnis, Entwürfe und Ergebnisse liegen in einem Dashboard.',
    connectMock: { connect: 'Verbinden', connected: 'Verbunden' },
    eyebrow: 'So funktioniert es',
    reviewRows: [
      { label: 'Artikel', state: 'Zu prüfen' },
      { label: 'Newsletter', state: 'Zu prüfen' },
      { label: 'LinkedIn-Beitrag', state: 'Geplant' },
      { label: 'Reel', state: 'Veröffentlicht' },
    ],
    steps: [
      {
        description:
          'Fügen Sie Genfeed zu Claude, ChatGPT, Codex, Cursor oder einem anderen MCP-Client hinzu. Eine Anmeldung.',
        title: 'Verbinden',
      },
      {
        description:
          'Briefen Sie Ihren Agenten in Ihren eigenen Worten oder geben Sie eine Vorlage mit. Er arbeitet mit dem Kontext Ihrer Marke.',
        title: 'Fragen',
      },
      {
        description:
          'Öffnen Sie das Dashboard, um Entwürfe freizugeben, auf Ihren Kanälen zu veröffentlichen und zu sehen, was funktioniert hat.',
        title: 'Prüfen',
      },
    ],
    title: 'Verbinden, fragen, prüfen',
  },
  loop: {
    body: 'Ein Generator gibt Ihnen eine Datei. Genfeed führt den ganzen Kreislauf für alle Ihre Inhalte, damit das nächste Briefing mit dem beginnt, was funktioniert hat.',
    eyebrow: 'Was es steuert',
    scene: {
      again: 'Noch einen schreiben',
      captions: {
        draft: 'Ein Entwurf, für Ihre Marke geschrieben',
        published: 'Live auf jedem Kanal',
        scheduled: 'Derselbe Post, eingeplant',
      },
      channels: 'Kanäle',
      later: 'Planen',
      now: 'Jetzt',
      schedule: 'Planen',
      scheduledFor: 'Fr., 12. Dez. · 9:00',
      states: {
        draft: 'Entwurf',
        published: 'Veröffentlicht',
        ready: 'Bereit',
        scheduled: 'Geplant',
      },
      when: 'Wann',
    },
    steps: [
      {
        description:
          'Starten Sie mit dem, was in Ihrem Markt funktioniert, nicht mit einer leeren Seite.',
        title: 'Trends',
      },
      {
        description:
          'Remixen Sie es in jedes Format, das Sie veröffentlichen, im Look Ihrer Marke.',
        title: 'Erstellen',
      },
      {
        description:
          'Prüfen, planen und veröffentlichen Sie auf Ihren verbundenen Kanälen.',
        title: 'Veröffentlichen',
      },
      {
        description:
          'Sehen Sie, welche Beiträge funktioniert haben, und übernehmen Sie die besten in Ihr Markengedächtnis.',
        title: 'Analytics',
      },
    ],
    title: 'Es hört nicht bei der Datei auf',
  },
  market: {
    adsCaption: 'Anzeigen: dieselben Trends, im Look Ihrer Marke',
    ads: [
      { cta: 'Jetzt kaufen', headline: 'Glass Skin beginnt mit Wasser' },
      { cta: 'Set ansehen', headline: 'Skin Cycling, einfach gemacht' },
      { cta: 'Mehr erfahren', headline: 'Barrierepflege für heute Abend' },
    ],
    body: 'Sehen Sie, was in Ihrem Markt im Trend liegt und welche Anzeigen Ihre Wettbewerber dauerhaft schalten. Wählen Sie eine aus, und Genfeed remixt sie im Look Ihrer Marke.',
    everyAccountBody: (freeScans) =>
      `Der gemeinsame Markttrend-Feed, eine eigene Trendanalyse und eine eigene Analyse von Wettbewerber-Anzeigen (je ${freeScans}) sowie das Speichern und Remixen dessen, was sie finden.`,
    everyAccountTitle: 'Jedes Konto',
    eyebrow: 'Vor dem Briefing',
    planBody: (proScans, scaleScans) =>
      `Mehr Analysen: ${proScans} mit Pro, ${scaleScans} mit Scale. Beobachtete Wettbewerber werden für Sie neu analysiert, und Trendvideos spielen direkt in Genfeed ab.`,
    planTitle: 'Mit einem Tarif',
    remixedChip: 'Ihre Marke',
    remixedFrom: 'Remix von',
    remixAnother: 'Noch einen remixen',
    seePlans: 'Tarife ansehen',
    sendRemix: 'Remix senden',
    title: 'Starten Sie bei dem, was schon funktioniert',
    trendsCaption: 'Trends: was in Ihrer Nische funktioniert',
    trendsLabel: 'Im Trend bei Hautpflege',
  },
  meta: {
    description:
      'Genfeed ist das Content-Studio, das Sie über Ihren eigenen Agenten steuern. Video, Bilder, Beiträge, Artikel, Newsletter und Stimme, im Look Ihrer Marke produziert, veröffentlicht und ausgewertet.',
    title: 'Genfeed.ai | Ihr Content-Studio, betrieben von Agenten',
  },
  outputs: [
    {
      alt: 'Generierte Produktfotografie für eine Launch-Kampagne',
      label: 'Bilder',
      title: 'Produkt- und Kampagnenbilder',
    },
    {
      alt: 'Generiertes Kurzvideo, inszeniert für eine Reels-Kampagne',
      label: 'Kurzvideo',
      title: 'Reels, TikToks und Shorts',
    },
    {
      alt: 'Generiertes Anzeigenmotiv für eine bezahlte Kampagne',
      label: 'Anzeigen',
      title: 'Motive in jedem Format',
    },
    {
      alt: 'Generiertes redaktionelles Layout für einen langen Artikel',
      label: 'Artikel und Newsletter',
      title: 'Langformat, geschrieben und gestaltet',
    },
    {
      alt: 'Generierter Präsentator-Clip für einen gesprochenen Kampagneninhalt',
      label: 'Präsentatorvideo',
      title: 'Ein Gesicht, eine Stimme',
    },
    {
      alt: 'Generierte Sprachproduktion für eine Podcast-Kampagne',
      label: 'Stimme und Audio',
      title: 'Sprecher und Podcasts',
    },
  ],
  priceLine: {
    link: 'Preise ansehen',
    text: (startPrice, startCredits) =>
      `${startPrice} zahlen, ${startCredits} Guthaben erhalten.`,
  },
  pricing: {
    subtitles: {
      creator: 'Solo-Creator',
      enterprise: 'Retainer',
      payg: 'Nur Credits',
      pro: 'Marken',
      scale: 'Agenturen',
    },
    title: 'Was es kostet',
    viewAll: 'Alle Tarife ansehen',
  },
  product: {
    ads: {
      cta: 'Jetzt kaufen',
      destination: 'Jedes Format, bereit für das Werbekonto',
      headline: 'Acht Stunden Feuchtigkeit. Ein Schritt.',
      label: 'Anzeigen',
    },
    articles: {
      destination: 'Ihr Blog',
      dek: 'Trockene Haut ist selten ein Cremeproblem. Es beginnt einen Schritt früher.',
      headline: 'Warum Feuchtigkeit vor der Creme beginnt',
      label: 'Artikel',
      readTime: '5 Min. Lesezeit',
    },
    badge: '8 Entwürfe zur Prüfung bereit',
    body: 'Fragen Sie einmal, und die ganze Kampagne kommt zurück: Video, Bilder, Anzeigen, Beiträge, Artikel, Newsletter und Stimme. Im Look Ihrer Marke, passend für jeden Kanal, bereit zur Prüfung.',
    eyebrow: 'Nicht nur Video',
    images: {
      destination: 'Instagram, Pinterest, Ihr Shop',
      label: 'Bilder',
    },
    opening: {
      adHeadline: 'Sonnenpflege. Ein Strich.',
      alts: {
        image: 'Ein Sonnenstick auf warmem Sand',
        presenter: 'Eine Präsentatorin trinkt Kaffee in einem hellen Café',
        video: 'Eine Hand hält einen Sonnenstick im Auto bei Sonnenuntergang',
      },
      articles: {
        dek: 'Die meisten cremen nur einmal. Den Nachmittag vergessen sie.',
        headline: 'Der Sonnenschutz-Schritt, den alle vergessen',
        readTime: '4 Min. Lesezeit',
      },
      newsletters: {
        body: 'Hallo Anna, der Dune Sonnenstick erscheint am Montag. Er passt in jede Tasche.',
        cta: 'Stick ansehen',
        preview: 'Ein Strich, kein Kleckern.',
        subject: 'Sonnenpflege für die Tasche',
      },
      posts: {
        professionalText:
          'Der Dune Sonnenstick erscheint am Montag. Sonnenpflege, die in die Tasche passt.',
        text: 'Ein Strich und raus. Der Sonnenstick kommt am Montag.',
      },
      request: 'Bring den Sonnenstick für den Sommer auf den Markt.',
    },
    newsletters: {
      body: 'Hallo Anna, das Dune Hydra Serum erscheint am Freitag. Hier steht, was drin ist.',
      cta: 'Serum ansehen',
      destination: 'Ihre Liste',
      label: 'Newsletter',
      preview: 'Acht Stunden Feuchtigkeit, in einem Schritt.',
      subject: 'Das Serum kommt am Freitag',
      subjectLabel: 'Betreff',
    },
    posts: {
      destination: 'X, LinkedIn, Threads',
      handle: '@maisondune',
      label: 'Beiträge',
      name: 'Maison Dune',
      professionalText:
        'Das Dune Hydra Serum erscheint am Freitag. Acht Stunden Feuchtigkeit, ein Schritt.',
      text: 'Ihre Haut trinkt zuerst. Acht Stunden Feuchtigkeit in einem Schritt. Ab Freitag.',
    },
    presenter: {
      destination: 'Ein Gesicht, eine Stimme',
      label: 'Präsentatorvideo',
    },
    request: 'Bring das Feuchtigkeitsserum diese Woche auf den Markt.',
    title: 'Ein Agent für alle Ihre Inhalte',
    video: {
      destination: 'Reels, TikTok, Shorts',
      label: 'Kurzvideo',
    },
    voice: {
      destination: 'Sprecher und Podcasts',
      label: 'Stimme',
    },
    youAsked: 'Sie haben gefragt',
  },
  providers: {
    body: (modelCount, providerCount) =>
      `${modelCount} Modelle von ${providerCount} Anbietern sind hier aufgeführt. Auto wählt ein passendes Modell für jedes Briefing, oder Sie wählen selbst. Ab ${PLAN_COPY.pro.name} können Sie eigene Anbieter-Schlüssel mitbringen.`,
    cta: 'Alle Modelle ansehen',
    title: 'Jedes Modell, automatisch oder selbst gewählt',
  },
};
