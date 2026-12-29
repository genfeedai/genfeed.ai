import process from 'node:process';
import { getSettingsLandingPath } from '@genfeedai/contracts/constants';
import type { McpResourceIdentifierResolution } from '@genfeedai/contracts/interfaces';
import {
  CONNECT_CLIENTS,
  type ConnectClientEntry,
  type ConnectClientMarkId,
  type ConnectClientTabId,
} from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';
import {
  buildConnectSetupGuide,
  splitConnectSetupText,
} from '@genfeedai/helpers/integrations/connect-genfeed-setup-guide.helper';
import {
  deriveMcpResourceIdentifierForEndpoint,
  getMcpSupportedScopes,
  OAUTH_PROTECTED_RESOURCE_WELL_KNOWN_PATH,
  resolveMcpResourceIdentifier,
} from '@genfeedai/helpers/integrations/mcp-resource.helper';
import { cdnAsset } from '@genfeedai/helpers/media/cdn/cdn.helper';
import { SOCIAL_CARD_VERSION } from '@genfeedai/helpers/media/metadata/metadata.helper';
import { escapeHtml } from '@genfeedai/helpers/security/escape-html.helper';
import { type McpEndpoint, mcpEndpointAccessMode } from '@genfeedai/mcp-kit';
import { staticSurfaceFontCss } from '@genfeedai/ui/static/font';
import {
  staticSurfaceClassNames,
  staticSurfaceCss,
} from '@genfeedai/ui/static/surface';
import { CLIENT_LOGO_PATH_PREFIX } from './client-logos';
import {
  getMcpServerInfo,
  MCP_SERVER_DESCRIPTION,
  MCP_SERVER_NAME,
} from './server-identity';
import { renderCampaignBoard, renderFrame } from './setup-page-board';
import {
  renderCommandBlock,
  renderCopyLabel,
} from './setup-page-command-block';
import { HEADLINE_TURN_SECONDS, setupPageCss } from './setup-page-styles';

const TRAILING_SLASHES_PATTERN = /\/+$/;
const TRAILING_SLASH_PATTERN = /\/$/;
const POSTHOG_PROJECT_KEY_PATTERN = /^phc_[A-Za-z0-9]+$/;

const DEFAULT_APP_URL = 'https://app.genfeed.ai';
const DEFAULT_API_URL = 'https://api.genfeed.ai';
const DEFAULT_DOCS_URL = 'https://docs.genfeed.ai';
const DEFAULT_WEBSITE_URL = 'https://genfeed.ai';
const DEFAULT_MCP_URL = 'https://mcp.genfeed.ai/mcp';
const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';
const CONNECT_GENFEED_PATH = getSettingsLandingPath(
  'organization/agent-connections',
);
const DOCS_GUIDE_PATH = '/api-reference/mcp';
const SETUP_PAGE_TITLE = 'Genfeed MCP Server — connect any AI agent';
const SETUP_PAGE_DESCRIPTION =
  'Connect Claude, ChatGPT, Cursor, Gemini, Grok, Meta Muse, and other AI agents to Genfeed over MCP with browser OAuth — no API key required.';
// The website composes this card (apps/marketing marketing-og.data.ts); every
// Genfeed surface shares its 1200x630 layout.
const SETUP_PAGE_OG_IMAGE_PATH = `/og/mcp?v=${SOCIAL_CARD_VERSION}`;

export type SetupTabId = ConnectClientTabId;

/** Tabs come from the shared client list the in-app Connect flow also reads. */
const SETUP_TABS = CONNECT_CLIENTS;
type SetupTab = ConnectClientEntry;

const DEFAULT_SETUP_TAB_ID: SetupTabId = 'claude';

/** The short line under each tab's name. */
const TAB_HINTS: Record<SetupTabId, string> = {
  'agent-prompt': 'One setup prompt',
  claude: 'Chat, Cowork or Code',
  codex: 'CLI or IDE',
  grok: 'Connect from a chat',
  'meta-muse': 'Connect from a chat',
  'other-clients': 'ChatGPT, Cursor, Gemini',
};

const clientMark = (id: ConnectClientMarkId): string =>
  `${CLIENT_LOGO_PATH_PREFIX}${id}.svg`;
const cdnMark = (file: string): string =>
  cdnAsset(`/assets/branding/agent-logos/${file}`);

/** The agents that take turns in the headline, as on the website's homepage. */
const HEADLINE_AGENTS: readonly {
  isOpenAi?: boolean;
  logo: string;
  name: string;
}[] = [
  { logo: clientMark('claude'), name: 'Claude' },
  { isOpenAi: true, logo: clientMark('codex'), name: 'ChatGPT' },
  { logo: cdnMark('cursor-mark.svg'), name: 'Cursor' },
  { logo: cdnMark('gemini.png'), name: 'Gemini' },
  { isOpenAi: true, logo: clientMark('codex'), name: 'Codex' },
  { logo: cdnMark('openclaw.svg'), name: 'OpenClaw' },
  { logo: clientMark('grok'), name: 'Grok' },
  { logo: clientMark('meta'), name: 'Meta Muse' },
];
/** Starts the first name already on screen instead of fading in from nothing. */
const HEADLINE_HEAD_START_SECONDS = 0.5;

const PLUG_ICON =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" /></svg>';
const PROMPT_ICON =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v10H9l-4 4z" /></svg>';

/**
 * Maps a request path to the setup tab it opens. `/` and `/docs` open the
 * first tab; each tab also has its own route so a client's setup can be
 * shared by URL. Returns null for any other path.
 */
export function resolveSetupPageTab(pathname: string): SetupTabId | null {
  const path =
    pathname.length > 1
      ? pathname.replace(TRAILING_SLASHES_PATTERN, '')
      : pathname;
  if (path === '/' || path === '/docs') {
    return DEFAULT_SETUP_TAB_ID;
  }
  return SETUP_TABS.find((tab) => tab.path === path)?.id ?? null;
}

function trimTrailingSlash(value: string): string {
  return value.replace(TRAILING_SLASH_PATTERN, '');
}

function readEnv(name: string): string | undefined {
  return process.env[name];
}

function renderPostHogSnippet(): string {
  const projectToken = readEnv('POSTHOG_PROJECT_API_KEY');
  if (!projectToken || !POSTHOG_PROJECT_KEY_PATTERN.test(projectToken)) {
    return '';
  }

  const token = JSON.stringify(projectToken);
  const host = JSON.stringify(
    readPublicUrl('POSTHOG_HOST', DEFAULT_POSTHOG_HOST),
  );

  // Official PostHog queue loader. The project token is write-only and safe
  // for browser use, but is still pattern-validated before entering HTML.
  return `<script>
!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="init capture register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags onSessionId".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
posthog.init(${token}, {
  api_host: ${host},
  autocapture: {
    capture_copied_text: false,
    dom_event_allowlist: ["click"],
    element_allowlist: ["a", "button"]
  },
  capture_pageleave: true,
  capture_pageview: true,
  cookieless_mode: "always",
  defaults: "2026-05-30",
  disable_session_recording: true,
  person_profiles: "never"
});
</script>`;
}

function readPublicUrl(name: string, fallback: string): string {
  const raw = readEnv(name);
  if (!raw) return trimTrailingSlash(fallback);
  let protocol: string;
  try {
    ({ protocol } = new URL(raw));
  } catch {
    return trimTrailingSlash(fallback);
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    return trimTrailingSlash(fallback);
  }
  // Return raw (not URL#toString) to preserve original encoding.
  return trimTrailingSlash(raw);
}

function readFirstPublicUrl(names: string[], fallback: string): string {
  for (const name of names) {
    const value = readEnv(name);
    if (value) {
      return readPublicUrl(name, fallback);
    }
  }
  return trimTrailingSlash(fallback);
}

/**
 * The OAuth protected-resource identifier this server advertises, derived by
 * the rule the API token endpoint enforces (#4553): the first configured key
 * in `MCP_RESOURCE_URL_ENV_KEYS` wins and every spelling — with or without
 * `/mcp`, with or without a trailing slash — normalizes to `<origin>/mcp`.
 * A configured but invalid value throws `McpResourceConfigurationError`
 * naming the variable; `main.ts` calls this once at boot so a broken
 * deployment fails there rather than at a user's token exchange.
 */
export function resolvePublicMcpResource(): McpResourceIdentifierResolution {
  return resolveMcpResourceIdentifier(readEnv, DEFAULT_MCP_URL);
}

export function getPublicMcpUrl(): string {
  return resolvePublicMcpResource().identifier;
}

function getOAuthIssuerUrl(): string {
  return readFirstPublicUrl(
    ['GENFEEDAI_API_PUBLIC_URL', 'GENFEEDAI_API_URL'],
    DEFAULT_API_URL,
  );
}

export function getPublicMcpResourceMetadataUrl(
  endpoint: McpEndpoint = 'standard',
): string {
  const path =
    endpoint === 'standard'
      ? OAUTH_PROTECTED_RESOURCE_WELL_KNOWN_PATH
      : `${OAUTH_PROTECTED_RESOURCE_WELL_KNOWN_PATH}${new URL(deriveMcpResourceIdentifierForEndpoint(getPublicMcpUrl(), endpoint)).pathname}`;
  return new URL(path, getPublicMcpUrl()).toString();
}

export function getMcpWwwAuthenticateHeader(
  endpoint: McpEndpoint = 'standard',
): string {
  // A client that follows the MCP authorization spec requests the scopes of
  // this challenge and falls back to `scopes_supported` only when it has none.
  // The challenge therefore names the same list the resource supports, or a
  // standard connection would never ask for `brand-kit:write` and the settings
  // scopes. Consent still decides who gets them: a brand choice, and the owner
  // or admin role for the settings scopes.
  const scopes = getMcpSupportedScopes(mcpEndpointAccessMode(endpoint));
  return `Bearer resource_metadata="${getPublicMcpResourceMetadataUrl(endpoint)}", scope="${scopes.join(' ')}"`;
}

export function getMcpProtectedResourceMetadata(
  endpoint: McpEndpoint = 'standard',
) {
  return {
    authorization_servers: [getOAuthIssuerUrl()],
    bearer_methods_supported: ['header'],
    resource: deriveMcpResourceIdentifierForEndpoint(
      getPublicMcpUrl(),
      endpoint,
    ),
    resource_documentation: `${getPublicDocsUrl()}/api-reference/mcp`,
    resource_name: 'Genfeed',
    resource_policy_uri: `${getPublicWebsiteUrl()}/privacy`,
    resource_tos_uri: `${getPublicWebsiteUrl()}/terms`,
    // Discovery includes optional permissions. The challenge above requests
    // the default scopes so a Brand Kit grant still requires a brand choice
    // and explicit consent.
    scopes_supported: getMcpSupportedScopes(mcpEndpointAccessMode(endpoint)),
  };
}

export function getMcpServerCard() {
  const serverInfo = getMcpServerInfo(getPublicMcpUrl(), getPublicWebsiteUrl());

  return {
    $schema:
      'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
    authentication: {
      required: true,
      schemes: ['bearer', 'oauth2'],
    },
    capabilities: {
      resources: {},
      tools: {},
    },
    description: MCP_SERVER_DESCRIPTION,
    documentationUrl: `${getPublicDocsUrl()}/api-reference/mcp`,
    iconUrl: serverInfo.icons?.[0]?.src,
    name: MCP_SERVER_NAME,
    protocolVersion: '2026-07-28',
    serverInfo,
    transport: {
      endpoint: getPublicMcpUrl(),
      type: 'streamable-http',
    },
    version: '1.0',
  };
}

function getPublicDocsUrl(): string {
  return readPublicUrl('GENFEED_DOCS_URL', DEFAULT_DOCS_URL);
}

/** The operator's public website; its /privacy and /terms are advertised. */
export function getPublicWebsiteUrl(): string {
  return readPublicUrl('GENFEEDAI_PUBLIC_URL', DEFAULT_WEBSITE_URL);
}

export function getPublicAppUrl(): string {
  return readPublicUrl('GENFEED_APP_URL', DEFAULT_APP_URL);
}

function renderTabMark(tab: SetupTab): string {
  if (tab.marks.length === 0) {
    return tab.id === 'agent-prompt' ? PROMPT_ICON : PLUG_ICON;
  }
  return tab.marks
    .map(
      (mark) =>
        `<img class="client-logo client-logo-${mark}" src="${clientMark(mark)}" alt="" width="24" height="24" />`,
    )
    .join('');
}

/** Every name shares one grid cell, so the headline never changes width. */
function renderHeadlineAgents(): string {
  const cycle = HEADLINE_AGENTS.length * HEADLINE_TURN_SECONDS;
  return HEADLINE_AGENTS.map(({ isOpenAi, logo, name }, index) => {
    const delay = index * HEADLINE_TURN_SECONDS - HEADLINE_HEAD_START_SECONDS;
    const logoClass = isOpenAi
      ? 'client-logo client-logo-codex'
      : 'client-logo';
    return `<span class="headline-agent" style="animation-delay:${delay.toFixed(1)}s;animation-duration:${cycle.toFixed(1)}s"><img class="${logoClass}" src="${logo}" alt="" />${name}</span>`;
  }).join('');
}

export function renderSetupPage(
  activeTabId: SetupTabId = DEFAULT_SETUP_TAB_ID,
): string {
  const ui = staticSurfaceClassNames;
  const activeTab =
    SETUP_TABS.find((tab) => tab.id === activeTabId) ?? SETUP_TABS[0];
  const isDefaultTab = activeTab.id === DEFAULT_SETUP_TAB_ID;
  const pageTitle = (tab: SetupTab): string =>
    tab.id === DEFAULT_SETUP_TAB_ID
      ? SETUP_PAGE_TITLE
      : `${tab.label} setup — Genfeed MCP Server`;
  const activePageTitleSafe = escapeHtml(pageTitle(activeTab));
  const tabsMarkup = SETUP_TABS.map((tab) => {
    const isActive = tab.id === activeTab.id;
    return `<a class="tab" id="tab-${tab.id}" href="${tab.path}" role="tab" aria-selected="${isActive}" aria-controls="panel-${tab.id}" data-tab="${tab.id}" data-title="${escapeHtml(pageTitle(tab))}">${renderTabMark(tab)}<span class="tab-text"><span class="tab-label">${escapeHtml(tab.label)}</span><span class="tab-hint">${TAB_HINTS[tab.id]}</span></span></a>`;
  }).join('\n        ');
  const panelClass = (id: SetupTabId): string =>
    id === activeTab.id ? 'tabpanel is-active' : 'tabpanel';
  const mcpUrl = getPublicMcpUrl();
  const appUrl = getPublicAppUrl();
  const docsUrl = getPublicDocsUrl();
  const connectUrl = `${appUrl}${CONNECT_GENFEED_PATH}`;
  const ogImageUrlSafe = escapeHtml(
    `${getPublicWebsiteUrl()}${SETUP_PAGE_OG_IMAGE_PATH}`,
  );
  const mcpOriginSafe = escapeHtml(new URL(mcpUrl).origin);
  const docsGuideUrl = `${docsUrl}${DOCS_GUIDE_PATH}`;
  const oauthDocsUrl = `${docsGuideUrl}#connect-via-oauth`;
  const postHogSnippet = renderPostHogSnippet();

  const mcpUrlSafe = escapeHtml(mcpUrl);
  const connectUrlSafe = escapeHtml(connectUrl);
  const appUrlSafe = escapeHtml(appUrl);
  const websiteUrlSafe = escapeHtml(getPublicWebsiteUrl());
  const docsUrlSafe = escapeHtml(docsUrl);
  const docsGuideUrlSafe = escapeHtml(docsGuideUrl);
  const oauthDocsUrlSafe = escapeHtml(oauthDocsUrl);

  const renderInlineText = (value: string): string =>
    splitConnectSetupText(value)
      .map((segment) =>
        segment.isCode
          ? `<code class="${ui.inlineCode}">${escapeHtml(segment.text)}</code>`
          : escapeHtml(segment.text),
      )
      .join('');
  const renderGuidePanel = (tab: SetupTab): string => {
    const guide = buildConnectSetupGuide(tab.id, { connectUrl, mcpUrl });
    const steps = guide.steps
      .map((step, index) => {
        const parts = step.parts
          .map((part) =>
            part.kind === 'text'
              ? `<p class="step-copy">${renderInlineText(part.text)}</p>`
              : renderCommandBlock({
                  id: part.id,
                  label: part.label,
                  textSafe: escapeHtml(part.text),
                  ui,
                }),
          )
          .join('\n              ');
        // The clients with no helper verify inside the prompt they paste; the
        // others need a first message to prove the connection works.
        const firstMessage =
          index === guide.steps.length - 1 && tab.helperClient
            ? renderCommandBlock({
                id: `${tab.id}-first-message`,
                label: 'Copy first message',
                textSafe: 'List my Genfeed brands.',
                ui,
              })
            : '';
        return `<li class="step">
              <div class="step-heading"><span class="step-number" aria-hidden="true">${index + 1}</span><h3 class="step-title">${escapeHtml(step.title)}</h3></div>
              ${parts}
              ${firstMessage}
          </li>`;
      })
      .join('\n          ');
    return `<section class="${panelClass(tab.id)}" id="panel-${tab.id}" role="tabpanel" aria-labelledby="tab-${tab.id}" data-panel="${tab.id}">
        <ol class="steps">
          ${steps}
        </ol>
      </section>`;
  };
  const panelsMarkup = SETUP_TABS.map(renderGuidePanel).join('\n\n      ');

  return `<!doctype html>
<html lang="en" class="${ui.root}" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<meta name="description" content="${SETUP_PAGE_DESCRIPTION}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Genfeed.ai" />
<meta property="og:title" content="${activePageTitleSafe}" />
<meta property="og:description" content="${SETUP_PAGE_DESCRIPTION}" />
<meta property="og:url" content="${mcpOriginSafe}${isDefaultTab ? '' : activeTab.path}" />
<meta property="og:image" content="${ogImageUrlSafe}" />
<meta property="og:image:type" content="image/png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${activePageTitleSafe}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:site" content="@genfeedai" />
<meta name="twitter:title" content="${activePageTitleSafe}" />
<meta name="twitter:description" content="${SETUP_PAGE_DESCRIPTION}" />
<meta name="twitter:image" content="${ogImageUrlSafe}" />
<title>${activePageTitleSafe}</title>
<style>
${staticSurfaceFontCss}
${staticSurfaceCss}
${setupPageCss}
</style>
${postHogSnippet}
</head>
<body class="${ui.root}">
<nav class="page site-nav" aria-label="Genfeed MCP">
  <a class="brand" href="https://genfeed.ai" rel="noopener noreferrer">
    <img src="/icons/genfeed-mark-dark.svg" alt="" width="30" height="30" />
    <span>Genfeed <span class="brand-product">MCP</span></span>
  </a>
  <div class="nav-links">
    <a class="nav-link" href="${docsGuideUrlSafe}" rel="noopener noreferrer">Docs</a>
    <a class="nav-link" href="${websiteUrlSafe}/pricing" rel="noopener noreferrer">Pricing</a>
    <a class="${ui.buttonPrimary}" href="${appUrlSafe}" rel="noopener noreferrer">Open Genfeed</a>
  </div>
</nav>
<main class="page">
  <header class="hero">
    <h1><span class="sr-only">Run Genfeed from your agent</span><span aria-hidden="true">Run Genfeed from<br /><span class="headline-agents">${renderHeadlineAgents()}</span></span></h1>
    <p class="lede">Add Genfeed over MCP and work where you already work. Review drafts, publish and see what worked in one dashboard.</p>
    <div class="endpoint">
      <code class="endpoint-url" id="mcp-url">${mcpUrlSafe}</code>
      <button class="${ui.buttonPrimary}" type="button" id="mcp-url-copy" data-copy="${mcpUrlSafe}" aria-label="Copy MCP endpoint">${renderCopyLabel('Copy URL')}</button>
    </div>
  </header>

  <section aria-labelledby="setup-title">
    <h2 class="sr-only" id="setup-title">Connect your agent</h2>
    ${renderFrame(`
      <div class="tablist" role="tablist" aria-label="Client setup instructions">
        ${tabsMarkup}
      </div>
      ${panelsMarkup}`)}
    <p class="setup-note">You approve access in your browser. Need more detail? Read the <a href="${oauthDocsUrlSafe}" rel="noopener noreferrer">OAuth setup guide</a>. Client without OAuth? Use an API key in <a href="${connectUrlSafe}" rel="noopener noreferrer">guided setup</a>. For the CLI, run <code class="${ui.inlineCode}">genfeed login</code>.</p>
  </section>

  <section class="work" aria-labelledby="work-title">
    <h2 id="work-title">Then ask for the work</h2>
    <p class="lede">One request in your agent. Every draft waits for your review in Genfeed.</p>
    ${renderCampaignBoard()}
  </section>
</main>
<footer class="site-footer">
  <div class="page">
    <span>Keep tokens out of chats and shared logs.</span>
    <div class="footer-links">
      <a href="${docsUrlSafe}" rel="noopener noreferrer">Documentation</a>
      <a href="${docsGuideUrlSafe}" rel="noopener noreferrer">MCP guide</a>
      <a href="/v1/config" rel="noopener noreferrer">Config</a>
      <a href="/v1/health" rel="noopener noreferrer">Health</a>
      <a href="https://genfeed.ai" rel="noopener noreferrer">genfeed.ai</a>
    </div>
  </div>
</footer>
<script>
  function setActiveTab(next) {
    document.querySelectorAll('[role="tab"][data-tab]').forEach(function (tab) {
      var active = tab.getAttribute('data-tab') === next;
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      if (active) {
        tab.removeAttribute('tabindex');
        if (tab.getAttribute('data-title')) {
          document.title = tab.getAttribute('data-title');
        }
      } else {
        tab.tabIndex = -1;
      }
    });
    document.querySelectorAll('[role="tabpanel"][data-panel]').forEach(function (panel) {
      panel.classList.toggle('is-active', panel.getAttribute('data-panel') === next);
    });
  }

  // Each tab is a real link to its own route, so the URL is shareable and the
  // page works without JavaScript. With JavaScript the tab switches in place
  // and the address bar follows via the History API.
  function selectTab(tab) {
    setActiveTab(tab.getAttribute('data-tab') || 'claude');
    window.history.pushState(null, '', tab.getAttribute('href'));
  }

  document.querySelectorAll('[role="tab"][data-tab]').forEach(function (tab) {
    tab.addEventListener('click', function (event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      selectTab(tab);
    });
    tab.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"][data-tab]'));
      var index = tabs.indexOf(tab);
      var nextIndex = event.key === 'ArrowRight'
        ? (index + 1) % tabs.length
        : (index - 1 + tabs.length) % tabs.length;
      event.preventDefault();
      tabs[nextIndex].focus();
      selectTab(tabs[nextIndex]);
    });
  });

  // Links are all focusable without JavaScript; the script switches them to
  // roving tabindex (arrow keys move between tabs) once it runs.
  var initialTab = document.querySelector('[role="tab"][aria-selected="true"]');
  if (initialTab) setActiveTab(initialTab.getAttribute('data-tab'));

  if (typeof window !== 'undefined') {
    window.addEventListener('popstate', function () {
      var path = window.location.pathname.replace(/[/]+$/, '') || '/';
      var match = Array.prototype.slice
        .call(document.querySelectorAll('[role="tab"][data-tab]'))
        .filter(function (tab) { return tab.getAttribute('href') === path; })[0];
      setActiveTab(match ? match.getAttribute('data-tab') : 'claude');
    });
  }

  document.querySelectorAll('button[data-copy], button[data-copy-source]').forEach(function (btn) {
    var label = btn.querySelector('[data-copy-label]');
    var idleText = label.textContent;
    var resetTimer;
    btn.addEventListener('click', function () {
      var source = document.getElementById(btn.getAttribute('data-copy-source') || '');
      var text = btn.getAttribute('data-copy') || (source ? source.textContent : '');
      if (!text) return;
      navigator.clipboard.writeText(text).then(function () {
        label.textContent = 'Copied';
        clearTimeout(resetTimer);
        resetTimer = setTimeout(function () { label.textContent = idleText; }, 1500);
      });
    });
  });

  document.querySelectorAll('button[data-play]').forEach(function (btn) {
    var video = btn.parentNode.querySelector('video');
    btn.addEventListener('click', function () {
      if (video.paused) video.play();
      else video.pause();
    });
    ['play', 'pause'].forEach(function (type) {
      video.addEventListener(type, function () {
        btn.setAttribute('aria-pressed', String(!video.paused));
      });
    });
  });
</script>
</body>
</html>`;
}
