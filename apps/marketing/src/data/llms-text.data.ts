import { SIGN_UP_OFFER, STARTER_PRICE } from '@data/app-links';
import { IS_YOUTUBE_OUTLIERS_PAUSED } from '@genfeedai/contracts';
/**
 * Content of the website's two LLM discovery files:
 * - `/llms.txt`      — compact index with links (spec: https://llmstxt.org),
 *   served by `app/llms.txt/route.ts`.
 * - `/llms-full.txt` — comprehensive inline content, served by
 *   `app/llms-full.txt/route.ts` so its model list comes from the live public
 *   catalog (the same registry read as `/models`), never a hand-kept key list.
 */

import { renderAgentConnectMarkdown } from '@data/agent-clients.data';
import {
  APP_PRODUCT_ACCESS_LABELS,
  appProducts,
} from '@data/app-products.data';
import { BEST_LISTS } from '@data/best-lists.data';
import { competitors } from '@data/competitors.data';
import { buildFaqCategories } from '@data/faq.data';
import { integrations } from '@data/integrations.data';
import {
  buildMcpChannelPage,
  MCP_CHANNEL_SLUGS,
} from '@data/mcp-channels.data';
import {
  MCP_SCHEDULE_DESCRIPTION,
  MCP_SCHEDULE_PATH,
} from '@data/mcp-schedule.data';
import type { ModelPrices } from '@data/model-prices';
import { getPresetPages } from '@data/presets.data';
import { products } from '@data/products.data';
import { useCases } from '@data/use-cases.data';
import { ModelCategory } from '@genfeedai/contracts';
import { PLAN_COPY, TEAM_SEAT_LIMIT, websitePlans } from '@genfeedai/pricing';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import type { PublicModelCatalogItem } from '@public/models/models-loader';
import { LOCALIZED_MARKETING_LOCALES } from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_PAGES,
  MARKETING_LOCALE_LABELS,
} from '@website-src/i18n/locale-pages';

const BASE_URL = 'https://genfeed.ai';
const PRICING_TIERS = `${PLAN_COPY.payg.name} (${PLAN_COPY.payg.monthlyPrice}), ${PLAN_COPY.creator.name} (${PLAN_COPY.creator.priceLabel}), ${PLAN_COPY.pro.name} (${PLAN_COPY.pro.priceLabel}), ${PLAN_COPY.team.name} (${PLAN_COPY.team.priceLabel}), ${PLAN_COPY.scale.name} (${PLAN_COPY.scale.priceLabel}), ${PLAN_COPY.enterprise.name} (custom)`;
const PRICING_SUMMARY = `${PRICING_TIERS}. ${SIGN_UP_OFFER}`;
const PUBLIC_MODELS_API_URL = 'https://api.genfeed.ai/v1/public/models';

const CATEGORY_LABELS: Record<string, string> = {
  [ModelCategory.IMAGE]: 'Image Generation',
  [ModelCategory.IMAGE_EDIT]: 'Image Editing',
  [ModelCategory.IMAGE_UPSCALE]: 'Image Upscaling',
  [ModelCategory.MUSIC]: 'Music Generation',
  [ModelCategory.TEXT]: 'Text & LLM',
  [ModelCategory.VIDEO]: 'Video Generation',
  [ModelCategory.VIDEO_EDIT]: 'Video Editing',
  [ModelCategory.VIDEO_UPSCALE]: 'Video Upscaling',
  [ModelCategory.VOICE]: 'Voice',
  [ModelCategory.AVATAR]: 'Avatar Video',
};

const CATEGORY_ORDER: readonly string[] = [
  ModelCategory.IMAGE,
  ModelCategory.VIDEO,
  ModelCategory.MUSIC,
  ModelCategory.VOICE,
  ModelCategory.AVATAR,
  ModelCategory.TEXT,
  ModelCategory.IMAGE_EDIT,
  ModelCategory.IMAGE_UPSCALE,
  ModelCategory.VIDEO_EDIT,
  ModelCategory.VIDEO_UPSCALE,
];

/**
 * Live public tools. The index and the homepage markdown both render this
 * list, so an agent that reads either file sees the same routes.
 */
export const FREE_PUBLIC_TOOLS = [
  {
    description:
      'Hub for the public tools below. Each one returns a result before signup.',
    path: '/tools',
    title: 'Free tools',
  },
  {
    description:
      'Find AI models for images, video, writing, voice, and music from the live catalog. No signup or API key.',
    path: '/tools/ai-model-selector',
    title: 'AI model selector',
  },
  {
    description:
      'Upload one video and turn it into a standard article, LinkedIn article, X article, or newsletter.',
    path: '/tools/youtube-long-form',
    title: 'Video to article and newsletter',
  },
  {
    description:
      'Upload a video, get a timestamped transcript, find three short-form clip opportunities, and render one preview free.',
    path: '/tools/youtube-clipper',
    title: 'Video to transcript and clips',
  },
  ...(IS_YOUTUBE_OUTLIERS_PAUSED
    ? []
    : [
        {
          description:
            "Paste a YouTube channel and see the videos that got 3x or more of that channel's usual views.",
          path: '/tools/youtube-outliers',
          title: 'YouTube outlier finder',
        },
      ]),
] as const;

function appendPublicSurfaces(lines: string[], isDetailed: boolean): void {
  lines.push('## Free tools');
  lines.push('');
  lines.push(
    'Public tools that return a result before signup. Each URL below is a live page.',
  );
  lines.push('');
  for (const tool of FREE_PUBLIC_TOOLS) {
    if (isDetailed) {
      lines.push(`### ${tool.title}`);
      lines.push('');
      lines.push(tool.description);
      lines.push('');
      lines.push(`URL: ${BASE_URL}${tool.path}`);
      lines.push('');
      continue;
    }
    lines.push(
      `- [${tool.title}](${BASE_URL}${tool.path}): ${tool.description}`,
    );
  }
  if (!isDetailed) lines.push('');

  const presetPages = getPresetPages();
  if (presetPages.length > 0) {
    lines.push('## Presets');
    lines.push('');
    lines.push(
      `Ready-made recipes for posts, ads and clips, each with a real example and the full prompt. The index is ${BASE_URL}/presets. Each URL below is a live page.`,
    );
    lines.push('');
    if (!isDetailed) {
      lines.push(
        `- [Genfeed presets](${BASE_URL}/presets): Index of the presets, grouped by what they make`,
      );
    }
    for (const page of presetPages) {
      if (isDetailed) {
        lines.push(`### ${page.label}`);
        lines.push('');
        lines.push(page.description);
        lines.push('');
        lines.push(`URL: ${BASE_URL}/presets/${page.slug}`);
        lines.push('');
        continue;
      }
      lines.push(
        `- [${page.label}](${BASE_URL}/presets/${page.slug}): ${page.description}`,
      );
    }
    if (!isDetailed) lines.push('');
  }

  lines.push('## Comparisons');
  lines.push('');
  lines.push(
    `Published comparisons between Genfeed and other content tools. The index is ${BASE_URL}/vs. Each URL below is a live page.`,
  );
  lines.push('');
  if (!isDetailed) {
    lines.push(
      `- [Genfeed vs alternatives](${BASE_URL}/vs): Index of the comparison pages`,
    );
  }
  for (const competitor of competitors) {
    if (isDetailed) {
      lines.push(`### Genfeed vs ${competitor.name}`);
      lines.push('');
      lines.push(competitor.tagline);
      lines.push('');
      lines.push(`Best fit for Genfeed: ${competitor.whenToUseGenFeed}`);
      lines.push('');
      lines.push(`URL: ${BASE_URL}/vs/${competitor.slug}`);
      lines.push('');
      continue;
    }
    lines.push(
      `- [Genfeed vs ${competitor.name}](${BASE_URL}/vs/${competitor.slug}): ${competitor.tagline}`,
    );
  }
  lines.push('');

  lines.push('## Guides');
  lines.push('');
  lines.push(
    `Best-of guides that group AI content tools by the job they do. The index is ${BASE_URL}/best. Each URL below is a live page.`,
  );
  lines.push('');
  if (!isDetailed) {
    lines.push(
      `- [Best AI content tools](${BASE_URL}/best): Index of the guides`,
    );
  }
  for (const list of BEST_LISTS) {
    if (isDetailed) {
      lines.push(`### ${list.heading}`);
      lines.push('');
      lines.push(list.description);
      lines.push('');
      lines.push(`URL: ${BASE_URL}/best/${list.slug}`);
      lines.push('');
      continue;
    }
    lines.push(
      `- [${list.heading}](${BASE_URL}/best/${list.slug}): ${list.description}`,
    );
  }
  lines.push('');
}

/** Compact tool and comparison links for `/llms.txt` and the homepage markdown. */
export function renderPublicSurfaceIndex(): string {
  const lines: string[] = [];
  appendPublicSurfaces(lines, false);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// llms.txt (index)
// ---------------------------------------------------------------------------

/** The translated pages, from the registry that routes them, one list per language. */
function appendTranslatedPages(lines: string[]): void {
  lines.push('## Other languages');
  lines.push('');
  for (const locale of LOCALIZED_MARKETING_LOCALES) {
    const pages = Object.entries(LOCALIZED_PAGES)
      .filter(([, page]) => page.locales.includes(locale))
      .map(([path, page]) => {
        const localized = path === '/' ? `/${locale}` : `/${locale}${path}`;
        return `[${page.title}](${BASE_URL}${localized})`;
      });
    if (pages.length > 0) {
      lines.push(
        `- ${MARKETING_LOCALE_LABELS[locale]} (${locale}): ${pages.join(', ')}`,
      );
    }
  }
  lines.push('');
}

export function buildLlmsIndex(): string {
  const lines: string[] = [];

  lines.push('# Genfeed.ai');
  lines.push('');
  lines.push(
    `> ${metadata.description} ${SIGN_UP_OFFER} Plans start at ${PLAN_COPY.creator.monthlyPrice}, or buy credits from $10.`,
  );
  lines.push('');

  lines.push('## When to use Genfeed');
  lines.push('');
  lines.push(
    'Use Genfeed for repeatable content workflows that connect research, AI generation, human review, scheduled publishing, and performance analytics. It is especially useful for multi-channel campaigns, media batches, repurposing source material, and agent-assisted operations with explicit approval boundaries.',
  );
  lines.push('');

  appendPublicSurfaces(lines, false);

  lines.push('## Developer resources');
  lines.push('');
  lines.push(
    '- [OpenAPI document](https://api.genfeed.ai/v1/openapi.json): Canonical typed REST API contract under `/v1`',
  );
  lines.push(
    `- [API catalog](${BASE_URL}/.well-known/api-catalog): REST and MCP discovery links`,
  );
  lines.push(
    '- [MCP server](https://mcp.genfeed.ai/mcp): Streamable HTTP tools and resources for agents',
  );
  lines.push(
    `- [Developer hub](${BASE_URL}/developers): Quick start for the REST API, the CLI and MCP, with the limits stated`,
  );
  lines.push(
    `- [Schedule social posts with MCP](${BASE_URL}${MCP_SCHEDULE_PATH}): ${MCP_SCHEDULE_DESCRIPTION}`,
  );
  for (const slug of MCP_CHANNEL_SLUGS) {
    const page = buildMcpChannelPage(slug);
    lines.push(
      `- [${page.name} MCP server](${BASE_URL}/mcp/${slug}): ${page.description}`,
    );
  }
  lines.push(
    `- [Agent authentication](${BASE_URL}/auth.md): Scoped API-key and OAuth instructions`,
  );
  lines.push(
    '- [Genfeed CLI](https://www.npmjs.com/package/@genfeedai/cli): Install with `npm install --global @genfeedai/cli` and run `genfeed --help`',
  );
  lines.push('');
  lines.push(
    renderAgentConnectMarkdown({
      includeManualKey: false,
      pricingSummary: PRICING_SUMMARY,
    }),
  );

  lines.push('## App products');
  lines.push('');
  lines.push(
    `- [All Genfeed products](${BASE_URL}/products): Index of every app in the workspace`,
  );
  for (const p of appProducts) {
    lines.push(`- [${p.name}](${BASE_URL}/products/${p.slug}): ${p.tagline}`);
  }
  lines.push('');

  lines.push('## Products');
  lines.push('');
  for (const p of products) {
    lines.push(`- [${p.name}](${BASE_URL}/${p.slug}): ${p.tagline}`);
  }
  lines.push('');

  lines.push('## Use Cases');
  lines.push('');
  for (const uc of useCases) {
    lines.push(
      `- [${uc.title}](${BASE_URL}/use-cases/${uc.slug}): ${uc.description}`,
    );
  }
  lines.push('');

  lines.push('## Integrations');
  lines.push('');
  for (const i of integrations) {
    lines.push(
      `- [${i.name}](${BASE_URL}/integrations/${i.slug}): ${i.tagline}`,
    );
  }
  lines.push('');

  lines.push('## Resources');
  lines.push('');
  lines.push(`- [Pricing](${BASE_URL}/pricing): ${PRICING_TIERS}`);
  lines.push(
    `- [Brand OS for experts](${BASE_URL}/experts): Turn interviews, talks, and call notes into a scored positioning system and a reviewable content plan, with publish approval on by default`,
  );
  lines.push(
    `- [FAQ](${BASE_URL}/faq): Frequently asked questions about the platform`,
  );
  lines.push(
    `- [Generative Engine Optimization](${BASE_URL}/articles): Create citation-ready long-form content with answer blocks, source attribution, and Article/FAQ/HowTo structured data`,
  );
  lines.push(
    '- [Documentation](https://docs.genfeed.ai): API references, integration guides, and tutorials',
  );
  lines.push('');

  appendTranslatedPages(lines);

  lines.push('## Optional');
  lines.push('');
  lines.push(`- [About](${BASE_URL}/about): Company mission and team`);
  lines.push(
    `- [Contact](${BASE_URL}/contact): Support, security, privacy, and sales`,
  );
  lines.push(
    `- [Articles](${BASE_URL}/articles): Public articles and updates. The site has no /blog path; this URL is the article index.`,
  );
  lines.push(`- [Privacy Policy](${BASE_URL}/privacy): Privacy policy`);
  lines.push(`- [Terms of Service](${BASE_URL}/terms): Terms of service`);
  lines.push(
    `- [llms-full.txt](${BASE_URL}/llms-full.txt): Comprehensive platform documentation for AI assistants`,
  );
  lines.push(
    `- [llms-articles.txt](${BASE_URL}/llms-articles.txt): Every public article with a link to its Markdown copy (add .md to an article URL, or send Accept: text/markdown)`,
  );
  lines.push('');

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// llms-full.txt (comprehensive)
// ---------------------------------------------------------------------------

/**
 * The models customers can use right now: exactly the live public catalog,
 * which leaves out inactive, legacy and unpriceable rows. `null` means the
 * catalog could not be read, so no list is printed rather than a stale one.
 */
function renderModelSection(
  models: readonly PublicModelCatalogItem[] | null,
): string[] {
  const s: string[] = ['## AI Models', ''];
  const groups = new Map<string, string[]>();
  for (const model of models ?? []) {
    if (!CATEGORY_LABELS[model.category]) continue;
    const labels = groups.get(model.category) ?? [];
    if (!labels.includes(model.label)) labels.push(model.label);
    groups.set(model.category, labels);
  }
  const count = [...groups.values()].reduce(
    (total, labels) => total + labels.length,
    0,
  );

  s.push(
    `Auto picks a model for the format, brief and budget of each job, and you can choose one yourself from the models your workspace enables. The live catalog is at ${BASE_URL}/models and ${PUBLIC_MODELS_API_URL}.`,
  );
  s.push('');
  if (count === 0) {
    s.push(
      'The model list is temporarily unavailable here; read the live catalog above.',
    );
    s.push('');
    return s;
  }
  s.push(`Genfeed currently offers ${count} AI models:`);
  s.push('');
  for (const category of CATEGORY_ORDER) {
    const labels = groups.get(category);
    if (!labels?.length) continue;
    s.push(`### ${CATEGORY_LABELS[category]}`);
    s.push('');
    for (const label of [...labels].sort((left, right) =>
      left.localeCompare(right),
    ))
      s.push(`- ${label}`);
    s.push('');
  }
  return s;
}

export function buildLlmsFull(
  models: readonly PublicModelCatalogItem[] | null,
  prices: ModelPrices,
): string {
  const s: string[] = [];

  s.push('# Genfeed.ai');
  s.push('');
  s.push(
    `> ${metadata.description} ${SIGN_UP_OFFER} Plans start at ${PLAN_COPY.creator.monthlyPrice}, or buy credits from $10.`,
  );
  s.push('');

  s.push('## Overview');
  s.push('');
  s.push(metadata.description);
  s.push('');
  s.push('Key capabilities:');
  s.push(
    '- **Your agent**: Connect Claude, ChatGPT, Codex, Cursor or any MCP client; the dashboard is where you review, publish and track',
  );
  s.push(
    '- **Generation**: Generate content with models from Google, OpenAI, Black Forest Labs, Kling, and more',
  );
  s.push(
    '- **Multi-platform publishing**: Review and publish to supported channels connected in Genfeed',
  );
  s.push(
    '- **Workflow automation**: Build reusable content pipelines with the visual workflow editor',
  );
  s.push(
    '- **Analytics**: Track results for connected channels with supported analytics',
  );
  s.push(
    '- **Generative Engine Optimization**: Make long-form content citation-ready for AI answer engines with direct answer blocks, source attribution, and Article/FAQ/HowTo structured data',
  );
  s.push('');
  s.push('---');
  s.push('');
  appendPublicSurfaces(s, true);
  s.push('---');
  s.push('');
  s.push(
    renderAgentConnectMarkdown({
      includeManualKey: true,
      pricingSummary: PRICING_SUMMARY,
    }),
  );
  s.push('---');
  s.push('');
  s.push('## App products');
  s.push('');
  s.push(`Index: ${BASE_URL}/products`);
  s.push('');

  for (const p of appProducts) {
    s.push(`### ${p.name}`);
    s.push('');
    s.push(p.definition);
    s.push('');
    s.push('Highlights:');
    for (const highlight of p.highlights) {
      s.push(`- ${highlight}`);
    }
    s.push('');
    s.push(`Outputs: ${p.outputs.map((output) => output.title).join(', ')}`);
    s.push('');
    s.push(`Access: ${APP_PRODUCT_ACCESS_LABELS[p.access]}`);
    s.push('');
    s.push(`URL: ${BASE_URL}/products/${p.slug}`);
    s.push('');
  }

  s.push('---');
  s.push('');
  s.push('## Products');
  s.push('');

  for (const p of products) {
    s.push(`### ${p.name}`);
    s.push('');
    s.push(`**${p.headline}**`);
    s.push('');
    s.push(p.description);
    s.push('');

    if (p.features.length > 0) {
      s.push('Features:');
      for (const f of p.features) {
        s.push(`- **${f.title}**: ${f.description}`);
      }
      s.push('');
    }

    s.push(`Target audience: ${p.targetAudience.join(', ')}`);
    s.push('');
    s.push(`Recommended plan: ${p.pricing.recommended}. ${p.pricing.why}`);
    if (p.status) {
      s.push(`Status: ${p.status}`);
    }
    s.push('');
    s.push(`URL: ${BASE_URL}/${p.slug}`);
    s.push('');
  }

  s.push('---');
  s.push('');
  s.push('## Pricing');
  s.push('');
  s.push(
    `Genfeed Cloud has no free tier: setting up your brand is free, and generating and publishing start with your first payment, the ${STARTER_PRICE} starter pack, credits from $10 or a plan. Credits buy the output you generate (1 credit = $0.01 at the pay-as-you-go rate). Subscriptions include monthly credits and higher API limits; ${PLAN_COPY.scale.name} credits are ${PLAN_COPY.scale.creditRateAdvantage} cheaper. API access is included on every plan. Brands and connected channels are unlimited. ${PLAN_COPY.payg.name}, ${PLAN_COPY.creator.name} and ${PLAN_COPY.pro.name} have one seat. ${PLAN_COPY.team.name} is ${PLAN_COPY.team.monthlyPrice} with ${TEAM_SEAT_LIMIT} seats. ${PLAN_COPY.scale.name} is ${PLAN_COPY.scale.monthlyPrice} with unlimited seats and a shared pool of ${PLAN_COPY.scale.includedCredits}. ${PLAN_COPY.enterprise.name} is custom.`,
  );
  s.push('');

  for (const plan of websitePlans) {
    const priceStr =
      plan.price === 0
        ? 'No subscription, pay-per-output credits from $10'
        : plan.price === null
          ? 'Contact Sales'
          : plan.includedCredits
            ? `$${plan.price.toLocaleString('en-US')}/month with ${plan.includedCredits.toLocaleString('en-US')} credits included`
            : `$${plan.price.toLocaleString('en-US')}/month`;

    s.push(`### ${plan.label}: ${priceStr}`);
    s.push('');
    s.push(plan.description);
    s.push('');
    if (plan.target) {
      s.push(`Best for: ${plan.target}`);
      s.push('');
    }

    if (plan.outputs) {
      const parts: string[] = [];
      if (plan.outputs.videoMinutes) {
        parts.push(`${plan.outputs.videoMinutes} min video/month`);
      }
      if (plan.outputs.images) {
        parts.push(
          `${plan.outputs.images.toLocaleString('en-US')} images/month`,
        );
      }
      if (plan.outputs.voiceMinutes) {
        parts.push(`${plan.outputs.voiceMinutes} min voice/month`);
      }
      s.push(`Monthly outputs: ${parts.join(', ')}`);
      s.push('');
    } else if (plan.type === 'enterprise') {
      s.push('Monthly outputs: Custom terms');
      s.push('');
    }

    s.push('Includes:');
    for (const f of plan.features) {
      s.push(`- ${f}`);
    }
    s.push('');
  }

  s.push('---');
  s.push('');
  s.push(...renderModelSection(models));

  s.push('---');
  s.push('');
  s.push('## Use Cases');
  s.push('');

  for (const uc of useCases) {
    s.push(`### ${uc.title}`);
    s.push('');
    s.push(`**${uc.headline}**`);
    s.push('');
    s.push(uc.description);
    s.push('');
    s.push(`Audience: ${uc.audience}`);
    s.push('');

    s.push('Pain points:');
    for (const pp of uc.painPoints) {
      s.push(`- ${pp}`);
    }
    s.push('');

    s.push('Solutions:');
    for (const sol of uc.solutions) {
      s.push(`- ${sol}`);
    }
    s.push('');

    s.push('Workflow:');
    for (const w of uc.workflow) {
      s.push(`${w.step}. **${w.title}**: ${w.description}`);
    }
    s.push('');

    s.push('Results:');
    for (const r of uc.results) {
      s.push(`- ${r}`);
    }
    s.push('');

    s.push(`Recommended plan: ${uc.pricing.recommended}. ${uc.pricing.why}`);
    s.push('');
    s.push(`URL: ${BASE_URL}/use-cases/${uc.slug}`);
    s.push('');
  }

  s.push('---');
  s.push('');
  s.push('## Integrations');
  s.push('');
  s.push(
    `Genfeed connects to ${integrations.length} platforms: social networks, blogs, newsletters and chat apps.`,
  );
  s.push('');

  for (const i of integrations) {
    s.push(`### ${i.name}`);
    s.push('');
    s.push(i.description);
    s.push('');

    s.push('Features:');
    for (const f of i.features) {
      s.push(`- ${f}`);
    }
    s.push('');

    s.push('Workflow:');
    for (const w of i.workflow) {
      s.push(`${w.step}. **${w.title}**: ${w.description}`);
    }
    s.push('');

    s.push(`URL: ${BASE_URL}/integrations/${i.slug}`);
    s.push('');
  }

  s.push('---');
  s.push('');
  s.push('## FAQ');
  s.push('');

  for (const cat of buildFaqCategories(prices)) {
    s.push(`### ${cat.category}`);
    s.push('');
    for (const q of cat.questions) {
      s.push(`**Q: ${q.question}**`);
      s.push(`A: ${q.answer}`);
      s.push('');
    }
  }

  return s.join('\n');
}
