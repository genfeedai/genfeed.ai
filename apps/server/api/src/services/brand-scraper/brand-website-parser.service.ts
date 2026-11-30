import {
  isLogoImage,
  isShopifyStorefront,
  type ParsedDomNode,
  readImageSource,
  upgradeSameHostHttp,
} from '@api/services/brand-scraper/brand-image-source.util';
import { BRAND_SOCIAL_HOSTS } from '@api/services/brand-scraper/brand-social-hosts.constant';
import { pickSupportingPageUrls } from '@api/services/brand-scraper/brand-supporting-pages.util';
import type {
  WebsiteScrapingResult,
  WebsiteStylesheetEvidence,
} from '@api/services/brand-scraper/interfaces/brand-scraper.interfaces';
import type {
  IBrandKitDiagnostic,
  IBrandKitSourceEvidence,
  IScrapedBrandData,
  IScrapedImageCandidate,
} from '@genfeedai/contracts/interfaces';
import { isBrandKitGuidanceNoise } from '@genfeedai/helpers';
import { BadRequestException, Injectable } from '@nestjs/common';
import * as cheerio from 'cheerio';

const WHITESPACE_RUNS_PATTERN = /\s+/g;
const HEX_COLORS_PATTERN = /#(?:[0-9a-fA-F]{3}){1,2}\b/g;
const RGB_COLORS_PATTERN =
  /rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*[\d.]+)?\s*\)/g;
const CSS_COLOR_VALUE =
  '(#(?:[0-9a-fA-F]{3}){1,2}\\b|rgba?\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}(?:\\s*,\\s*[\\d.]+)?\\s*\\))';
// A design token the site declares as its own colour: `--primary: #020617`.
// `-foreground` and `-hover` style variants never match, only the bare names.
const BRAND_TOKEN_DECLARATION_PATTERN = new RegExp(
  `--((?:color-)?(?:primary|brand|accent|secondary)(?:-color)?)\\s*:\\s*${CSS_COLOR_VALUE}`,
  'gi',
);
const ACCENT_TOKEN_PATTERN = /^(?:color-)?(?:accent|secondary)(?:-color)?$/;
const PRIMARY_TOKEN_PATTERN = /^(?:color-)?(?:primary|brand)(?:-color)?$/;
const SHORT_HEX_PATTERN = /^#[0-9a-f]{3}$/;
const MIN_BRAND_COLOR_SATURATION = 0.25;
const MIN_BRAND_COLOR_LIGHTNESS = 0.12;
const MAX_BRAND_COLOR_LIGHTNESS = 0.88;
const RGB_CHANNELS_PATTERN = /\d{1,3}/g;
// A logo is small and named for what it is. A hero poster or product shot in
// the page header is neither, and a `next/image` URL hides the file name in
// its `url` parameter.
const NON_LOGO_FILE_PATTERN =
  /(?:hero|poster|banner|screenshot|cover|background|backdrop|preview|og-?image|product|thumbnail)/iu;
const MAX_LOGO_DECLARED_DIMENSION = 600;
const MAX_LOGO_REQUESTED_WIDTH = 1000;
const SENSITIVE_QUERY_PARAM_PATTERN =
  /^(token|access_token|api_key|apikey|key|signature|sig|credential|authorization|auth|password|secret)$/i;
const SIGNED_URL_PARAM_PREFIX_PATTERN =
  /^(x-amz-|x-goog-|awsaccesskeyid|googleaccessid)/i;
const WHITESPACE_RUN_PATTERN = /\s+/;
const CSS_INJECTION_CHARS_PATTERN = /[(){}]|\/\*/;
const QUOTED_VALUE_PATTERN = /^(['"])(.*)\1$/;
const GENERIC_FONT_FAMILY_PATTERN =
  /^(-apple-system|blinkmacsystemfont|segoe ui|segoe ui emoji|segoe ui symbol|apple color emoji|noto color emoji|system-ui|sans-serif|serif|monospace|cursive|fantasy|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong|inherit|initial|unset|revert|revert-layer)$/i;
// A browser's default stack (`-apple-system, BlinkMacSystemFont, "Segoe UI",
// Roboto, ...`) names fonts the site never chose, so none of it is a brand font.
const SYSTEM_FONT_STACK_PATTERN =
  /^(?:var\([^,)]+,\s*)?["']?(?:-apple-system|blinkmacsystemfont|system-ui|ui-sans-serif)/i;
const FONT_NAME_UNSAFE_CHARS_PATTERN = /['";:]/;
const BLOCK_COMMENTS_PATTERN = /\/\*[\s\S]*?\*\//g;
const FONT_FACE_RULES_PATTERN = /@font-face\s*\{([^{}]*)\}/gi;
const FONT_FAMILY_DECLARATIONS_PATTERN = /font-family\s*:\s*([^;{}]+)/gi;
const FONT_WEIGHT_DECLARATION_PATTERN = /font-weight\s*:\s*([^;{}]+)/i;
const FONT_STYLE_DECLARATION_PATTERN = /font-style\s*:\s*([^;{}]+)/i;
const ICON_SIZE_SEPARATOR_PATTERN = /x/i;
const LOGO_WORD_PATTERN = /\blogos?\b/iu;
const ABOUT_US_SENTENCE_PATTERN = /about\s+us[\s:]+([^.]+\.)/i;
const WHO_WE_ARE_SENTENCE_PATTERN = /who\s+we\s+are[\s:]+([^.]+\.)/i;
const OUR_MISSION_SENTENCE_PATTERN = /our\s+mission[\s:]+([^.]+\.)/i;
const WE_ARE_SENTENCE_PATTERN = /we\s+are\s+([^.]+\.)/i;

const MAX_IMAGE_CANDIDATES = 12;
const MAX_FONT_CANDIDATES = 8;
const THIRD_PARTY_SECTION =
  /\b(?:clients?|customers?|partners?|providers?|trusted|logo-wall|testimonials?|quotes?|case-stud(?:y|ies)|as-seen|press)\b|\blogos\b/iu;
// A heading is prose, so it needs a phrase that names someone else's mark. A
// bare word such as "quotes", "providers" or "press" also appears in a brand's
// own hero copy ("Get quotes in minutes").
const THIRD_PARTY_HEADING =
  /\b(?:trusted by|loved by|used by|our (?:clients|customers|partners)|as seen (?:in|on)|featured (?:in|on)|in the press|testimonials?|case stud(?:y|ies)|what (?:our )?(?:clients|customers) say)\b/iu;
// A wrapper that holds this many headings spans several sections, so one
// section's heading says nothing about the image under another.
const MAX_SECTION_HEADINGS = 2;
const THIRD_PARTY_ASSET_PATH =
  /\/(?:(?:[a-z0-9]+[-_])*(?:clients?|customers?|partners?)(?:[-_]logos?)?|trusted)(?:\/|$)/u;
const LOGO_DIRECTORY_PATH = /\/(?:[a-z0-9]+[-_])*logos(?:\/|$)/u;

@Injectable()
export class BrandWebsiteParserService {
  parseHtml(
    html: string,
    sourceUrl: string,
    stylesheets: WebsiteStylesheetEvidence[] = [],
  ): WebsiteScrapingResult {
    return this.extractFromDom(cheerio.load(html), sourceUrl, stylesheets);
  }

  /**
   * Extract all brand data from parsed HTML DOM
   */
  private extractFromDom(
    $: cheerio.CheerioAPI,
    sourceUrl: string,
    stylesheets: WebsiteStylesheetEvidence[],
  ): WebsiteScrapingResult {
    const title = $('title').first().text().trim() || undefined;
    const description =
      $('meta[name="description"]').attr('content')?.trim() || undefined;
    const ogTitle =
      $('meta[property="og:title"]').attr('content')?.trim() || undefined;
    const ogDescription =
      $('meta[property="og:description"]').attr('content')?.trim() || undefined;
    const ogImageRaw =
      $('meta[property="og:image"]').attr('content')?.trim() ||
      $(
        'meta[name="twitter:image"], meta[property="twitter:image"], meta[name="twitter:image:src"]',
      )
        .first()
        .attr('content')
        ?.trim() ||
      undefined;
    const ogImage =
      ogImageRaw && !this.isThirdPartyAssetUrl(ogImageRaw)
        ? upgradeSameHostHttp(ogImageRaw, sourceUrl)
        : undefined;
    const ogImageType =
      $('meta[property="og:image:type"]').attr('content')?.trim() || undefined;
    const favicon =
      $('link[rel="icon"]').attr('href')?.trim() ||
      $('link[rel="shortcut icon"]').attr('href')?.trim() ||
      undefined;
    const canonical =
      $('link[rel="canonical"]').attr('href')?.trim() || undefined;

    const allLinks: string[] = [];
    $('a[href]').each((_i, el) => {
      const href = $(el).attr('href');
      if (href) {
        allLinks.push(href);
      }
    });
    const socialLinks = this.extractSocialLinks(allLinks);

    // Extract colors from theme-color meta, <style> tags, inline styles
    const colors = this.extractColorsFromDom($, stylesheets);
    const { fonts, fontDetails, evidence, diagnostics } =
      this.extractFontsFromDom($, sourceUrl, stylesheets);

    const headings = this.extractHeadingsFromDom($);

    // Extract body text for about/value prop extraction
    const bodyText = $('body')
      .text()
      .replace(WHITESPACE_RUNS_PATTERN, ' ')
      .trim();

    const valuePropositions = this.extractValuePropositions(bodyText);
    // The company's own one-line statement of what it is for: its about
    // copy, else its structured-data description, else an Open Graph
    // description that says something other than the meta description.
    const aboutText =
      this.extractAboutText(bodyText) ??
      this.extractStructuredDescription($) ??
      (ogDescription && ogDescription !== description
        ? ogDescription
        : undefined);

    const icons = this.extractIconsFromDom($, sourceUrl);
    // On a social profile page `og:image` is the profile picture: it is the
    // brand's logo, never a banner.
    const isProfilePage = this.isSocialProfileUrl(sourceUrl);
    const pageLogoUrl =
      this.extractLogoFromDom($, sourceUrl) ??
      (isProfilePage ? ogImage : undefined);
    const logoUrl = pageLogoUrl ?? icons[0]?.url;
    const images = this.extractImagesFromDom($, sourceUrl);
    const bannerUrl = this.extractBannerFromDom(
      $,
      sourceUrl,
      isProfilePage ? undefined : ogImage,
    );

    return {
      aboutText,
      bannerUrl,
      canonical,
      colors,
      description,
      favicon,
      fonts,
      fontDetails,
      evidence,
      diagnostics,
      headings,
      heroText: headings[0],
      icons,
      images,
      isLogoFromIcon: !pageLogoUrl && Boolean(logoUrl),
      isShopify: isShopifyStorefront($),
      logoUrl,
      ogDescription,
      ogImage,
      ogImageType,
      ogTitle,
      paragraphs: [],
      scrapedAt: new Date(),
      socialLinks,
      sourceUrl,
      supportingPageUrls: pickSupportingPageUrls(allLinks, sourceUrl),
      title,
      valuePropositions,
    };
  }

  /**
   * Extract brand data from scraped website content
   */
  extractBrandData(
    scrapedContent: WebsiteScrapingResult,
    sourceUrl: string,
  ): IScrapedBrandData {
    const companyName = this.extractCompanyName(
      scrapedContent.title,
      scrapedContent.ogTitle,
    );

    const valuePropositions =
      scrapedContent.valuePropositions.length > 0
        ? scrapedContent.valuePropositions
        : scrapedContent.headings
            .filter((heading) => !isBrandKitGuidanceNoise(heading))
            .slice(0, 5);

    return {
      aboutText: scrapedContent.aboutText,
      bannerUrl: scrapedContent.bannerUrl,
      companyName,
      description: scrapedContent.description || scrapedContent.ogDescription,
      fontCandidates: scrapedContent.fonts,
      fontFamily: scrapedContent.fonts[0],
      heroText: scrapedContent.heroText,
      logoCandidates: this.dedupeImageCandidates([
        ...(scrapedContent.logoUrl ? [{ url: scrapedContent.logoUrl }] : []),
        ...scrapedContent.icons,
      ]),
      logoSource: scrapedContent.isLogoFromIcon ? 'icon' : 'page',
      logoUrl: scrapedContent.logoUrl,
      metaDescription: scrapedContent.description,
      ogImage: scrapedContent.ogImage,
      ogImageType: scrapedContent.ogImageType,
      primaryColor: scrapedContent.colors.primary,
      referenceImageUrls: scrapedContent.images
        .map((image) => image.src)
        .filter(
          (src, index, all) =>
            src !== scrapedContent.logoUrl && all.indexOf(src) === index,
        )
        .slice(0, MAX_IMAGE_CANDIDATES),
      scrapedAt: scrapedContent.scrapedAt,
      secondaryColor: scrapedContent.colors.secondary,
      socialLinks: scrapedContent.socialLinks,
      sourceUrl,
      tagline: scrapedContent.heroText || scrapedContent.ogTitle,
      valuePropositions,
    };
  }

  /**
   * Extract company name from title
   */
  extractCompanyName(title?: string, ogTitle?: string): string | undefined {
    const source = title || ogTitle;
    if (!source) {
      return undefined;
    }

    const separators = [' | ', ' - ', ' – ', ' — '];
    for (const sep of separators) {
      if (source.includes(sep)) {
        return source.split(sep)[0].trim();
      }
    }

    return source.trim();
  }

  /**
   * Extract social media links from page links
   */
  private extractSocialLinks(
    links: string[],
  ): WebsiteScrapingResult['socialLinks'] {
    const result: WebsiteScrapingResult['socialLinks'] = {};

    for (const link of links) {
      let url: URL;
      try {
        url = new URL(link, 'https://relative-link.invalid');
      } catch {
        continue;
      }
      if (!['http:', 'https:'].includes(url.protocol)) {
        continue;
      }

      const hostname = url.hostname.toLowerCase();
      for (const [platform, hosts] of Object.entries(BRAND_SOCIAL_HOSTS)) {
        const isSocialHost = hosts.some(
          (host) => hostname === host || hostname.endsWith(`.${host}`),
        );
        if (isSocialHost && !result[platform as keyof typeof result]) {
          result[platform as keyof typeof result] = link;
        }
      }
    }

    return result;
  }

  /**
   * Extract colors from DOM: theme-color meta, <style> tags, inline styles
   */
  private extractColorsFromDom(
    $: cheerio.CheerioAPI,
    stylesheets: WebsiteStylesheetEvidence[],
  ): WebsiteScrapingResult['colors'] {
    const colorCounts = new Map<string, number>();

    const addColor = (color: string, weight = 1): void => {
      const normalized = color.toLowerCase().trim();
      if (
        ['#000', '#000000', '#fff', '#ffffff', 'transparent', '#0000'].includes(
          normalized,
        )
      ) {
        return;
      }
      colorCounts.set(normalized, (colorCounts.get(normalized) || 0) + weight);
    };

    // Theme-color meta tag (high weight)
    const themeColor = $('meta[name="theme-color"]').attr('content')?.trim();
    if (themeColor) {
      addColor(themeColor, 5);
    }

    // msapplication-TileColor
    const tileColor = $('meta[name="msapplication-TileColor"]')
      .attr('content')
      ?.trim();
    if (tileColor) {
      addColor(tileColor, 3);
    }

    // Extract from <style> tags and inline style attributes
    const cssText: string[] = [];
    $('style').each((_i, el) => {
      cssText.push($(el).text());
    });
    $('[style]').each((_i, el) => {
      const style = $(el).attr('style');
      if (style) {
        cssText.push(style);
      }
    });

    cssText.push(...stylesheets.map(({ cssText }) => cssText));
    const allCss = cssText.join(' ');

    // Extract hex colors
    const hexMatches = allCss.match(HEX_COLORS_PATTERN);
    if (hexMatches) {
      for (const hex of hexMatches) {
        addColor(hex);
      }
    }

    // Extract rgb/rgba colors
    const rgbMatches = allCss.match(RGB_COLORS_PATTERN);
    if (rgbMatches) {
      for (const rgb of rgbMatches) {
        addColor(rgb);
      }
    }

    // Sort by frequency
    const sorted = Array.from(colorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([color]) => color);

    // The colours the site names as its own beat the ones it merely uses a
    // lot: a Tailwind site repeats its slate and blue defaults far more often
    // than its brand colour.
    const declared = this.extractDeclaredBrandColors(allCss);
    const primary = declared.primary ?? sorted[0];
    const secondary =
      declared.secondary ??
      sorted.find((color) => color !== primary && this.isBrandColor(color)) ??
      sorted.find((color) => color !== primary);
    const accent = [
      ...declared.accents,
      ...sorted.filter((color) => this.isBrandColor(color)),
      ...sorted,
    ].filter(
      (color, index, all) =>
        color !== primary &&
        color !== secondary &&
        all.indexOf(color) === index,
    );

    return {
      accent: accent.slice(0, 4),
      background: undefined,
      primary,
      secondary,
    };
  }

  /**
   * Brand colours from the site's own CSS custom properties (`--primary`,
   * `--brand`, `--accent`, `--secondary`). The first declaration of a name
   * wins: it is the `:root` value, ahead of a dark-mode override.
   */
  private extractDeclaredBrandColors(css: string): {
    accents: string[];
    primary?: string;
    secondary?: string;
  } {
    const tokens = new Map<string, string>();
    for (const match of css.matchAll(BRAND_TOKEN_DECLARATION_PATTERN)) {
      const name = match[1].toLowerCase();
      const color = match[2].toLowerCase().replace(WHITESPACE_RUNS_PATTERN, '');
      if (!tokens.has(name)) tokens.set(name, this.expandShortHex(color));
    }
    // A bare `--accent` is what the site's components use; `--color-accent`
    // is usually the framework theme default it overrides, so it ranks last.
    const named = (pattern: RegExp): string[] =>
      [...tokens]
        .filter(([name]) => pattern.test(name))
        .sort(
          ([a], [b]) =>
            Number(a.startsWith('color-')) - Number(b.startsWith('color-')),
        )
        .map(([, c]) => c);
    const primary = named(PRIMARY_TOKEN_PATTERN)[0];
    const others = named(ACCENT_TOKEN_PATTERN).filter(
      (color) => color !== primary,
    );
    // An accent is the colour that stands out: prefer a saturated one over
    // the grey a design system often assigns to `--secondary`.
    const secondary =
      others.find((color) => this.isBrandColor(color)) ?? others[0];
    return {
      accents: others.filter((color) => color !== secondary),
      primary,
      secondary,
    };
  }

  private expandShortHex(color: string): string {
    return SHORT_HEX_PATTERN.test(color)
      ? `#${[...color.slice(1)].map((c) => c + c).join('')}`
      : color;
  }

  /** Not a grey, not near-white and not near-black: a colour someone chose. */
  private isBrandColor(color: string): boolean {
    const channels = this.readRgbChannels(color);
    if (!channels) return false;
    const [r, g, b] = channels.map((channel) => channel / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lightness = (max + min) / 2;
    if (lightness < MIN_BRAND_COLOR_LIGHTNESS) return false;
    if (lightness > MAX_BRAND_COLOR_LIGHTNESS) return false;
    const delta = max - min;
    if (delta === 0) return false;
    const saturation = delta / (1 - Math.abs(2 * lightness - 1));
    return saturation >= MIN_BRAND_COLOR_SATURATION;
  }

  private readRgbChannels(color: string): [number, number, number] | undefined {
    if (color.startsWith('#')) {
      const hex = this.expandShortHex(color);
      if (hex.length !== 7) return undefined;
      return [
        Number.parseInt(hex.slice(1, 3), 16),
        Number.parseInt(hex.slice(3, 5), 16),
        Number.parseInt(hex.slice(5, 7), 16),
      ];
    }
    const channels = color.match(RGB_CHANNELS_PATTERN)?.map(Number);
    return channels && channels.length >= 3
      ? [channels[0], channels[1], channels[2]]
      : undefined;
  }

  /** Provenance is separate from the URL used for guarded fetching. */
  sanitizeProvenanceUrl(value: string): string | undefined {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) return undefined;
      url.username = '';
      url.password = '';
      url.hash = '';
      for (const key of [...url.searchParams.keys()]) {
        if (SENSITIVE_QUERY_PARAM_PATTERN.test(key))
          url.searchParams.delete(key);
      }
      if (
        [...url.searchParams.keys()].some((key) =>
          SIGNED_URL_PARAM_PREFIX_PATTERN.test(key),
        )
      )
        return undefined;
      return url.href;
    } catch {
      return undefined;
    }
  }

  extractStylesheetUrls(html: string, sourceUrl: string): string[] {
    const $ = cheerio.load(html);
    const urls: string[] = [];
    $('link[rel][href]').each((_i, el) => {
      if (
        $(el).attr('disabled') !== undefined ||
        !($(el).attr('rel') ?? '')
          .toLowerCase()
          .split(WHITESPACE_RUN_PATTERN)
          .includes('stylesheet')
      )
        return;
      try {
        const url = new URL($(el).attr('href') ?? '', sourceUrl);
        if (
          !['http:', 'https:'].includes(url.protocol) ||
          url.username ||
          url.password
        )
          return;
        url.hash = '';
        if (!urls.includes(url.href)) urls.push(url.href);
      } catch {
        /* Malformed links cannot be fetched. */
      }
    });
    return urls;
  }

  private extractFontsFromDom(
    $: cheerio.CheerioAPI,
    sourceUrl: string,
    stylesheets: WebsiteStylesheetEvidence[],
  ): Pick<
    Required<WebsiteScrapingResult>,
    'fonts' | 'fontDetails' | 'evidence' | 'diagnostics'
  > {
    const fonts: string[] = [];
    const fontDetails: NonNullable<WebsiteScrapingResult['fontDetails']> = [];
    const evidence: IBrandKitSourceEvidence[] = [
      {
        sourceType: 'website',
        label: 'Website page',
        url: this.sanitizeProvenanceUrl(sourceUrl),
      },
    ];
    const diagnostics: IBrandKitDiagnostic[] = [];
    const seenDetails = new Set<string>();
    const warn = (code: string, message: string): void => {
      if (!diagnostics.some((item) => item.code === `brand_scrape.${code}`))
        diagnostics.push({
          code: `brand_scrape.${code}`,
          severity: 'warning',
          message,
        });
    };
    const addFont = (
      value: string,
      url: string,
      excerpt: string,
      weight?: string,
      style?: string,
    ): void => {
      if (SYSTEM_FONT_STACK_PATTERN.test(value.trim())) return;
      for (const part of value.split(',')) {
        const raw = part.trim();
        if (raw.includes('\\') || CSS_INJECTION_CHARS_PATTERN.test(raw)) {
          warn(
            'font_syntax_unsupported',
            'Unsupported font declaration omitted.',
          );
          continue;
        }
        const family = raw.replace(QUOTED_VALUE_PATTERN, '$2').trim();
        if (!family || GENERIC_FONT_FAMILY_PATTERN.test(family)) continue;
        if (
          family.length > 512 ||
          FONT_NAME_UNSAFE_CHARS_PATTERN.test(family)
        ) {
          warn(
            'font_syntax_unsupported',
            'Unsupported font declaration omitted.',
          );
          continue;
        }
        if (!fonts.includes(family)) {
          if (fonts.length < MAX_FONT_CANDIDATES) fonts.push(family);
          else warn('font_candidate_limit', 'Font candidate limit reached.');
        }
        const safeUrl = this.sanitizeProvenanceUrl(url);
        const key = JSON.stringify([family, safeUrl, weight, style]);
        if (seenDetails.has(key)) continue;
        seenDetails.add(key);
        if (fontDetails.length >= 16) {
          warn('font_candidate_limit', 'Font candidate limit reached.');
          continue;
        }
        fontDetails.push({
          family,
          sourceUrl: safeUrl ?? '',
          weight,
          style,
          availability: 'unknown',
        });
        evidence.push({
          sourceType: 'website',
          label:
            url === sourceUrl
              ? 'Website font declaration'
              : 'Stylesheet font declaration',
          url: safeUrl,
          excerpt: excerpt.slice(0, 4000),
        });
      }
    };
    $('link[href*="fonts.googleapis.com"]').each((_i, el) => {
      try {
        const href = new URL($(el).attr('href') ?? '', sourceUrl);
        if (href.hostname !== 'fonts.googleapis.com') return;
        for (const family of href.searchParams.getAll('family')) {
          for (const entry of family.split('|'))
            addFont(
              entry.split(':')[0] ?? '',
              href.href,
              'Font stylesheet family parameter',
            );
        }
      } catch {
        /* Inline declarations still apply. */
      }
    });
    const sources: WebsiteStylesheetEvidence[] = [];
    $('style').each((_i, el) => {
      sources.push({ url: sourceUrl, cssText: $(el).text() });
    });
    $('[style]').each((_i, el) => {
      sources.push({ url: sourceUrl, cssText: $(el).attr('style') ?? '' });
    });
    sources.push(...stylesheets);
    for (const source of sources) {
      const css = source.cssText.replace(BLOCK_COMMENTS_PATTERN, '');
      const faces = [...css.matchAll(FONT_FACE_RULES_PATTERN)];
      for (const match of css.matchAll(FONT_FAMILY_DECLARATIONS_PATTERN)) {
        const face = faces.find(
          (block) =>
            (match.index ?? 0) >= (block.index ?? 0) &&
            (match.index ?? 0) < (block.index ?? 0) + block[0].length,
        );
        const weight = face?.[1]
          .match(FONT_WEIGHT_DECLARATION_PATTERN)?.[1]
          .trim();
        const style = face?.[1]
          .match(FONT_STYLE_DECLARATION_PATTERN)?.[1]
          .trim();
        addFont(match[1], source.url, match[0], weight, style);
      }
    }
    if (fontDetails.length)
      warn(
        'font_availability_unknown',
        'Discovered font families have unknown runtime availability.',
      );
    warn(
      'css_cascade_unverified',
      'Declarations are candidates; the rendered CSS cascade is unverified.',
    );
    return { fonts, fontDetails, evidence, diagnostics };
  }

  /**
   * Extract headings from DOM
   */
  private extractHeadingsFromDom($: cheerio.CheerioAPI): string[] {
    const headings: string[] = [];

    $('h1, h2').each((_i, el) => {
      const text = $(el).text().trim();
      if (text.length > 3 && text.length < 200) {
        headings.push(text);
      }
    });

    return [...new Set(headings)].slice(0, 10);
  }

  /** `description` of an Organization, WebSite or software entry in JSON-LD. */
  private extractStructuredDescription(
    $: cheerio.CheerioAPI,
  ): string | undefined {
    for (const element of $('script[type="application/ld+json"]').toArray()) {
      try {
        const parsed: unknown = JSON.parse($(element).text());
        const entries = Array.isArray(parsed) ? parsed : [parsed];
        for (const entry of entries.flatMap((item) =>
          item && typeof item === 'object' && '@graph' in item
            ? (item as { '@graph': unknown[] })['@graph']
            : [item],
        )) {
          if (!entry || typeof entry !== 'object') continue;
          const { description } = entry as { description?: unknown };
          if (typeof description === 'string' && description.trim()) {
            return description.replace(WHITESPACE_RUNS_PATTERN, ' ').trim();
          }
        }
      } catch {
        // Malformed structured data is skipped; the page text still applies.
      }
    }
    return undefined;
  }

  /**
   * Extract logo URL from DOM
   */
  extractLogoFromDom(
    $: cheerio.CheerioAPI,
    sourceUrl: string,
  ): string | undefined {
    // Check for common logo patterns
    const logoSelectors = [
      'img[class*="logo"]',
      'img[id*="logo"]',
      'img[alt*="logo"]',
      'a[class*="logo"] img',
      '.logo img',
      '#logo img',
      // The link home in the site chrome is where a brand puts its mark.
      'nav a[href="/"] img',
      'header a[href="/"] img',
      // Any other first image of a header is only a logo if it looks like
      // one: on many sites it is the hero poster.
      'header img:first-of-type',
    ];

    for (const selector of logoSelectors) {
      const isWeak = selector === 'header img:first-of-type';
      const owned = this.firstOwnedImage(
        $,
        selector,
        sourceUrl,
        isWeak ? (url, node) => this.looksLikeLogo($, node, url) : undefined,
      );
      if (owned) {
        return owned;
      }
    }

    // Check for apple-touch-icon as fallback
    const touchIcon = $('link[rel="apple-touch-icon"]').attr('href');
    if (touchIcon) {
      return this.resolveUrl(touchIcon, sourceUrl);
    }

    return undefined;
  }

  /**
   * Touch icons first (large, opaque, square), then declared favicons by
   * their largest `sizes` entry. The brand-kit importer rejects formats it
   * cannot store (ico, svg), so callers simply try these in order. The
   * declared `type` travels along because generated icons (`/apple-icon?…`)
   * carry no extension.
   */
  private extractIconsFromDom(
    $: cheerio.CheerioAPI,
    sourceUrl: string,
  ): IScrapedImageCandidate[] {
    const touchIcons: IScrapedImageCandidate[] = [];
    const favicons: Array<{ icon: IScrapedImageCandidate; size: number }> = [];

    $('link[rel][href]').each((_i, el) => {
      const rel = ($(el).attr('rel') ?? '')
        .toLowerCase()
        .split(WHITESPACE_RUN_PATTERN);
      const href = $(el).attr('href')?.trim();
      if (!href || href.startsWith('data:')) {
        return;
      }

      const declaredType = $(el).attr('type')?.trim().toLowerCase();
      const icon: IScrapedImageCandidate = {
        url: this.resolveUrl(href, sourceUrl),
        ...(declaredType?.startsWith('image/')
          ? { mimeType: declaredType }
          : {}),
      };
      if (
        rel.includes('apple-touch-icon') ||
        rel.includes('apple-touch-icon-precomposed')
      ) {
        touchIcons.push(icon);
      } else if (rel.includes('icon')) {
        favicons.push({ icon, size: this.readIconSize($(el).attr('sizes')) });
      }
    });

    favicons.sort((a, b) => b.size - a.size);

    return this.dedupeImageCandidates([
      ...touchIcons,
      ...favicons.map(({ icon }) => icon),
    ]);
  }

  private dedupeImageCandidates(
    candidates: IScrapedImageCandidate[],
  ): IScrapedImageCandidate[] {
    const seen = new Set<string>();

    return candidates.filter(({ url }) => {
      if (seen.has(url)) {
        return false;
      }
      seen.add(url);
      return true;
    });
  }

  private readIconSize(sizes: string | undefined): number {
    return Math.max(
      0,
      ...(sizes ?? '')
        .split(WHITESPACE_RUN_PATTERN)
        .map((size) =>
          Number.parseInt(size.split(ICON_SIZE_SEPARATOR_PATTERN)[0] ?? '', 10),
        )
        .filter((size) => Number.isFinite(size)),
    );
  }

  private extractImagesFromDom(
    $: cheerio.CheerioAPI,
    sourceUrl: string,
  ): WebsiteScrapingResult['images'] {
    const images: WebsiteScrapingResult['images'] = [];
    const seen = new Set<string>();

    const addImage = (
      src: string | undefined,
      alt?: string,
      isSrcSet = false,
    ): void => {
      if (!src || src.startsWith('data:')) {
        return;
      }

      // Only treat the value as a srcset (comma-separated candidate list) when
      // it actually came from a srcset attribute. Plain src/data-src URLs can
      // legitimately contain commas (e.g. CDN transform params) and must not be
      // truncated at the first comma.
      const candidate = isSrcSet ? this.extractSrcFromSrcSet(src) : src;
      const resolved = this.resolveUrl(candidate, sourceUrl);
      if (!resolved || seen.has(resolved)) {
        return;
      }

      seen.add(resolved);
      images.push({
        alt: alt?.trim() || undefined,
        src: resolved,
      });
    };

    $('meta[property="og:image"], meta[name="twitter:image"]').each(
      (_i, el) => {
        const content = $(el).attr('content');
        if (content && this.isThirdPartyAssetUrl(content)) {
          return;
        }
        addImage(content, 'Social preview image');
      },
    );

    $('img[src], img[data-src], img[srcset], img[data-srcset]').each(
      (_i, el) => {
        if (this.isThirdPartyMark($, el) || isLogoImage($, el)) {
          return;
        }
        const source = readImageSource($, el);
        if (source) {
          addImage(source.value, $(el).attr('alt'), source.isSrcSet);
        }
      },
    );

    return images.slice(0, MAX_IMAGE_CANDIDATES);
  }

  /** True when `url` is a profile on a social network rather than a brand site. */
  isSocialProfileUrl(url: string): boolean {
    try {
      const hostname = new URL(url).hostname.toLowerCase();

      return Object.values(BRAND_SOCIAL_HOSTS).some((hosts) =>
        hosts.some(
          (host) => hostname === host || hostname.endsWith(`.${host}`),
        ),
      );
    } catch {
      return false;
    }
  }

  private extractBannerFromDom(
    $: cheerio.CheerioAPI,
    sourceUrl: string,
    ogImage: string | undefined,
  ): string | undefined {
    const bannerSelectors = [
      'img[class*="hero"]',
      'img[class*="banner"]',
      'img[id*="hero"]',
      'img[id*="banner"]',
      '[class*="hero"] img',
      '[class*="banner"] img',
    ];

    for (const selector of bannerSelectors) {
      const owned = this.firstOwnedImage($, selector, sourceUrl);
      if (owned) {
        return owned;
      }
    }

    if (ogImage && !this.isThirdPartyAssetUrl(ogImage)) {
      return this.resolveUrl(ogImage, sourceUrl);
    }

    return undefined;
  }

  private firstOwnedImage(
    $: cheerio.CheerioAPI,
    selector: string,
    sourceUrl: string,
    accepts?: (url: string, node: ParsedDomNode) => boolean,
  ): string | undefined {
    for (const element of $(selector).toArray()) {
      if (this.isThirdPartyMark($, element)) {
        continue;
      }
      const source = readImageSource($, element);
      if (source) {
        const url = this.resolveUrl(
          source.isSrcSet
            ? this.extractSrcFromSrcSet(source.value)
            : source.value,
          sourceUrl,
        );
        if (accepts && !accepts(url, element)) continue;
        return url;
      }
    }
    return undefined;
  }

  /**
   * Whether an image picked only for sitting in a header is plausibly the
   * brand mark: small, and not a poster, product shot or banner. Unwraps a
   * `next/image` style URL, whose real file name is in its `url` parameter.
   */
  private looksLikeLogo(
    $: cheerio.CheerioAPI,
    node: ParsedDomNode,
    url: string,
  ): boolean {
    const element = $(node);
    for (const attribute of ['width', 'height']) {
      const declared = Number.parseInt(element.attr(attribute) ?? '', 10);
      if (declared > MAX_LOGO_DECLARED_DIMENSION) return false;
    }
    try {
      const parsed = new URL(url);
      const requestedWidth = Number.parseInt(
        parsed.searchParams.get('w') ?? '',
        10,
      );
      if (requestedWidth > MAX_LOGO_REQUESTED_WIDTH) return false;
      const target = parsed.searchParams.get('url') ?? parsed.pathname;
      const fileName = target.slice(target.lastIndexOf('/') + 1);
      if (NON_LOGO_FILE_PATTERN.test(fileName)) return false;
      return !NON_LOGO_FILE_PATTERN.test(
        [element.attr('class'), element.attr('id'), element.attr('alt')]
          .filter(Boolean)
          .join(' '),
      );
    } catch {
      return false;
    }
  }

  private isThirdPartyAssetUrl(url: string): boolean {
    try {
      return THIRD_PARTY_ASSET_PATH.test(
        new URL(url, 'https://brand.example').pathname.toLowerCase(),
      );
    } catch {
      return false;
    }
  }

  private isThirdPartyMark(
    $: cheerio.CheerioAPI,
    node: ParsedDomNode,
  ): boolean {
    if (node.type !== 'tag') return false;
    if (
      [node, ...$(node).parents().toArray()].some((ancestor) =>
        this.ancestorMarksThirdParty($, ancestor),
      )
    ) {
      return true;
    }
    const src = readImageSource($, node)?.value ?? '';
    if (!src) return false;
    if (this.isThirdPartyAssetUrl(src)) return true;
    return this.isLogoDirectoryUrl(src) && !this.isSiteChromeImage($, node);
  }

  private isSiteChromeImage(
    $: cheerio.CheerioAPI,
    node: ParsedDomNode,
  ): boolean {
    return $(node)
      .parents()
      .toArray()
      .some((ancestor) => {
        if (ancestor.type !== 'tag') return false;
        return (
          ancestor.name === 'header' ||
          ancestor.name === 'nav' ||
          $(ancestor).attr('role') === 'banner'
        );
      });
  }

  private isLogoDirectoryUrl(url: string): boolean {
    try {
      return LOGO_DIRECTORY_PATH.test(
        new URL(url, 'https://brand.example').pathname.toLowerCase(),
      );
    } catch {
      return false;
    }
  }

  private ancestorMarksThirdParty(
    $: cheerio.CheerioAPI,
    node: ParsedDomNode,
  ): boolean {
    if (node.type !== 'tag' || node.name === 'body' || node.name === 'html') {
      return false;
    }
    const element = $(node);
    const descriptor = [
      element.attr('class'),
      element.attr('id'),
      element.attr('aria-label'),
    ]
      .filter((value): value is string => Boolean(value))
      .join(' ');
    const headings = element.find('h1, h2, h3').toArray();
    const heading =
      headings.length <= MAX_SECTION_HEADINGS
        ? (headings
            .map((headingNode) => $(headingNode).text())
            .find((text) => THIRD_PARTY_HEADING.test(text)) ?? '')
        : '';
    if (THIRD_PARTY_SECTION.test(descriptor) || heading) return true;
    return (
      element.find('img').length >= 4 && LOGO_WORD_PATTERN.test(descriptor)
    );
  }

  private extractSrcFromSrcSet(value: string): string {
    return (
      value.split(',')[0]?.trim().split(WHITESPACE_RUN_PATTERN)[0] ?? value
    );
  }

  /**
   * Resolve a potentially relative URL against a base URL
   */
  private resolveUrl(href: string, base: string): string {
    try {
      return upgradeSameHostHttp(new URL(href, base).href, base);
    } catch {
      return href;
    }
  }

  assertHtmlResponse(response: Response): void {
    const contentType = response.headers.get('content-type');
    if (
      contentType &&
      !contentType.includes('text/html') &&
      !contentType.includes('application/xhtml+xml')
    ) {
      throw new BadRequestException(`Unsupported content type: ${contentType}`);
    }
  }

  /**
   * Extract value propositions from content
   */
  private extractValuePropositions(text: string): string[] {
    const propositions: string[] = [];

    const bulletPatterns = [
      /•\s*([^•\n]+)/g,
      /✓\s*([^✓\n]+)/g,
      /✔\s*([^✔\n]+)/g,
      /-\s*([A-Z][^-\n]+)/g,
    ];

    for (const pattern of bulletPatterns) {
      const matches = text.matchAll(pattern);
      for (const match of matches) {
        const proposition = match[1]?.trim();
        if (
          proposition &&
          proposition.length > 10 &&
          proposition.length < 200 &&
          !isBrandKitGuidanceNoise(proposition)
        ) {
          propositions.push(proposition);
        }
      }
    }

    return [...new Set(propositions)].slice(0, 6);
  }

  /**
   * Extract about/description text
   */
  private extractAboutText(text: string): string | undefined {
    const aboutPatterns = [
      ABOUT_US_SENTENCE_PATTERN,
      WHO_WE_ARE_SENTENCE_PATTERN,
      OUR_MISSION_SENTENCE_PATTERN,
      WE_ARE_SENTENCE_PATTERN,
    ];

    for (const pattern of aboutPatterns) {
      const match = text.match(pattern);
      if (match?.[1] && match[1].length > 50) {
        return match[1].trim();
      }
    }

    return undefined;
  }
}
