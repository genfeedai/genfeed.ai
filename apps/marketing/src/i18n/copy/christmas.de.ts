import type { ChristmasCopy } from './christmas-types';

export const CHRISTMAS_COPY_DE: ChristmasCopy = {
  band: {
    cta: 'Meine Fotos erstellen',
    titleLines: ['Deine Weihnachtsfotos', 'beginnen mit einem Foto'],
  },
  checkout: {
    emailError: 'Gib deine E-Mail ein, damit wir dir die Fotos schicken können',
    emailLabel: 'E-Mail für deine Fotos',
    emailPlaceholder: 'du@beispiel.de',
    failed: 'Die Bezahlung wurde nicht gestartet. Versuch es noch einmal.',
    note: 'Sichere Bezahlung über Stripe. Kein Konto nötig: Deine Fotos entstehen nach der Zahlung und der Link kommt per E-Mail.',
    order: 'Weihnachtsfotos',
    pay: '{price} bezahlen',
    paying: 'Weiter zur Bezahlung',
    title: 'Bezahlung',
  },
  count: {
    looksMany: '{n} Looks',
    looksOne: '{n} Look',
    photosMany: '{n} Fotos',
    photosOne: '{n} Foto',
  },
  flow: { back: 'Zurück', close: 'Schließen', step: 'Schritt {n} von 3' },
  footer: {
    privacy: 'Datenschutz',
    resend: 'Schon gekauft? Link noch einmal erhalten',
    terms: 'Bedingungen',
  },
  genfeed: {
    body: 'Genfeed ist der Content-Agent hinter diesen Fotos. Er erstellt Bilder, Videos und Posts für deine Marke und veröffentlicht sie für dich.',
    cta: 'Genfeed entdecken',
    kicker: 'Gemacht mit Genfeed',
    title: 'Vom Briefing zum Feed',
  },
  hero: {
    cta: 'Meine Fotos erstellen',
    kicker: 'Weihnachtsfotos',
    lead: 'Lade ein Foto hoch. Wähle deine Looks. Lade herunter und teile.',
    priceNote: 'Ab {price} · einmalige Zahlung · kein Abo',
    title: 'Dein Foto, bereit für Weihnachten',
    yourPhoto: 'Dein Foto',
  },
  how: {
    steps: [
      { body: 'Ein klares Foto von dir', title: 'Foto hochladen' },
      {
        body: 'Jeder Look liefert dir {n} Fotos',
        title: 'Looks auswählen',
      },
      {
        body: 'Dein privater Link kommt per E-Mail',
        title: 'Herunterladen und teilen',
      },
    ],
    title: 'So funktioniert es',
  },
  looks: {
    items: {
      'christmas-card': {
        description: 'Studioporträt in Rot und Gold',
        label: 'Weihnachtskarte',
      },
      'christmas-fireside': {
        description: 'Warmes Licht, Strickdecke',
        label: 'Am Kamin',
      },
      'christmas-santa-hat-selfie': {
        description: 'Hell, verspielt, zum Teilen gemacht',
        label: 'Selfie mit Weihnachtsmütze',
      },
      'christmas-snow-globe': {
        description: 'Du in einer Winterszene',
        label: 'Schneekugel',
      },
      'christmas-ugly-sweater': {
        description: 'Der Liebling im Familienchat',
        label: 'Hässlicher Weihnachtspulli',
      },
      'christmas-winter-walk': {
        description: 'Verschneite Straße in der Dämmerung',
        label: 'Winterspaziergang',
      },
    },
    sub: 'Jeder Look liefert dir {n} Fotos',
    title: 'Mach aus deinem Foto Weihnachten, mit einem Fingertipp',
  },
  looksStep: {
    continue: 'Weiter',
    oneTime: 'Einmalige Zahlung',
    sub: 'Jeder Look liefert dir {n} Fotos',
    title: 'Looks auswählen',
  },
  meta: {
    description:
      'Lade ein Foto hoch, wähle deine Weihnachts-Looks und erhalte deine Fotos per E-Mail. Einmalige Zahlung, kein Konto, kein Abo.',
    title: 'Weihnachtsfotos aus einem Foto',
  },
  nav: { cta: 'Meine Fotos erstellen' },
  photos: {
    addFailed: 'Die Bezahlung konnte nicht starten. Versuch es noch einmal.',
    addMore: 'Weitere Looks hinzufügen',
    addMoreBody:
      'Füge jeden Look für {price} hinzu. Dasselbe Foto, kein neuer Upload.',
    addMoreTitle: 'Mehr Looks gewünscht?',
    badge: 'Privater Link',
    claim: 'In Genfeed öffnen',
    claimBody:
      'Optional. Öffne deine Fotos in einem kostenlosen Genfeed-Konto mit Bibliothek. Es wird nichts angelegt, bis du tippst.',
    claimFailed: 'Wir konnten den Link nicht senden. Versuche es erneut.',
    claimSentBody:
      'Wir haben einen Einmal-Link an {email} geschickt. Öffne ihn, und deine Fotos liegen in deiner Genfeed-Bibliothek.',
    claimSentTitle: 'Prüfe dein Postfach',
    claimTitle: 'In Genfeed behalten',
    copied: 'Link kopiert',
    copyLink: 'Link kopieren',
    discoverBody:
      'Erstelle Bilder, Videos und Posts für deine Marke und veröffentliche sie.',
    discoverCta: 'Genfeed entdecken',
    discoverTitle: 'Mach mehr mit Genfeed',
    download: 'Alle herunterladen',
    downloadSaved: 'Deine Fotos werden gespeichert',
    expiredBody:
      'Dieser Link ist abgelaufen. Erstelle jederzeit ein neues Fotoset.',
    expiredTitle: 'Dieser Link ist abgelaufen',
    failedLook:
      'Dieser Look wurde nicht fertig. Wir schreiben dir, sobald er bereit ist.',
    generating: 'Deine Fotos entstehen',
    generatingBody:
      'Das dauert ein bis zwei Minuten. Die Seite aktualisiert sich von selbst.',
    heading: 'Deine Weihnachtsfotos',
    loadFailed:
      'Wir konnten diese Seite nicht öffnen. Prüfe den Link oder versuch es noch einmal.',
    lostLink: 'Link verloren? Wir schicken ihn noch einmal an deine E-Mail.',
    meta: '{photos} · verfügbar bis {date}',
    onlyLink: 'Nur Personen mit diesem Link können diese Seite öffnen.',
    pickNone: 'Du hast alle Looks',
    saveAll: 'Fotos speichern',
    share: 'Teilen',
    shareNative: 'Teilen mit…',
    shareText: 'Meine Weihnachtsfotos',
    shareTitle: 'Teile deine Fotos',
    shareWhatsapp: 'WhatsApp',
  },
  pricing: {
    allLooks: 'Alle {n} Looks, {photos}',
    note: 'Einmalige Zahlung. Kein Abo, kein Konto.',
    oneLook: '1 Look, {photos}',
    someLooks: '{n} Looks, {photos}',
    title: 'Einmal bezahlen',
  },
  resend: {
    body: 'Gib die E-Mail ein, die du bei der Bezahlung genutzt hast. Finden wir einen Kauf, schicken wir den Link noch einmal.',
    emailError: 'Gib die E-Mail ein, die du bei der Bezahlung genutzt hast',
    emailLabel: 'E-Mail',
    send: 'Meinen Link senden',
    sent: 'Finden wir einen Kauf, ist der Link unterwegs.',
    title: 'Link noch einmal erhalten',
  },
  thanks: {
    failed:
      'Beim Erstellen deiner Fotos ist etwas schiefgegangen. Wir schreiben dir, sobald sie fertig sind.',
    body: 'Wir erstellen deine Fotos. Der Link kommt an {email}.',
    heading: 'Schau in dein Postfach',
    keepOpen:
      'Bleib auf dieser Seite oder schließ sie. Wir schicken den Link in jedem Fall.',
    noSession:
      'Wir haben diese Zahlung nicht gefunden. Such den Link in deinem Postfach.',
    paid: 'Zahlung erhalten',
    readyBody:
      'Dein privater Link ist bereit. Wir haben ihn auch an {email} geschickt.',
    readyHeading: 'Deine Fotos sind fertig',
    steps: [
      'Dein Foto wird gelesen',
      'Deine Looks werden gestaltet',
      'Letzter Feinschliff',
    ],
    unknown: 'Adresse nicht lesbar',
  },
  upload: {
    badType: 'Nutze ein Foto als JPEG, PNG oder WebP.',
    change: 'Foto ändern',
    choose: 'Foto auswählen',
    chooseHint: 'Aus deiner Fotomediathek oder mit der Kamera',
    failed: 'Wir konnten dieses Foto nicht hochladen. Versuch ein anderes.',
    next: 'Meine Looks auswählen',
    sub: 'Ein klares Foto von dir funktioniert am besten',
    tips: [
      'Blick in die Kamera, gutes Licht',
      'Nur du im Bild',
      'Keine Sonnenbrille, keine starken Filter',
    ],
    title: 'Füge dein Foto hinzu',
    tooBig: 'Das Foto ist größer als 10 MB. Versuch ein kleineres.',
    uploading: 'Dein Foto wird hochgeladen',
  },
};
