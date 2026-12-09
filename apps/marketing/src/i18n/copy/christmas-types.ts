/** What one look is called and says, in one language. Keyed by the look's stable key. */
export interface ChristmasLookCopy {
  description: string;
  label: string;
}

/**
 * Every word of the Christmas pages in one language: landing, the upload flow,
 * the thank-you page and the private photos page. `{price}`, `{n}`, `{email}`
 * and similar markers are filled in by `fillCopy`.
 */
export interface ChristmasCopy {
  band: { cta: string; titleLines: readonly [string, string] };
  checkout: {
    emailError: string;
    emailLabel: string;
    emailPlaceholder: string;
    failed: string;
    note: string;
    order: string;
    pay: string;
    paying: string;
    title: string;
  };
  count: {
    looksMany: string;
    looksOne: string;
    photosMany: string;
    photosOne: string;
  };
  flow: { back: string; close: string; step: string };
  footer: { privacy: string; resend: string; terms: string };
  genfeed: { body: string; cta: string; kicker: string; title: string };
  hero: {
    cta: string;
    kicker: string;
    lead: string;
    priceNote: string;
    title: string;
    yourPhoto: string;
  };
  how: {
    steps: readonly [
      { body: string; title: string },
      { body: string; title: string },
      { body: string; title: string },
    ];
    title: string;
  };
  looks: {
    items: Readonly<Record<string, ChristmasLookCopy>>;
    sub: string;
    title: string;
  };
  looksStep: {
    continue: string;
    oneTime: string;
    sub: string;
    title: string;
  };
  meta: { description: string; title: string };
  nav: { cta: string };
  photos: {
    addMore: string;
    addMoreBody: string;
    addMoreTitle: string;
    addFailed: string;
    badge: string;
    claim: string;
    claimBody: string;
    claimFailed: string;
    claimSentBody: string;
    claimSentTitle: string;
    claimTitle: string;
    copied: string;
    copyLink: string;
    discoverBody: string;
    discoverCta: string;
    discoverTitle: string;
    download: string;
    downloadSaved: string;
    expiredBody: string;
    expiredTitle: string;
    failedLook: string;
    generating: string;
    generatingBody: string;
    heading: string;
    loadFailed: string;
    lostLink: string;
    meta: string;
    onlyLink: string;
    pickNone: string;
    saveAll: string;
    share: string;
    shareNative: string;
    shareText: string;
    shareTitle: string;
    shareWhatsapp: string;
  };
  pricing: {
    allLooks: string;
    note: string;
    oneLook: string;
    someLooks: string;
    title: string;
  };
  resend: {
    body: string;
    emailError: string;
    emailLabel: string;
    send: string;
    sent: string;
    title: string;
  };
  thanks: {
    body: string;
    failed: string;
    heading: string;
    keepOpen: string;
    noSession: string;
    paid: string;
    readyBody: string;
    readyHeading: string;
    steps: readonly [string, string, string];
    unknown: string;
  };
  upload: {
    badType: string;
    change: string;
    choose: string;
    chooseHint: string;
    failed: string;
    next: string;
    sub: string;
    tips: readonly [string, string, string];
    title: string;
    tooBig: string;
    uploading: string;
  };
}
