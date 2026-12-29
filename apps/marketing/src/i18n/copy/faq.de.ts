import type { FaqCategoriesBuilder, FaqPageCopy } from './faq-types';

export const FAQ_PAGE_COPY_DE: FaqPageCopy = {
  contactUs: 'Kontakt aufnehmen',
  description: 'Preise, Funktionen und Zugang zu Genfeed',
  getStarted: 'Loslegen',
  heading: 'Häufig gestellte Fragen',
  jumpTo: 'Gehe zu',
  keepExploring: 'Weiterlesen',
  metaDescription:
    'Antworten zu Preisen, Funktionen, KI-Content-Erstellung, Plattformzugang und technischen Details von Genfeed. Alles, was Sie vorab wissen müssen.',
  metaTitle: 'FAQ: Preise, Funktionen und Zugang',
  related: [
    {
      description: 'Kostenlos starten, nach Ergebnis bezahlen.',
      href: '/pricing',
      label: 'Preise',
    },
    {
      description: 'Alles, was Genfeed erstellt, plant und veröffentlicht.',
      href: '/features',
      label: 'Funktionen',
    },
    {
      description: 'Die API, die CLI und der MCP-Server, mit Beispielen.',
      href: '/developers',
      label: 'Für Entwickler',
    },
    {
      description: 'Was in jeder Version neu ist.',
      href: '/changelog',
      label: 'Änderungsprotokoll',
    },
  ],
  signUpDesktop:
    'Registrieren Sie sich, und wir beantworten alles beim Onboarding.',
  signUpMobile: 'Registrieren Sie sich, und wir antworten beim Onboarding.',
  stillHaveQuestions: 'Noch Fragen?',
  subheading: 'Alles, was Sie über Genfeed wissen müssen',
  title: 'FAQ',
};

export const buildFaqCategoriesDe: FaqCategoriesBuilder = (t) => ({
  contentCreation: {
    name: 'Content-Erstellung',
    questions: [
      {
        answer:
          'Genfeed unterstützt Bild-, Video-, Text-, Sprach- und Musikmodelle mehrerer Anbieter. Welche Modelle verfügbar sind, hängt vom Format, vom Deployment und von den konfigurierten Anbietern ab. Sie können in der App ein Modell wählen, Ihren Agenten eines auswählen lassen oder, wo unterstützt, das automatische Routing nutzen.',
        question: 'Welche KI-Modelle verwenden Sie?',
      },
      {
        answer:
          'Die Generierungszeit hängt vom Modell, von der Länge des Ergebnisses und von der Warteschlange des Anbieters ab. Genfeed zeigt den Fortschritt des Auftrags an, damit Sie zurückkehren können, sobald das Ergebnis fertig ist.',
        question: 'Wie lange dauert die Erstellung von Inhalten?',
      },
      {
        answer:
          'Ja, alle generierten Inhalte können vor der Veröffentlichung bearbeitet, heruntergeladen und angepasst werden. Sie behalten die volle Kontrolle über Ihre Inhalte.',
        question: 'Kann ich generierte Inhalte bearbeiten?',
      },
      {
        answer:
          'Genfeed unterstützt die Veröffentlichung auf mehreren Plattformen, darunter YouTube, TikTok, Instagram, X (Twitter) und LinkedIn. Verbinden Sie Ihre Konten in Genfeed, prüfen Sie die Beiträge und planen Sie sie für die unterstützten Kanäle. YouTube ist nur in der Genfeed-App verfügbar.',
        question: 'Auf welchen Plattformen kann ich veröffentlichen?',
      },
    ],
  },
  features: {
    name: 'Funktionen und Zugang',
    questions: [
      {
        answer: `${t.payg} enthält eine persönliche Organisation, unbegrenzte Brand-Kits, unbegrenzte verbundene Kanäle, automatisch geroutete Premium-Modelle und die Veröffentlichung auf mehreren Plattformen, ohne Monatsgebühr. ${t.scale} bringt zusätzlich ${t.scaleCredits} pro Monat zu einem besseren Preis und höhere API-Limits.`,
        question: `Was ist im Tarif ${t.payg} enthalten?`,
      },
      {
        answer: `${t.scale} bietet unbegrenzte Plätze, einen gemeinsamen Pool von ${t.scaleCredits}, Workspaces für die Zusammenarbeit, Konten mit mehreren Organisationen, unbegrenzte Marken, Rollen, gemeinsame Freigaben, verwaltete Abrechnung, Prioritäts-Support und erweiterte Analytik.`,
        question: `Welche zusätzlichen Funktionen bietet ${t.scale}?`,
      },
      {
        answer: `${t.enterprise} umfasst individuelle Konditionen für die Ausgabe, unbegrenzte Organisationen und Brand-Kits, vollen API-Zugang mit individuellen Limits, einen eigenen Slack-Kanal und einen Account-Manager.`,
        question: `Was ist in ${t.enterprise} enthalten?`,
      },
      {
        answer: `API-Zugang ist in jedem Tarif enthalten: ${t.payg} erlaubt ${t.apiRateLimit} Anfragen pro Minute. ${t.pro}, ${t.scale} und ${t.enterprise} erhalten höhere Limits. Für Konditionen im Produktivbetrieb wenden Sie sich an den Vertrieb.`,
        question: 'Gibt es eine API?',
      },
    ],
  },
  general: {
    name: 'Allgemein',
    questions: [
      {
        answer:
          'Genfeed ist das Content-Studio, das Sie über Ihren eigenen Agenten steuern. Video, Bilder, Beiträge, Artikel, Newsletter und Sprache, passend zu Ihrer Marke erstellt, veröffentlicht und ausgewertet.',
        question: 'Was ist Genfeed?',
      },
      {
        answer:
          'Nein. Genfeed erstellt und verwaltet alles, was Sie veröffentlichen: Kurzvideos, Bilder, Anzeigen, Beiträge und Threads, Artikel, Newsletter, Präsentatorenvideos und Sprache. Dazu gehört auch, was vor und nach der Datei passiert: Trends, Planung, Veröffentlichung und Analytik.',
        question: 'Ist Genfeed nur für Video?',
      },
      {
        answer: `Für ${t.agentNames} gibt es MCP-Einrichtungsanleitungen. Jeder Agent hat auf dieser Website eine eigene Einrichtungsseite, und das Dashboard zeigt, was Ihr Agent erstellt hat.`,
        question: 'Welche Agenten funktionieren mit Genfeed?',
      },
      {
        answer:
          'Ja. Jeder über MCP verbundene Agent, Claude eingeschlossen, kann Bilder, Video und Audio mit dem Kontext Ihrer Marke erzeugen.',
        question: 'Kann mein Agent Bilder und Videos erstellen?',
      },
      {
        answer:
          'Genfeed richtet sich an Creator, Agenturen, Marketer und Gründer, die Inhalte für mehrere Kanäle erstellen und veröffentlichen und die Ergebnisse an einem Ort sehen möchten.',
        question: 'Für wen ist Genfeed gedacht?',
      },
      {
        answer: `Verbinden Sie den Agenten, den Sie ohnehin nutzen, oder registrieren Sie sich im Dashboard, und richten Sie Ihre Marke kostenlos ein. Erstellen und Veröffentlichen beginnen mit Ihrer ersten Zahlung: ${t.starterPrice} für das Startpaket oder ein Tarif. ${t.creator} (${t.creatorPrice}/Monat) und ${t.pro} (${t.proPrice}/Monat, ${t.proCredits} inklusive) passen für eine Person. ${t.team} (${t.teamPrice}/Monat) bringt ${t.teamSeats} Plätze, und ${t.scale} (${t.scalePrice}/Monat, ${t.scaleCredits} inklusive) ist für Inhalte vieler Kunden.`,
        question: 'Wie fange ich an?',
      },
    ],
  },
  pricing: {
    name: 'Preise',
    questions: [
      {
        answer: `Mit Credits bezahlen Sie die Ergebnisse: 1 Credit entspricht einem Cent im Tarif ${t.payg}. Die Einrichtung Ihrer Marke ist kostenlos, Erstellen und Veröffentlichen beginnen mit Ihrer ersten Zahlung. Abonnements enthalten monatliche Credits und höhere API-Limits. Credits in ${t.scale} sind ${t.creditAdvantage} günstiger, und gemeinsame Plätze gibt es ab ${t.team}.`,
        question: 'Wie funktioniert die Preisgestaltung?',
      },
      {
        answer: `${t.payg}: kein Abonnement, Credit-Pakete ab ${t.paygMinPurchase}. ${t.creator}: ${t.creatorPrice}/Monat mit ${t.creatorCredits} pro Monat. ${t.pro}: ${t.proPrice}/Monat mit allen Apps und ${t.proCredits}. ${t.team}: ${t.teamPrice}/Monat mit ${t.teamSeats} Plätzen und ${t.teamCredits}. ${t.scale}: ${t.scalePrice}/Monat mit unbegrenzten Plätzen und einem gemeinsamen Pool von ${t.scaleCredits}. ${t.enterprise}: individuell.`,
        question: 'Welche Tarife gibt es?',
      },
      {
        answer: `Ja. API-Zugang ist in jedem Tarif enthalten, zum gleichen Credit-Preis. Sie können aus Ihrem Agenten, in der App oder per Code generieren und dabei dasselbe Credit-Guthaben nutzen. ${t.payg} erlaubt ${t.apiRateLimit} Anfragen pro Minute, ${t.pro} und ${t.scale} erhalten höhere Limits und ${t.enterprise} individuelle Limits.`,
        question: 'Gibt es eine API?',
      },
      {
        answer: `Nicht in Genfeed Cloud. Die Einrichtung Ihrer Marke ist kostenlos, Erstellen und Veröffentlichen beginnen mit Ihrer ersten Zahlung: das Startpaket für ${t.starterPrice}, ${t.payg}-Credits ab ${t.paygMinPurchase} ohne Monatsgebühr oder ein Tarif. Kostenlos geht es mit dem Selbst-Hosting des Open-Source-Kerns.`,
        question: 'Gibt es eine kostenlose Option?',
      },
      {
        answer: `${t.imageCredits ? `Ein FLUX.3-Bild kostet ${t.imageCredits.text} Credits bei 1K bis 2K. Video` : 'Die Preise für Bild, Video'}, Avatar, Stimme und Artikel hängen von Modell und Länge ab: der Preis des Anbieters plus ${t.generationMarkup === null ? 'eine feste Marge' : `${t.generationMarkup} %`}. Jeder Auftrag zeigt seinen Preis vor dem Start, und Sie können jeden Betrag ab ${t.paygMinPurchase} aufladen.`,
        question: 'Was kosten die Ergebnisse?',
      },
      {
        answer: `Marken und verbundene Kanäle sind unbegrenzt. ${t.payg} enthält eine Organisation; ${t.scale} und ${t.enterprise} ergänzen Workflows über mehrere Organisationen, Plätze, gemeinsame Freigaben und höhere API-Limits.`,
        question: 'Wie viele Marken und Kanäle kann ich verbinden?',
      },
      {
        answer: `${t.scale} richtet sich an Agenturen und Teams, die gemeinsame Workspaces, Organisationsgrenzen, Markensysteme, Freigaben, einen gemeinsamen Credit-Pool, verwaltete Abrechnung und Prioritäts-Support brauchen.`,
        question: `Wann brauche ich ${t.scale}?`,
      },
    ],
  },
  technical: {
    name: 'Technik',
    questions: [
      {
        answer:
          'Videos: MP4, MOV. Bilder: PNG, JPG, WebP. Sprache: MP3, WAV. Artikel: Markdown, HTML, reiner Text. Alle Exporte sind für soziale Netzwerke optimiert.',
        question: 'Welche Dateiformate werden unterstützt?',
      },
      {
        answer:
          'Ihr Workspace steuert den Zugriff auf Ihre Inhalte. Die Cloud-Generierung sendet die für den Auftrag nötigen Eingaben an den gewählten Modellanbieter. Rechte an Inhalten und der Umgang mit Daten hängen vom Anbieter und von Ihrem Deployment ab; Einzelheiten finden Sie in unserer Datenschutzerklärung und in den Nutzungsbedingungen.',
        question: 'Sind meine Inhalte sicher?',
      },
      {
        answer:
          'Ja, Sie können Ihr Konto und alle zugehörigen Daten jederzeit löschen. Nicht genutztes Guthaben wird bei Löschung des Kontos nicht erstattet.',
        question: 'Kann ich mein Konto und meine Daten löschen?',
      },
      {
        answer: `Ja. ${t.scale} enthält Prioritäts-Support. ${t.enterprise} enthält einen eigenen Slack-Kanal und einen Account-Manager.`,
        question: 'Bieten Sie Kundensupport an?',
      },
    ],
  },
});
