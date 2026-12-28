import { BrandWebsiteParserService } from '@api/services/brand-scraper/brand-website-parser.service';

describe('BrandWebsiteParserService', () => {
  const service = new BrandWebsiteParserService();

  it('extracts brand identity and resolves relative media URLs', () => {
    const parsed = service.parseHtml(
      `<!doctype html>
      <html>
        <head>
          <title>Acme | Better launches</title>
          <meta name="description" content="Launch faster with Acme">
          <meta name="theme-color" content="#123456">
          <meta property="og:image" content="/social-card.png">
          <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700" rel="stylesheet">
        </head>
        <body>
          <header><img alt="Acme logo" class="logo" src="/logo.svg"></header>
          <h1>Launch better products</h1>
          <a href="https://linkedin.com/company/acme">LinkedIn</a>
          <img alt="Product dashboard" src="/dashboard.png">
        </body>
      </html>`,
      'https://acme.example/about',
    );

    expect(parsed).toMatchObject({
      colors: { primary: '#123456' },
      fonts: ['Inter'],
      heroText: 'Launch better products',
      logoUrl: 'https://acme.example/logo.svg',
      socialLinks: { linkedin: 'https://linkedin.com/company/acme' },
      title: 'Acme | Better launches',
    });
    expect(parsed.images).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: 'https://acme.example/dashboard.png' }),
      ]),
    );
  });

  it('maps parsed website content into the public scraped-brand contract', () => {
    const parsed = service.parseHtml(
      '<title>Acme — Ship faster</title><body><h1>Ship faster</h1><img class="logo" src="/logo.png"><img src="/reference.png"></body>',
      'https://acme.example',
    );

    expect(
      service.extractBrandData(parsed, 'https://acme.example'),
    ).toMatchObject({
      companyName: 'Acme',
      logoUrl: 'https://acme.example/logo.png',
      referenceImageUrls: ['https://acme.example/reference.png'],
      sourceUrl: 'https://acme.example',
      tagline: 'Ship faster',
    });
  });

  it('orders logo candidates (page logo, touch icon, favicons by size) with declared types', () => {
    const parsed = service.parseHtml(
      `<html><head>
        <link rel="icon" href="/favicon.ico">
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
        <link rel="icon" type="image/png" sizes="192x192" href="/icon?h=192">
        <link rel="apple-touch-icon" href="/apple-touch-icon.png">
        <meta property="og:image" content="/opengraph-image?abc">
        <meta property="og:image:type" content="image/png">
      </head><body><img class="logo" src="/logo.svg"></body></html>`,
      'https://acme.example',
    );

    expect(
      service.extractBrandData(parsed, 'https://acme.example'),
    ).toMatchObject({
      logoCandidates: [
        { url: 'https://acme.example/logo.svg' },
        { url: 'https://acme.example/apple-touch-icon.png' },
        { mimeType: 'image/png', url: 'https://acme.example/icon?h=192' },
        { mimeType: 'image/png', url: 'https://acme.example/favicon-32.png' },
        { url: 'https://acme.example/favicon.ico' },
      ],
      logoUrl: 'https://acme.example/logo.svg',
      ogImage: '/opengraph-image?abc',
      ogImageType: 'image/png',
    });
  });

  it('treats the og:image of a social profile as the logo, never the banner', () => {
    const parsed = service.parseHtml(
      `<html><head>
        <meta property="og:image" content="https://pbs.twimg.com/profile_images/1/me_400x400.jpg">
      </head><body><h1>Vincent</h1></body></html>`,
      'https://x.com/VincentShipsIt',
    );

    expect(parsed.bannerUrl).toBeUndefined();
    expect(parsed.logoUrl).toBe(
      'https://pbs.twimg.com/profile_images/1/me_400x400.jpg',
    );
    expect(parsed.isLogoFromIcon).toBe(false);
  });

  it('still falls back to og:image as the banner on a brand site', () => {
    const parsed = service.parseHtml(
      `<html><head><meta property="og:image" content="/social-card.png"></head><body></body></html>`,
      'https://acme.example',
    );

    expect(parsed.bannerUrl).toBe('https://acme.example/social-card.png');
  });

  it('matches social links by hostname and ignores redirects or non-web links', () => {
    const parsed = service.parseHtml(
      `<body>
        <a href="https://example.com/redirect?next=https://facebook.com/acme">Redirect</a>
        <a href="mailto:hello@instagram.com">Email</a>
        <a href="https://m.facebook.com/acme">Facebook</a>
        <a href="https://x.com/acme">X</a>
      </body>`,
      'https://acme.example',
    );

    expect(parsed.socialLinks).toEqual({
      facebook: 'https://m.facebook.com/acme',
      twitter: 'https://x.com/acme',
    });
  });

  it('drops media-config headings when they are the only value-proposition fallback', () => {
    const parsed = service.parseHtml(
      `<body>
        <h1>autoPlay muted loop playsInline</h1>
        <h2>Ship the monthly close in one sitting.</h2>
      </body>`,
      'https://acme.example',
    );

    expect(
      service.extractBrandData(parsed, 'https://acme.example')
        .valuePropositions,
    ).toEqual(['Ship the monthly close in one sitting.']);
  });

  it('uses a hero image as the banner and ignores a plain sibling', () => {
    const parsed = service.parseHtml(
      '<body><img class="logo" src="/logo.png"><img class="hero" src="/banner.png"><img src="/quote-card.png"></body>',
      'https://acme.example',
    );

    expect(parsed).toMatchObject({
      bannerUrl: 'https://acme.example/banner.png',
      logoUrl: 'https://acme.example/logo.png',
    });
    expect(parsed.bannerUrl).not.toBe('https://acme.example/quote-card.png');
  });

  it('keeps the owned logo and drops a customer logo wall', () => {
    const parsed = service.parseHtml(
      `<body>
        <section class="customer-logos" aria-label="Trusted by">
          <img class="logo" alt="Partner One" src="/clients/one.svg">
          <img class="logo" alt="Partner Two" src="/partners/two.svg">
          <img class="logo" alt="Partner Three" src="/logos/three.svg">
          <img class="logo" alt="Partner Four" src="/trusted/four.svg">
        </section>
        <header><img class="site-logo" alt="Acme" src="/logo.svg"></header>
        <img class="hero" src="/hero.png">
      </body>`,
      'https://acme.example',
    );

    expect(parsed.logoUrl).toBe('https://acme.example/logo.svg');
    expect(parsed.bannerUrl).toBe('https://acme.example/hero.png');
    expect(parsed.images.map((image) => image.src)).not.toEqual(
      expect.arrayContaining(['https://acme.example/clients/one.svg']),
    );
  });

  it('drops a customer logo carousel whose markup carries no logo-wall words', () => {
    const parsed = service.parseHtml(
      `<head>
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
      </head>
      <body>
        <header><a href="/">Northwind</a></header>
        <div class="marquee">
          <img alt="Bluebird Hiring" src="/customer-logos/bluebird-hiring.png">
          <img alt="Lantern Hiring" src="/customer-logos/lantern-hiring.png">
        </div>
      </body>`,
      'https://acme.example',
    );

    expect(parsed.logoUrl).toBe('https://acme.example/favicon-32.png');
    expect(parsed.images.map((image) => image.src)).not.toContain(
      'https://acme.example/customer-logos/bluebird-hiring.png',
    );
  });

  it('keeps a header logo stored under /logos/', () => {
    const parsed = service.parseHtml(
      `<body>
        <header><img class="site-logo" alt="Acme" src="/logos/acme.svg"></header>
        <img class="hero" src="/hero.png">
      </body>`,
      'https://acme.example',
    );

    expect(parsed.logoUrl).toBe('https://acme.example/logos/acme.svg');
  });

  it('drops a social preview that points at a customer logo', () => {
    const parsed = service.parseHtml(
      `<head>
        <meta property="og:image" content="/clients/one.svg">
      </head>
      <body><img class="hero" src="/hero.png"></body>`,
      'https://acme.example',
    );

    expect(parsed.ogImage).toBeUndefined();
    expect(parsed.images.map((image) => image.src)).not.toContain(
      'https://acme.example/clients/one.svg',
    );
    expect(parsed.bannerUrl).toBe('https://acme.example/hero.png');
  });

  it('treats a wrapped section heading as a customer logo wall', () => {
    const parsed = service.parseHtml(
      `<body>
        <section>
          <div><h2>Trusted by</h2></div>
          <img alt="Partner One" src="/assets/one.svg">
        </section>
        <header><img class="site-logo" alt="Acme" src="/logo.svg"></header>
      </body>`,
      'https://acme.example',
    );

    expect(parsed.logoUrl).toBe('https://acme.example/logo.svg');
    expect(parsed.images.map((image) => image.src)).not.toContain(
      'https://acme.example/assets/one.svg',
    );
  });

  it('keeps hero images whose sibling section talks about customers or quotes', () => {
    const parsed = service.parseHtml(
      `<body>
        <header><img class="site-logo" alt="Acme" src="/logo.svg"></header>
        <main>
          <section class="intro">
            <h1>Get quotes from providers in minutes</h1>
            <img alt="Product" src="/product.png">
          </section>
          <section><h2>Why Acme</h2><p>Fast.</p></section>
          <section><h2>Our customers</h2><p>Many.</p></section>
        </main>
      </body>`,
      'https://acme.example',
    );

    expect(parsed.images.map((image) => image.src)).toContain(
      'https://acme.example/product.png',
    );
  });

  it('flags a logo that fell back to the site icon', () => {
    const parsed = service.parseHtml(
      `<head>
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
      </head>
      <body><p>Acme</p></body>`,
      'https://acme.example',
    );
    const data = service.extractBrandData(parsed, 'https://acme.example');

    expect(data.logoUrl).toBe('https://acme.example/favicon-32.png');
    expect(data.logoSource).toBe('icon');
  });

  it('uses the site icon when every page logo is a customer mark', () => {
    const parsed = service.parseHtml(
      `<head>
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
      </head>
      <body>
        <div class="logos">
          <img class="logo" alt="Partner One" src="/wall/one.svg">
          <img class="logo" alt="Partner Two" src="/wall/two.svg">
          <img class="logo" alt="Partner Three" src="/wall/three.svg">
          <img class="logo" alt="Partner Four" src="/wall/four.svg">
        </div>
      </body>`,
      'https://acme.example',
    );

    expect(parsed.logoUrl).toBe('https://acme.example/favicon-32.png');
    expect(parsed.images.map((image) => image.src)).not.toEqual(
      expect.arrayContaining(['https://acme.example/wall/one.svg']),
    );
  });

  it.each([
    ['Acme | Platform', 'Acme'],
    ['Acme - Platform', 'Acme'],
    ['Acme — Platform', 'Acme'],
    ['Acme', 'Acme'],
  ])('extracts the company name from %s', (title, expected) => {
    expect(service.extractCompanyName(title)).toBe(expected);
  });

  it('rejects non-HTML responses before parsing', () => {
    const response = new Response('{}', {
      headers: { 'content-type': 'application/json' },
    });

    expect(() => service.assertHtmlResponse(response)).toThrow(
      'Unsupported content type: application/json',
    );
  });
});

describe('website CSS evidence', () => {
  const parser = new BrandWebsiteParserService();
  it('retains exact families, variable weights and declaration source without runtime claims', () => {
    const parsed = parser.parseHtml(
      `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Known+Face:wght@400"><style>h1 {font-family: 'Inline Face', serif;}</style>`,
      'https://acme.example/page',
      [
        {
          url: 'https://cdn.example/style.css?token=hidden#fragment',
          cssText: `@font-face {font-family: 'Acme Variable';font-weight:100 900;font-style:italic;src:url('/font.woff2')} body {font-family:'Acme Variable', 'Fallback Face', sans-serif;color:#123abc}`,
        },
      ],
    );
    expect(parsed.fonts).toEqual([
      'Known Face',
      'Inline Face',
      'Acme Variable',
      'Fallback Face',
    ]);
    expect(parsed.colors.primary).toBe('#123abc');
    expect(parsed.fontDetails).toContainEqual({
      family: 'Acme Variable',
      sourceUrl: 'https://cdn.example/style.css',
      weight: '100 900',
      style: 'italic',
      availability: 'unknown',
    });
    expect(
      parsed.evidence?.some(
        (entry) => entry.url === 'https://cdn.example/style.css',
      ),
    ).toBe(true);
    expect(
      parsed.evidence?.every((entry) => entry.confidence === undefined),
    ).toBe(true);
    expect(parsed.diagnostics?.map((entry) => entry.code)).toContain(
      'brand_scrape.font_availability_unknown',
    );
    expect(parsed.diagnostics?.map((entry) => entry.code)).toContain(
      'brand_scrape.css_cascade_unverified',
    );
  });
  it('uses the final page base, ignores markup base and deduplicates eligible link tokens', () => {
    expect(
      parser.extractStylesheetUrls(
        `<base href="https://evil.example/"><link rel="alternate STYLESHEET" href="../one.css#first"><link rel="stylesheet" href="../one.css#second"><link rel="stylesheet" disabled href="disabled.css"><link rel="stylesheet" href="data:text/css,body{}"><link rel="stylesheet" href="https://user:secret@cdn.example/a.css"><link rel="stylesheet" href="//cdn.example/two.css?q=1">`,
        'https://acme.example/final/page',
      ),
    ).toEqual([
      'https://acme.example/one.css',
      'https://cdn.example/two.css?q=1',
    ]);
  });
  it('omits unresolved and escaped families and caps candidates with diagnostics', () => {
    const parsed = parser.parseHtml(
      `<style>a{font-family:var(--font)} b{font-family:Bad\\\\Font} c{font-family:${Array.from({ length: 20 }, (_, i) => `'Family ${i}'`).join(',')}} d{font-family: '${'x'.repeat(513)}'}</style>`,
      'https://acme.example',
    );
    expect(parsed.fonts).toHaveLength(8);
    expect(parsed.fontDetails).toHaveLength(16);
    expect(parsed.fonts?.every((family) => family.startsWith('Family '))).toBe(
      true,
    );
    expect(parsed.diagnostics?.map((entry) => entry.code)).toEqual(
      expect.arrayContaining([
        'brand_scrape.font_syntax_unsupported',
        'brand_scrape.font_candidate_limit',
      ]),
    );
  });
  it('omits a single CSS escape without guessing a decoded font family', () => {
    const parsed = parser.parseHtml(
      String.raw`<style>body {font-family: 'Acme\20Text', 'Literal Fallback';}</style>`,
      'https://acme.example',
      [
        {
          url: 'https://cdn.example/style.css',
          cssText: String.raw`h1 {font-family: Linked\20Face;}`,
        },
      ],
    );
    expect(parsed.fonts).toEqual(['Literal Fallback']);
    expect(parsed.fontDetails?.map((candidate) => candidate.family)).toEqual([
      'Literal Fallback',
    ]);
    expect(parsed.diagnostics?.map((entry) => entry.code)).toContain(
      'brand_scrape.font_syntax_unsupported',
    );
  });

  it('removes credentials and omits signed provenance URLs', () => {
    expect(
      parser.sanitizeProvenanceUrl(
        'https://u:p@acme.example/a?ToKeN=s&ACCESS_TOKEN=t&api_key=x&apikey=y&key=z&signature=a&sig=b&credential=c&authorization=d&auth=e&password=f&secret=g&safe=yes#fragment',
      ),
    ).toBe('https://acme.example/a?safe=yes');
    const parsed = parser.parseHtml('', 'https://acme.example', [
      {
        url: 'https://cdn.example/a?X-Amz-Credential=secret',
        cssText: "a{font-family:'Signed Face'}",
      },
    ]);
    expect(parsed.fontDetails?.[0].sourceUrl).toBe('');
    expect(
      parsed.evidence?.find(
        (entry) => entry.label === 'Stylesheet font declaration',
      )?.url,
    ).toBeUndefined();
  });
});

describe('BrandWebsiteParserService storefront images', () => {
  const service = new BrandWebsiteParserService();
  const shopifyHead =
    '<link rel="shortcut icon" href="//acme.example/cdn/shop/files/fav_32x.png">';

  it('reads the lazy-loaded file when src holds a data: placeholder', () => {
    const parsed = service.parseHtml(
      `<body><img src="data:image/svg+xml,%3Csvg%3E%3C/svg%3E" data-src="//acme.example/cdn/shop/files/bag_{width}x.jpg" alt="Tote"></body>`,
      'https://acme.example',
    );

    expect(parsed.images).toEqual([
      { alt: 'Tote', src: 'https://acme.example/cdn/shop/files/bag_1024x.jpg' },
    ]);
  });

  it('falls back to data-srcset when no src attribute is usable', () => {
    const parsed = service.parseHtml(
      '<body><img data-srcset="/a_360.jpg 360w, /a_720.jpg 720w"></body>',
      'https://acme.example',
    );

    expect(parsed.images.map((image) => image.src)).toEqual([
      'https://acme.example/a_360.jpg',
    ]);
  });

  it('keeps logo images out of the reference photos', () => {
    const parsed = service.parseHtml(
      '<body><img class="logo_sticky" src="/logo-135.png"><img src="/tote.jpg"></body>',
      'https://acme.example',
    );

    expect(parsed.images.map((image) => image.src)).toEqual([
      'https://acme.example/tote.jpg',
    ]);
  });

  it('keeps a logo out of the references when only its file name says so', () => {
    const parsed = service.parseHtml(
      '<body><img src="/cdn/shop/files/Brand_-_Black_Logo_-_vertical.png"><img src="/tote.jpg"></body>',
      'https://acme.example',
    );

    expect(parsed.images.map((image) => image.src)).toEqual([
      'https://acme.example/tote.jpg',
    ]);
  });

  it('upgrades a same-host http og:image on an https page, and only that', () => {
    const upgraded = service.parseHtml(
      '<meta property="og:image" content="http://acme.example/cover.jpg">',
      'https://acme.example',
    );
    const thirdParty = service.parseHtml(
      '<meta property="og:image" content="http://cdn.other.example/cover.jpg">',
      'https://acme.example',
    );

    expect(upgraded.ogImage).toBe('https://acme.example/cover.jpg');
    expect(thirdParty.ogImage).toBe('http://cdn.other.example/cover.jpg');
  });

  it('flags Shopify storefronts from their asset URLs', () => {
    expect(
      service.parseHtml(`<head>${shopifyHead}</head>`, 'https://acme.example')
        .isShopify,
    ).toBe(true);
    expect(
      service.parseHtml('<head></head>', 'https://acme.example').isShopify,
    ).toBe(false);
  });

  it('lists the supporting pages on the parsed homepage', () => {
    const parsed = service.parseHtml(
      '<body><a href="/about">About</a><a href="/pricing">Pricing</a></body>',
      'https://acme.example',
    );

    expect(parsed.supportingPageUrls).toEqual([
      'https://acme.example/about',
      'https://acme.example/pricing',
    ]);
  });

  describe('brand colours', () => {
    it("prefers the site's declared tokens over the most frequent colours", () => {
      const parsed = service.parseHtml(
        '<head><style>:root{--primary:#020617;--primary-foreground:#fff;--accent:#1f7a4d;--secondary:#e2e8f0}.dark{--primary:#fff}</style></head><body><div style="color:#eff6ff"></div><div style="color:#eff6ff"></div><div style="color:#eff6ff"></div></body>',
        'https://acme.example',
      );

      expect(parsed.colors.primary).toBe('#020617');
      expect(parsed.colors.secondary).toBe('#1f7a4d');
    });

    it('ranks a bare token above the framework theme default', () => {
      const parsed = service.parseHtml(
        '<head><style>@theme{--color-accent:#2563eb}:root{--accent:#1f7a4d;--primary:#020617}</style></head>',
        'https://acme.example',
      );

      expect(parsed.colors.secondary).toBe('#1f7a4d');
    });

    it('takes a saturated accent over a grey secondary token', () => {
      const parsed = service.parseHtml(
        '<head><style>:root{--primary:#ecebe7;--secondary:#1c1c1f;--accent:#ffb46b}</style></head>',
        'https://acme.example',
      );

      expect(parsed.colors).toMatchObject({
        primary: '#ecebe7',
        secondary: '#ffb46b',
      });
    });

    it('takes the :root token over a dark override that comes first', () => {
      const parsed = service.parseHtml(
        '<head><style>.dark{--primary:#ffffff}@media (prefers-color-scheme: dark){:root{--primary:#111111}}:root{--primary:#1f7a4d}</style></head>',
        'https://acme.example',
      );

      expect(parsed.colors.primary).toBe('#1f7a4d');
    });

    it('does not list a short hex token a second time as a frequent colour', () => {
      const parsed = service.parseHtml(
        '<head><style>:root{--brand:#f80}a{color:#f80}b{color:#f80}</style></head>',
        'https://acme.example',
      );

      expect(parsed.colors.primary).toBe('#ff8800');
      expect(parsed.colors.secondary).not.toBe('#ff8800');
    });

    it('expands a three digit token and reads an rgb token', () => {
      const parsed = service.parseHtml(
        '<head><style>:root{--brand:#f80;--accent:rgb(31, 122, 77)}</style></head>',
        'https://acme.example',
      );

      expect(parsed.colors).toMatchObject({
        primary: '#ff8800',
        secondary: 'rgb(31,122,77)',
      });
    });

    it('falls back to a saturated colour when no token is declared', () => {
      const parsed = service.parseHtml(
        '<head><style>a{color:#334155}b{color:#334155}i{color:#334155}u{color:#2563eb}</style></head>',
        'https://acme.example',
      );

      expect(parsed.colors.primary).toBe('#2563eb');
      expect(parsed.colors.secondary).toBe('#334155');
    });
  });

  describe('logo', () => {
    it('does not take a hero poster in the page header for the logo', () => {
      const parsed = service.parseHtml(
        `<head><link rel="apple-touch-icon" href="/apple-touch-icon.png"></head>
        <body><nav><a href="/"><svg></svg></a></nav>
        <header><img src="/_next/image?url=https%3A%2F%2Fcdn.acme.example%2Fvideos%2Fproduct-ui-poster.jpg&w=3840&q=75" alt="Product"></header></body>`,
        'https://acme.example',
      );

      expect(parsed.logoUrl).toBe('https://acme.example/apple-touch-icon.png');
    });

    it('takes the image in the link home of the site navigation', () => {
      const parsed = service.parseHtml(
        '<body><nav><a href="/"><img src="/brand/mark.png" width="32" height="32" alt="Acme"></a></nav></body>',
        'https://acme.example',
      );

      expect(parsed.logoUrl).toBe('https://acme.example/brand/mark.png');
    });

    it('does not take a header image sized large by its style', () => {
      const parsed = service.parseHtml(
        '<head><link rel="apple-touch-icon" href="/touch.png"></head><body><header><img src="/img/photo.png" style="width:1600px;height:900px" alt="Team"></header></body>',
        'https://acme.example',
      );

      expect(parsed.logoUrl).toBe('https://acme.example/touch.png');
    });

    it('still takes a small header image that looks like a logo', () => {
      const parsed = service.parseHtml(
        '<body><header><img src="/img/acme.png" width="120" height="40" alt="Acme"></header></body>',
        'https://acme.example',
      );

      expect(parsed.logoUrl).toBe('https://acme.example/img/acme.png');
    });
  });

  describe('company purpose', () => {
    it('reads the structured data description when the page has no about copy', () => {
      const parsed = service.parseHtml(
        '<head><script type="application/ld+json">{"@graph":[{"@type":"Organization","description":"Connected recruiting software for agencies."}]}</script></head>',
        'https://acme.example',
      );

      expect(parsed.aboutText).toBe(
        'Connected recruiting software for agencies.',
      );
    });

    it('ignores the description of an article ahead of the organization', () => {
      const parsed = service.parseHtml(
        '<head><script type="application/ld+json">{"@graph":[{"@type":"Article","description":"A post"},{"@type":["Thing","Organization"],"description":"What Acme does."}]}</script></head>',
        'https://acme.example',
      );

      expect(parsed.aboutText).toBe('What Acme does.');
    });

    it('uses an Open Graph description that differs from the meta description', () => {
      const parsed = service.parseHtml(
        '<head><meta name="description" content="Short pitch"><meta property="og:description" content="What Acme is for, in full."></head>',
        'https://acme.example',
      );

      expect(parsed.aboutText).toBe('What Acme is for, in full.');
    });
  });

  it('names the brand font and not the system fonts behind it', () => {
    const parsed = service.parseHtml(
      '<head><style>body{font-family:Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}</style></head>',
      'https://acme.example',
    );

    expect(parsed.fonts).toEqual(['Geist']);
  });

  it('keeps a named family that follows the system fonts', () => {
    const parsed = service.parseHtml(
      '<head><style>body{font-family:-apple-system,Geist,Roboto,sans-serif}</style></head>',
      'https://acme.example',
    );

    expect(parsed.fonts).toEqual(['Geist']);
  });

  it('ignores a whole default font stack declared through a variable', () => {
    const parsed = service.parseHtml(
      '<head><style>:root{--default-font-family:var(--x,-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial)}html{font-family:var(--default-font-family,-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif)}</style></head>',
      'https://acme.example',
    );

    expect(parsed.fonts).toEqual([]);
  });
});
