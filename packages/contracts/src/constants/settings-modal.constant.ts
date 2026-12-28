/**
 * The query parameter that holds the open Settings page, `<scope>/<page>`
 * (`organization/general`, `brand/profile`, `personal/notifications`). A page
 * with pages of its own adds one more segment (`brand/agent/context`).
 */
export const SETTINGS_MODAL_PARAM = 'settings';

/** The parameter the agent connections page keeps its selected agent in. */
export const CONNECTORS_AGENT_PARAM = 'client';

/**
 * The parameter the organization's model catalog keeps its category in. Not
 * `type`: the page behind the window may filter by that name.
 */
export const MODEL_CATEGORY_PARAM = 'modelCategory';

/** The parameters a Settings page keeps its own selection in. */
export const SETTINGS_PAGE_SELECTION_PARAMS: readonly string[] = [
  CONNECTORS_AGENT_PARAM,
  MODEL_CATEGORY_PARAM,
  'receiptId',
  'revision',
  'sourceId',
];

/**
 * The agent conversation: where a Settings link built outside a page lands.
 * Spelled out here, not read from `APP_ROUTES.AGENT.ROOT`, because
 * `routes.constant` imports this file; the test pins the two together.
 */
const SETTINGS_LANDING_ROOT = '/agent';

/**
 * The query parameter that opens the Connect account dialog alone, without the
 * Settings modal around it. A card that asks for one action opens only that
 * action's dialog.
 */
export const CONNECT_ACCOUNT_DIALOG_PARAM = 'connect-account';

/**
 * Organization settings pages that work in the client-side "All organizations"
 * scope: those that back onto `/organizations/:organizationId/settings`, and
 * the connections that are not tied to one organization's keys.
 */
export const MULTI_ORG_SETTINGS_PAGE_IDS: readonly string[] = [
  'general',
  'agents',
  'modules',
  'agent-connections',
  'integrations',
  'webhooks',
];

export const SETTINGS_MODAL_SCOPES = [
  'organization',
  'brand',
  'personal',
] as const;

export type SettingsModalScope = (typeof SETTINGS_MODAL_SCOPES)[number];

/** The pages the Settings window shows, per scope. */
export const SETTINGS_MODAL_PAGE_IDS = {
  brand: [
    'accounts',
    'agent',
    'brand-kit',
    'content-rules',
    'knowledge',
    'links',
    'posting-sets',
    'profile',
    'publishing',
    'skills',
    'usage',
  ],
  organization: [
    'agent-connections',
    'agents',
    'api-keys',
    'brands',
    'credits',
    'earnings',
    'general',
    'integrations',
    'members',
    'memory',
    'models',
    'modules',
    'referrals',
    'subscription',
    'usage',
    'webhooks',
  ],
  personal: [
    'about',
    'desktop',
    'help',
    'notifications',
    'personal',
    'progress',
  ],
} as const satisfies Record<SettingsModalScope, readonly string[]>;

/**
 * The pages inside a page. The menu lists some of them as entries of their own
 * (`brand/agent/context`) and shows the others as their parent
 * (`brand/brand-kit/setup`).
 */
export const SETTINGS_MODAL_SUBPAGE_IDS = {
  brand: {
    agent: ['context', 'learning', 'receipts'],
    'brand-kit': ['setup'],
    usage: ['generations', 'workflow-runs'],
  },
  organization: {
    models: ['custom', 'trainings'],
    usage: ['generations', 'workflow-runs'],
  },
} as const;

type SettingsModalSubpages = typeof SETTINGS_MODAL_SUBPAGE_IDS;

/** A Settings page: `brand/accounts`, `brand/agent/context`. */
export type SettingsModalPageId =
  | {
      [Scope in SettingsModalScope]: `${Scope}/${(typeof SETTINGS_MODAL_PAGE_IDS)[Scope][number]}`;
    }[SettingsModalScope]
  | {
      [Scope in keyof SettingsModalSubpages]: {
        [Page in keyof SettingsModalSubpages[Scope] &
          string]: SettingsModalSubpages[Scope][Page] extends readonly (infer Subpage extends
          string)[]
          ? `${Scope}/${Page}/${Subpage}`
          : never;
      }[keyof SettingsModalSubpages[Scope] & string];
    }[keyof SettingsModalSubpages];

/** Whether the window has a page (and the page inside it) by that name. */
export function isSettingsModalPageId(
  value: string | null | undefined,
): value is SettingsModalPageId {
  const parsed = parseSettingsModalPageId(value);
  if (!parsed) {
    return false;
  }
  const { page, scope, subpage } = parsed;
  if (!(SETTINGS_MODAL_PAGE_IDS[scope] as readonly string[]).includes(page)) {
    return false;
  }

  return !subpage || getSettingsModalSubpages(scope, page).includes(subpage);
}

/** The pages inside `page`; empty for a page without any. */
export function getSettingsModalSubpages(
  scope: SettingsModalScope,
  page: string,
): readonly string[] {
  const subpages: Partial<
    Record<SettingsModalScope, Readonly<Record<string, readonly string[]>>>
  > = SETTINGS_MODAL_SUBPAGE_IDS;

  return subpages[scope]?.[page] ?? [];
}

/** The id of a Settings page: its scope and its path below `/settings`. */
export function getSettingsModalPageId(
  scope: SettingsModalScope,
  page: string,
  subpage?: string,
): string {
  return subpage ? `${scope}/${page}/${subpage}` : `${scope}/${page}`;
}

/** The scope of a customer's settings, which staff open from the admin. */
const CUSTOMER_SETTINGS_SCOPE = 'customer';

/** The pages of a customer's Settings window, in menu order. */
export const CUSTOMER_SETTINGS_PAGES = [
  'apps',
  'features',
  'webhooks',
  'models',
] as const;

export type CustomerSettingsPage = (typeof CUSTOMER_SETTINGS_PAGES)[number];

/**
 * The id of a page of a customer's Settings window (`customer/apps`). It lives
 * in the same parameter as the person's own settings, so only one of the two
 * windows is ever open; the page on screen says which customer it is about.
 */
export function getCustomerSettingsPageId(
  page: CustomerSettingsPage,
): `${typeof CUSTOMER_SETTINGS_SCOPE}/${CustomerSettingsPage}` {
  return `${CUSTOMER_SETTINGS_SCOPE}/${page}`;
}

/**
 * The page a `customer/...` id asks for, the first one when it names none that
 * exists; `null` when the id is not about a customer.
 */
export function parseCustomerSettingsPage(
  value: string | null | undefined,
): CustomerSettingsPage | null {
  const [scope, page] = value?.split('/') ?? [];
  if (scope !== CUSTOMER_SETTINGS_SCOPE) {
    return null;
  }

  return (
    CUSTOMER_SETTINGS_PAGES.find((candidate) => candidate === page) ??
    CUSTOMER_SETTINGS_PAGES[0]
  );
}

/** Splits `brand/agent/context`; `null` when it is not shaped like one. */
export function parseSettingsModalPageId(
  value: string | null | undefined,
): { page: string; scope: SettingsModalScope; subpage?: string } | null {
  if (typeof value !== 'string') {
    return null;
  }
  const [scope, page, subpage, ...rest] = value.split('/');
  if (
    !page ||
    subpage === '' ||
    rest.length > 0 ||
    !(SETTINGS_MODAL_SCOPES as readonly string[]).includes(scope)
  ) {
    return null;
  }

  return {
    page,
    scope: scope as SettingsModalScope,
    ...(subpage ? { subpage } : {}),
  };
}

/**
 * A path that opens a modal over it: `path` with `param=value`, for the
 * switchers' gear on an organization or brand that is not the one the person
 * is in.
 */
export function withModalParam(
  path: string,
  param: string,
  value: string,
): string {
  const hashStart = path.indexOf('#');
  const base = hashStart === -1 ? path : path.slice(0, hashStart);
  const hash = hashStart === -1 ? '' : path.slice(hashStart);
  const separator = base.includes('?') ? '&' : '?';

  return `${base}${separator}${new URLSearchParams({ [param]: value }).toString()}${hash}`;
}

/**
 * `href` with the open Settings page of `searchString` kept, so switching
 * organization or brand from inside the modal does not close it.
 */
export function carryModalParams(href: string, searchString: string): string {
  const pageId = new URLSearchParams(searchString).get(SETTINGS_MODAL_PARAM);

  return pageId ? withModalParam(href, SETTINGS_MODAL_PARAM, pageId) : href;
}

/**
 * Where a link built outside a page (an email, an API tool result, the MCP
 * server, the docs) lands: the agent conversation with Settings open on
 * `pageId`.
 */
export function getSettingsLandingPath(
  pageId: SettingsModalPageId,
): SettingsLandingPath {
  return withModalParam(
    SETTINGS_LANDING_ROOT,
    SETTINGS_MODAL_PARAM,
    pageId,
  ) as SettingsLandingPath;
}

type SettingsLandingPath =
  `${typeof SETTINGS_LANDING_ROOT}?${typeof SETTINGS_MODAL_PARAM}=${string}`;

/** The landing path that opens the Connect account dialog alone. */
export function getConnectAccountLandingPath(): string {
  return withModalParam(
    SETTINGS_LANDING_ROOT,
    CONNECT_ACCOUNT_DIALOG_PARAM,
    '1',
  );
}

/**
 * Whether a link opens Settings on a page of one brand (its accounts, its
 * profile), so the link has to carry a brand scope.
 */
export function isBrandSettingsModalHref(href: string): boolean {
  const queryStart = href.indexOf('?');
  if (queryStart === -1) {
    return false;
  }
  const hashStart = href.indexOf('#', queryStart);
  const query = href.slice(
    queryStart + 1,
    hashStart === -1 ? undefined : hashStart,
  );

  return (
    parseSettingsModalPageId(
      new URLSearchParams(query).get(SETTINGS_MODAL_PARAM),
    )?.scope === 'brand'
  );
}
