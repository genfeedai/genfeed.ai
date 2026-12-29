import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { IS_YOUTUBE_APP_ONLY } from '@genfeedai/contracts';
import {
  buildIntegrationDescription,
  buildIntegrationPageJsonLd,
  buildIntegrationTitle,
} from '@public/integrations/[slug]/page';
import { generateMetadata as generateIntegrationsMetadata } from '@public/integrations/page';
import { serviceLandingConfigBySlug } from '@web-components/landing/service-landings.data';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it } from 'vitest';
import sitemap from '../../app/sitemap';
import agentManifest from '../../public/.well-known/agent.json';
import { getAgentCopy } from '../i18n/copy/agent';
import { getAgentClientsCopy } from '../i18n/copy/agent-clients';
import { getFaqCategories } from '../i18n/copy/faq';
import { LOCALIZED_MARKETING_LOCALES } from '../i18n/locale-codes';
import {
  AGENT_CLIENT_CHANNEL_SLUGS,
  buildAgentClientChannelJsonLd,
  buildAgentClientChannelPage,
} from './agent-client-channels.data';
import { agentClients } from './agent-clients.data';
import * as developers from './developers.data';
import { getIntegrationBySlug } from './integrations.data';
import { buildLlmsFull, buildLlmsIndex } from './llms-text.data';
import {
  buildMcpChannelJsonLd,
  buildMcpChannelPage,
  MCP_CHANNEL_SLUGS,
} from './mcp-channels.data';
import * as mcpSchedule from './mcp-schedule.data';
import { NO_MODEL_PRICES } from './model-prices';
import { products } from './products.data';
import { getLandingRelatedLinks } from './related-links.data';
import { useCases } from './use-cases.data';

/**
 * YouTube is available only in the Genfeed app. No page, structured data or
 * machine-readable file may offer it to an outside agent, MCP client, CLI or
 * API key. Saying that it is app-only is allowed.
 */
const APP_ONLY =
  /only in the Genfeed app|nur in der Genfeed-App|uniquement dans l’application Genfeed|solo en la aplicación de Genfeed/;
const OUTSIDE_CALLER =
  /\bagents?\b|\bMCP\b|\bCLI\b|\bAPI keys?\b|\bClaude\b|\bChatGPT\b|\bCodex\b|\bCursor\b/i;
const COPY_LOCALES = ['en', ...LOCALIZED_MARKETING_LOCALES] as const;
const SITE_ROOT = join(import.meta.dirname, '../..');

/** Lines that name both, on purpose. */
const ALLOWED_LINES: readonly string[] = [
  // Genfeed's own agent, which runs inside the app.
  "name: 'YouTube Chat Agent'",
  // Says YouTube is not reachable over MCP.
  'You need networks Genfeed does not publish to over MCP, such as YouTube',
];

/** YouTube lines in the llms files that offer no channel access. */
const LLMS_LINES_WITHOUT_CHANNEL_ACCESS: readonly RegExp[] = [
  // Free tools for an uploaded video; only their address names YouTube.
  /^- \[Video to (article and newsletter|transcript and clips)\]/,
  // A free tool that reads public data.
  /^(### |- \[)YouTube outlier finder\b/,
  /\bpublic YouTube video\b/,
  /^Paste a YouTube channel and see the videos/,
  /^Audience: YouTube creators/,
  // The integration heading and address; its entry is checked as a whole.
  /^### YouTube$/,
  /^URL: \S+$/,
];

/** Every text in a value; functions are copy templates that take a name. */
function readTexts(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    try {
      return readTexts(value('Claude', 'Claude'));
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) return value.flatMap(readTexts);
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(readTexts);
  }
  return [];
}

function toSentences(value: unknown): string[] {
  return readTexts(value).flatMap((text) => text.split(/(?<=[.!?])\s+/));
}

function findYoutubeOffers(value: unknown): string[] {
  return toSentences(value).filter(
    (sentence) => /youtube/i.test(sentence) && !APP_ONLY.test(sentence),
  );
}

function findOutsideCallers(value: unknown): string[] {
  return toSentences(value).filter(
    (sentence) => OUTSIDE_CALLER.test(sentence) && !APP_ONLY.test(sentence),
  );
}

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listSourceFiles(path);
    return /\.(tsx?|json|md|txt)$/.test(entry.name) &&
      !/\.(test|spec)\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

describe.runIf(IS_YOUTUBE_APP_ONLY)('YouTube stays in the Genfeed app', () => {
  it('has no MCP or agent page', async () => {
    expect(MCP_CHANNEL_SLUGS).not.toContain('youtube');
    expect(AGENT_CLIENT_CHANNEL_SLUGS).not.toContain('youtube');
    expect(
      (await sitemap())
        .map((entry) => new URL(entry.url).pathname)
        .filter((path) => /^\/[^/]+\/youtube$/.test(path)),
    ).toEqual(['/integrations/youtube']);
  });

  it.each([
    [
      'the MCP channel pages',
      MCP_CHANNEL_SLUGS.map((slug) => {
        const page = buildMcpChannelPage(slug);
        return [page, buildMcpChannelJsonLd(page, `/mcp/${slug}`)];
      }),
    ],
    [
      'the MCP scheduling page',
      [mcpSchedule, mcpSchedule.buildMcpScheduleJsonLd()],
    ],
    [
      'the agent pages',
      agentClients.map((client) => [
        client,
        AGENT_CLIENT_CHANNEL_SLUGS.map((slug) => {
          const page = buildAgentClientChannelPage(client, slug);
          return [page, buildAgentClientChannelJsonLd(client, page, '', '')];
        }),
      ]),
    ],
    ['the agent client copy', COPY_LOCALES.map(getAgentClientsCopy)],
    ['the agent copy', COPY_LOCALES.map(getAgentCopy)],
    ['the developer page', developers],
    ['the agent manifest', agentManifest],
  ])('is not offered in %s', (_name, value) => {
    expect(toSentences(value).length).toBeGreaterThan(5);
    expect(findYoutubeOffers(value)).toEqual([]);
  });

  it('is described as work done in the app on its own pages', () => {
    const integration = getIntegrationBySlug('youtube');
    if (!integration) throw new Error('Missing the YouTube integration');

    expect(serviceLandingConfigBySlug.youtube?.isAgentFirst).toBeFalsy();
    // Through JSON, which drops the icon components.
    expect(
      findOutsideCallers(
        JSON.parse(JSON.stringify(serviceLandingConfigBySlug.youtube)),
      ),
    ).toEqual([]);
    expect(
      findOutsideCallers([
        integration,
        buildIntegrationTitle(integration),
        buildIntegrationDescription(integration),
        buildIntegrationPageJsonLd(integration, ''),
      ]),
    ).toEqual([]);
  });

  it('is excluded wherever an outside caller gets the connected channels', () => {
    expect(
      developers.DEVELOPERS_FAQ.find((item) =>
        item.question.startsWith('Which channels'),
      )?.answer,
    ).toMatch(APP_ONLY);
    for (const locale of COPY_LOCALES) {
      expect(
        getAgentClientsCopy(locale).content.platformsDescription('Claude'),
      ).toMatch(APP_ONLY);
      expect(getAgentCopy(locale).hero.poster.footer).not.toMatch(
        /every channel|jedem Kanal|chaque canal|cada canal/,
      );
    }
  });

  it('is described as work in the app where a page also talks about agents', () => {
    const steps = useCases
      .flatMap((useCase) => useCase.workflow)
      .filter((step) => /youtube/i.test(step.description));
    const chatAgent = products
      .flatMap((product) => product.librarySections ?? [])
      .flatMap((section) => section.agents)
      .find((agent) => agent.name === 'YouTube Chat Agent');
    const landingLink = getLandingRelatedLinks('tiktok').find(
      (link) => link.href === '/youtube',
    );

    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.description).toMatch(/in the Genfeed app/i);
    }
    expect(chatAgent?.description).toMatch(APP_ONLY);
    // It never posts to a live chat on its own.
    expect(chatAgent?.description).toMatch(/when you press send/);
    expect(landingLink?.description).toMatch(/in the Genfeed app/);
  });

  it('is never named with an outside caller in the llms files', () => {
    const lines =
      `${buildLlmsIndex()}\n${buildLlmsFull(null, NO_MODEL_PRICES)}`.split(
        '\n',
      );

    expect(lines.some((line) => /youtube/i.test(line))).toBe(true);
    expect(
      lines.filter(
        (line) =>
          findYoutubeOffers(line).some((text) => OUTSIDE_CALLER.test(text)) &&
          !ALLOWED_LINES.some((allowed) => line.includes(allowed)),
      ),
    ).toEqual([]);
  });

  it('is marked app-only in every entry of the llms files', () => {
    const files = [buildLlmsIndex(), buildLlmsFull(null, NO_MODEL_PRICES)];
    const integration = files[1]
      ?.split(/^(?=#{2,3} )/m)
      .find((section) => section.startsWith('### YouTube\n'));

    expect(files[0]).toContain('/integrations/youtube)');
    expect(integration).toMatch(APP_ONLY);
    expect(
      files
        .flatMap((file) => file.split('\n'))
        .filter(
          (line) =>
            /youtube/i.test(line) &&
            !/in the Genfeed app/i.test(line) &&
            !LLMS_LINES_WITHOUT_CHANNEL_ACCESS.some((allowed) =>
              allowed.test(line),
            ),
        ),
    ).toEqual([]);
  });

  it('is excluded where the llms files say agents publish to channels', () => {
    for (const file of [
      buildLlmsIndex(),
      buildLlmsFull(null, NO_MODEL_PRICES),
    ]) {
      expect(
        file
          .split('\n')
          .find((line) => /^Genfeed is .*Agents connect over MCP/.test(line)),
      ).toMatch(APP_ONLY);
    }
  });

  it('is not covered by an agent claim in the integrations page title', async () => {
    const metadata = await generateIntegrationsMetadata(
      {},
      Promise.resolve({}) as unknown as ResolvingMetadata,
    );

    expect(JSON.stringify(metadata.title)).toContain('Integrations');
    expect(findOutsideCallers(metadata.title)).toEqual([]);
  });

  it('is marked app-only in the publishing answer of every FAQ', () => {
    for (const locale of COPY_LOCALES) {
      const answers = readTexts(getFaqCategories(locale)).filter((text) =>
        /youtube/i.test(text),
      );

      expect(answers.length, locale).toBeGreaterThan(0);
      for (const answer of answers) expect(answer).toMatch(APP_ONLY);
    }
  });

  it('is never named with an outside caller in the page source', () => {
    const files = ['app', 'src', 'public/.well-known'].flatMap((directory) =>
      listSourceFiles(join(SITE_ROOT, directory)),
    );
    const offers = files.flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .filter(
          (line) =>
            /youtube/i.test(line) &&
            OUTSIDE_CALLER.test(line) &&
            !APP_ONLY.test(line) &&
            !/^\s*(\/\/|\*|\/\*)/.test(line) &&
            !ALLOWED_LINES.some((allowed) => line.includes(allowed)),
        )
        .map((line) => `${relative(SITE_ROOT, path)}: ${line.trim()}`),
    );

    expect(files.length).toBeGreaterThan(100);
    expect(offers).toEqual([]);
  });
});
