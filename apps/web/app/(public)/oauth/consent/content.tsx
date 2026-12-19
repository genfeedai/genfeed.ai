'use client';

import LoginBetterAuth from '@app/(public)/login/login-better-auth';
import { ButtonVariant, CardPadding, CardVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
  getConnectorsLandingPath,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import {
  getMcpSupportedScopes,
  resolveMcpAccessModeForResource,
} from '@genfeedai/helpers/integrations/mcp-resource.helper';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { EnvironmentService } from '@services/core/environment.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SelectField } from '@ui/primitives/select';
import {
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  BookOpen,
  Bot,
  Building2,
  CalendarClock,
  type Check,
  Clapperboard,
  Coins,
  Image as ImageIcon,
  Inbox,
  Lock,
  Megaphone,
  MessageSquareText,
  Newspaper,
  Palette,
  PenLine,
  Scissors,
  Settings,
  Sparkles,
  SwatchBook,
  TrendingUp,
  Video,
  Wand2,
  Workflow,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import OAuthConsentLayout, {
  OAuthClientCard,
  OAuthConsentColumn,
  OAuthConsentColumns,
} from '@/components/layouts/auth/OAuthConsentLayout';
import type {
  ConsentState,
  OAuthDecisionResponse,
} from '@/features/auth/props/oauth-consent-content.props';
import OAuthConsentFallback from './consent-fallback';
import { redirectToOAuthClient } from './redirect';

const WHITESPACE_RUN_PATTERN = /\s+/;

type AccessLevel = 'full' | 'drafts' | 'read';

/**
 * Scopes the drafts level drops: those that schedule or publish, and those that
 * reach outside Genfeed some other way. A workflow or an agent chat can publish,
 * ad and inbox writes act on the connected accounts, and settings can change how
 * a brand publishes.
 */
const BEYOND_DRAFTS_SCOPES: readonly string[] = [
  'posts:schedule',
  'posts:approve',
  'posts:publish',
  'ads:write',
  'agent-chat:write',
  'brand-settings:write',
  'organization-settings:write',
  'social-inbox:write',
  'workflows:write',
];

/** What the server would grant: the request, under the endpoint's own list. */
function getRequestedScopes(
  scope: string | null,
  accessMode: ReturnType<typeof resolveMcpAccessModeForResource>,
): string[] {
  const ceiling = getMcpSupportedScopes(accessMode);
  return (
    scope?.split(WHITESPACE_RUN_PATTERN).filter(Boolean) ?? ceiling
  ).filter((candidate) => ceiling.includes(candidate));
}

/**
 * The access levels a user can pick, narrowest last. A level is offered only
 * when it differs from the one above it, so a client that already asks for
 * read-only access gets no dropdown choice to make.
 */
function getAccessLevels(requested: string[]): Record<AccessLevel, string[]> {
  const drafts = requested.filter(
    (scope) => !BEYOND_DRAFTS_SCOPES.includes(scope),
  );
  const read = requested.filter((scope) => scope.endsWith(':read'));
  return { drafts, full: requested, read };
}

function getAvailableAccessLevels(
  levels: Record<AccessLevel, string[]>,
): AccessLevel[] {
  const available: AccessLevel[] = ['full'];
  if (levels.drafts.length > 0 && levels.drafts.length < levels.full.length) {
    available.push('drafts');
  }
  const widest = available.includes('drafts') ? levels.drafts : levels.full;
  if (levels.read.length > 0 && levels.read.length < widest.length) {
    available.push('read');
  }
  return available;
}

type ConsentTileKey =
  | 'ads'
  | 'analytics'
  | 'articles'
  | 'brandKit'
  | 'brands'
  | 'chat'
  | 'clips'
  | 'credits'
  | 'drafts'
  | 'images'
  | 'inbox'
  | 'knowledge'
  | 'motion'
  | 'prompts'
  | 'publishing'
  | 'scheduling'
  | 'settings'
  | 'skills'
  | 'trends'
  | 'videos'
  | 'workflows';

interface ConsentTile {
  icon: typeof Check;
  isCreation?: boolean;
  key: ConsentTileKey;
  scopes: string[];
}

/** One tile per capability; it is on when any of its scopes is granted. */
const CONSENT_TILES: ConsentTile[] = [
  {
    icon: Video,
    isCreation: true,
    key: 'videos',
    scopes: ['videos:read', 'videos:create'],
  },
  {
    icon: ImageIcon,
    isCreation: true,
    key: 'images',
    scopes: ['images:read', 'images:create'],
  },
  {
    icon: MessageSquareText,
    isCreation: true,
    key: 'prompts',
    scopes: ['prompts:read', 'prompts:create'],
  },
  {
    icon: Newspaper,
    key: 'articles',
    scopes: ['articles:read', 'articles:create'],
  },
  { icon: PenLine, key: 'drafts', scopes: ['posts:draft'] },
  { icon: CalendarClock, key: 'scheduling', scopes: ['posts:schedule'] },
  {
    icon: BadgeCheck,
    key: 'publishing',
    scopes: ['posts:approve', 'posts:publish'],
  },
  { icon: Palette, key: 'brands', scopes: ['brands:read'] },
  { icon: Coins, key: 'credits', scopes: ['credits:read'] },
  { icon: BarChart3, key: 'analytics', scopes: ['analytics:read'] },
  { icon: TrendingUp, key: 'trends', scopes: ['analytics:read'] },
  { icon: Megaphone, key: 'ads', scopes: ['ads:read', 'ads:write'] },
  {
    icon: Workflow,
    key: 'workflows',
    scopes: ['workflows:read', 'workflows:write'],
  },
  {
    icon: Inbox,
    key: 'inbox',
    scopes: ['social-inbox:read', 'social-inbox:write'],
  },
  { icon: Bot, key: 'chat', scopes: ['agent-chat:write'] },
  { icon: Scissors, key: 'clips', scopes: ['clips:read', 'clips:write'] },
  { icon: Clapperboard, key: 'motion', scopes: ['visual-code:use'] },
  {
    icon: BookOpen,
    key: 'knowledge',
    scopes: ['knowledge:read', 'knowledge:write'],
  },
  { icon: Wand2, key: 'skills', scopes: ['skills:write'] },
  { icon: SwatchBook, key: 'brandKit', scopes: ['brand-kit:write'] },
  {
    icon: Settings,
    key: 'settings',
    scopes: ['organization-settings:write', 'brand-settings:write'],
  },
];

/**
 * What the user may add to each tile the client asked nothing for. Clients keep
 * sending the permission list they first learned, so a newer permission is
 * missing from their request however often they reconnect. Each one starts
 * unticked: only the user adds it.
 */
function getAddableScopes(
  tile: ConsentTile,
  requested: string[],
  accessMode: ReturnType<typeof resolveMcpAccessModeForResource>,
): string[] {
  if (
    (accessMode === 'claude' && tile.isCreation) ||
    tile.scopes.some((scope) => requested.includes(scope))
  ) {
    return [];
  }
  const ceiling = getMcpSupportedScopes(accessMode);
  return tile.scopes.filter((scope) => ceiling.includes(scope));
}

/**
 * Every tile always shows, so the card keeps one size: a tile the chosen
 * access level or endpoint cannot grant is greyed out instead of removed.
 */
function getScopeTiles(
  granted: string[],
  requested: string[],
  accessLevel: AccessLevel,
  accessMode: ReturnType<typeof resolveMcpAccessModeForResource>,
): {
  addableScopes: string[];
  icon: typeof Check;
  isDisabled: boolean;
  isGranted: boolean;
  key: ConsentTileKey;
}[] {
  return CONSENT_TILES.map((tile) => {
    const addableScopes = getAccessLevels(
      getAddableScopes(tile, requested, accessMode),
    )[accessLevel];
    const isGranted =
      !(accessMode === 'claude' && tile.isCreation) &&
      tile.scopes.some((scope) => granted.includes(scope));
    return {
      addableScopes,
      icon: tile.icon,
      isDisabled: !isGranted && addableScopes.length === 0,
      isGranted,
      key: tile.key,
    };
  });
}

function parseCallbackUrl(redirectUri: string | null): URL | null {
  if (!redirectUri) {
    return null;
  }

  try {
    return new URL(redirectUri);
  } catch {
    return null;
  }
}

function getCallbackHost(url: URL | null, unknownClientLabel: string): string {
  if (!url) {
    return unknownClientLabel;
  }
  if (url.protocol === 'https:' || url.protocol === 'http:') {
    return url.host;
  }
  // Native-app schemes identify the receiving app by the scheme and host.
  return url.host ? `${url.protocol}//${url.host}` : url.protocol;
}

/** Dropdown value for a connection that may act in every organization. */
const ALL_ORGANIZATIONS = 'all';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
]);

const CODEX_CLIENT_NAME_PATTERN = /\bcodex\b/i;

function isHttpLoopback(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

function isHttpsHost(url: URL, hosts: readonly string[]): boolean {
  return url.protocol === 'https:' && hosts.includes(url.hostname);
}

/**
 * Official marks of the clients we know, vendored from their first-party sites.
 * `client_name` comes from public dynamic registration, so a name alone never
 * earns a mark: the redirect must also go where that vendor's client receives
 * its code (its own site, its app scheme, or the user's own machine).
 */
const CLIENT_LOGOS: readonly {
  isTrustedRedirect: (url: URL) => boolean;
  pattern: RegExp;
  src: string;
}[] = [
  {
    isTrustedRedirect: (url) =>
      isHttpsHost(url, ['claude.ai', 'www.claude.ai', 'claude.com']),
    pattern: /claude/i,
    src: cdnAsset('/assets/branding/agent-logos/claude.svg'),
  },
  {
    isTrustedRedirect: (url) =>
      isHttpsHost(url, ['chatgpt.com', 'openai.com']) || isHttpLoopback(url),
    pattern: /codex|openai|chatgpt/i,
    src: cdnAsset('/assets/branding/agent-logos/openai.svg'),
  },
  {
    isTrustedRedirect: (url) => url.protocol === 'cursor:',
    pattern: /cursor/i,
    src: cdnAsset('/assets/branding/agent-logos/cursor.svg'),
  },
];

function getClientLogo(clientName: string, url: URL | null): string | null {
  if (!url) {
    return null;
  }

  return (
    CLIENT_LOGOS.find(
      ({ isTrustedRedirect, pattern }) =>
        pattern.test(clientName) && isTrustedRedirect(url),
    )?.src ?? null
  );
}

export default function OAuthConsentContent() {
  const translate = useTranslations('common.oauth.consent');
  const translateOrganization = useTranslations(
    'common.oauth.consent.organization',
  );
  const translateBrand = useTranslations('common.oauth.consent.brand');
  const translateTiles = useTranslations('common.oauth.consent.request.tiles');
  const searchParams = useSearchParams();
  const { getToken, isLoaded, isSignedIn } = useAuthIdentity();
  const controllerRef = useRef<AbortController | null>(null);
  const [consentState, setConsentState] = useState<ConsentState>({
    error: null,
    isSubmitting: false,
    result: null,
  });

  const [organizations, setOrganizations] = useState<
    Awaited<ReturnType<OrganizationsService['getMyOrganizations']>>
  >([]);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState('');
  const [brands, setBrands] = useState<{ id: string; label: string }[]>([]);
  // Empty = every brand in the organization; a picked brand limits the
  // connection to that one brand.
  const [selectedBrandId, setSelectedBrandId] = useState('');
  const [isLoadingBrands, setIsLoadingBrands] = useState(false);
  const [isLoadingOrganizations, setIsLoadingOrganizations] = useState(true);
  const [organizationError, setOrganizationError] = useState<string | null>(
    null,
  );

  const callbackPath = `${APP_ROUTES.OAUTH_CONSENT}?${searchParams.toString()}`;
  const clientName =
    searchParams.get('client_name') || translate('clientName.fallback');
  const redirectUri = searchParams.get('redirect_uri');
  const requestedResource = searchParams.get('resource');
  const accessMode = resolveMcpAccessModeForResource(requestedResource ?? '');
  const isClaude = Boolean(requestedResource) && accessMode === 'claude';
  const isAdmin = accessMode === 'admin';
  const requestedScope = searchParams.get('scope') || null;
  const requestedScopes = useMemo(
    () => getRequestedScopes(requestedScope, accessMode),
    [requestedScope, accessMode],
  );
  // Permissions the user ticked on top of the client's request.
  const [addedScopes, setAddedScopes] = useState<string[]>([]);
  const accessLevels = useMemo(
    () => getAccessLevels([...requestedScopes, ...addedScopes]),
    [requestedScopes, addedScopes],
  );
  const availableAccessLevels = useMemo(
    () => getAvailableAccessLevels(accessLevels),
    [accessLevels],
  );
  const [selectedAccessLevel, setSelectedAccessLevel] =
    useState<AccessLevel>('full');
  // Unticking a permission can remove the level that was picked for it.
  const accessLevel = availableAccessLevels.includes(selectedAccessLevel)
    ? selectedAccessLevel
    : 'full';
  const scopeTiles = useMemo(
    () =>
      getScopeTiles(
        accessLevels[accessLevel],
        requestedScopes,
        accessLevel,
        accessMode,
      ),
    [accessLevels, accessLevel, requestedScopes, accessMode],
  );
  const hasAddableTiles = scopeTiles.some(
    ({ addableScopes }) => addableScopes.length > 0,
  );
  // Only the staff admin endpoint carries admin standing; the server refuses
  // consent there to everyone else, so the notice is not shown elsewhere.
  const showAdminNotice = isAdmin;
  // `state` is optional (RFC 6749 §4.1.1); PKCE is the CSRF protection.
  const requiredParams = [
    'client_id',
    'redirect_uri',
    'code_challenge',
    'code_challenge_method',
    'resource',
  ];
  const hasRequiredParams = requiredParams.every((key) =>
    Boolean(searchParams.get(key)),
  );

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !hasRequiredParams) {
      return;
    }
    const controller = new AbortController();
    setIsLoadingOrganizations(true);
    setSelectedOrganizationId('');
    setOrganizations([]);
    setOrganizationError(null);

    async function loadOrganizations(): Promise<void> {
      try {
        const token = await resolveAuthToken(getToken);
        if (!token) {
          throw new Error(translate('errors.sessionExpired'));
        }
        const available =
          await OrganizationsService.getInstance(token).getMyOrganizations();
        if (controller.signal.aborted) {
          return;
        }
        setOrganizations(available);
        setSelectedOrganizationId(
          available.length > 1 && !isAdmin
            ? ALL_ORGANIZATIONS
            : (available[0]?.id ?? ''),
        );
        if (!available.length) {
          setOrganizationError(translateOrganization('empty'));
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setOrganizationError(
            error instanceof Error
              ? error.message
              : translateOrganization('error'),
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingOrganizations(false);
        }
      }
    }
    void loadOrganizations();
    return () => controller.abort();
  }, [
    getToken,
    hasRequiredParams,
    isAdmin,
    isLoaded,
    isSignedIn,
    translate,
    translateOrganization,
  ]);

  // Offer the selected organization's brands. The choice starts on "All
  // brands"; picking one limits the connection to it.
  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (
      !selectedOrganizationId ||
      selectedOrganizationId === ALL_ORGANIZATIONS
    ) {
      setBrands([]);
      setSelectedBrandId('');
      return;
    }
    const controller = new AbortController();
    setIsLoadingBrands(true);
    setBrands([]);
    setSelectedBrandId('');

    async function loadBrands(): Promise<void> {
      try {
        const token = await resolveAuthToken(getToken);
        if (!token) {
          return;
        }
        const available = await OrganizationsService.getInstance(
          token,
        ).findOrganizationBrands(selectedOrganizationId);
        if (controller.signal.aborted) {
          return;
        }
        setBrands(
          available.map((brand) => ({ id: brand.id, label: brand.label })),
        );
      } catch {
        // No brand list: stay on "All brands".
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingBrands(false);
        }
      }
    }
    void loadBrands();
    return () => controller.abort();
  }, [getToken, selectedOrganizationId]);

  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  // Returning from a native app via the back/forward cache restores this page
  // frozen in its last state; unlock it so the request can be reviewed again.
  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    function handlePageShow(event: PageTransitionEvent): void {
      if (event.persisted) {
        setConsentState({ error: null, isSubmitting: false, result: null });
      }
    }
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  const selectedBrand = brands.find((brand) => brand.id === selectedBrandId);

  // "All" needs a second organization and an endpoint that may switch; the
  // admin endpoint never does.
  const canChooseAllOrganizations = organizations.length > 1 && !isAdmin;
  const isAllOrganizations =
    canChooseAllOrganizations && selectedOrganizationId === ALL_ORGANIZATIONS;
  const defaultOrganization = organizations[0];
  const connectorOrganization = isAllOrganizations
    ? defaultOrganization
    : (organizations.find(({ id }) => id === selectedOrganizationId) ??
      defaultOrganization);
  const callbackUrl = parseCallbackUrl(redirectUri);
  const clientLogo = getClientLogo(clientName, callbackUrl);
  const isCodexLoopback =
    callbackUrl !== null &&
    isHttpLoopback(callbackUrl) &&
    CODEX_CLIENT_NAME_PATTERN.test(clientName);

  /** Ticking covers the whole tile; the access level then narrows what is sent. */
  function toggleAddedTile(key: ConsentTileKey, isAdded: boolean): void {
    const tile = CONSENT_TILES.find((candidate) => candidate.key === key);
    if (!tile) {
      return;
    }
    const tileScopes = getAddableScopes(tile, requestedScopes, accessMode);
    setAddedScopes((current) => [
      ...current.filter((scope) => !tileScopes.includes(scope)),
      ...(isAdded ? tileScopes : []),
    ]);
  }

  async function submitDecision(approved: boolean): Promise<void> {
    if (
      approved &&
      (isLoadingOrganizations ||
        (!isAllOrganizations &&
          !organizations.some(
            (organization) => organization.id === selectedOrganizationId,
          )))
    ) {
      return;
    }
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setConsentState({ error: null, isSubmitting: true, result: null });

    try {
      const token = await resolveAuthToken(getToken);
      if (!token) {
        throw new Error(translate('errors.sessionExpired'));
      }

      const response = await fetch(
        `${EnvironmentService.apiEndpoint}/oauth/authorize/decision`,
        {
          body: JSON.stringify({
            allowOrganizationSwitching:
              approved && isAllOrganizations ? true : undefined,
            approved,
            brandId:
              approved && !isAllOrganizations && selectedBrandId
                ? selectedBrandId
                : undefined,
            client_id: searchParams.get('client_id'),
            code_challenge: searchParams.get('code_challenge'),
            code_challenge_method: searchParams.get('code_challenge_method'),
            // All organizations starts in the first one listed, the one the
            // screen names, so the connection and the screen agree.
            organizationId: approved
              ? isAllOrganizations
                ? defaultOrganization?.id
                : selectedOrganizationId
              : undefined,
            redirect_uri: redirectUri,
            resource: searchParams.get('resource'),
            // Untouched, send the client's own request; a narrower level or an
            // added permission sends exactly the scopes shown.
            scope:
              accessLevel === 'full' && addedScopes.length === 0
                ? requestedScope || undefined
                : accessLevels[accessLevel].join(' '),
            // Forwarded unchanged when the client supplied one; omitted otherwise.
            state: searchParams.get('state') || undefined,
          }),
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          method: 'POST',
          signal: controller.signal,
        },
      );
      const data = (await response.json()) as OAuthDecisionResponse;
      if (!response.ok || !data.redirectUrl) {
        throw new Error(
          data.error_description ||
            data.error ||
            translate('errors.decisionFailed'),
        );
      }
      setConsentState({
        error: null,
        isSubmitting: false,
        result: {
          decision: approved ? 'approved' : 'denied',
          redirectUrl: data.redirectUrl,
        },
      });
      redirectToOAuthClient(data.redirectUrl);
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      setConsentState({
        error:
          error instanceof Error
            ? error.message
            : translate('errors.decisionFailed'),
        isSubmitting: false,
        result: null,
      });
    }
  }

  if (!isLoaded) {
    return <OAuthConsentFallback />;
  }

  // Someone without a session signs in or signs up right here, with every
  // login option. Each path lands back on this card, so a new account skips
  // the web onboarding and the user still approves access once (#6268).
  if (hasRequiredParams && !isSignedIn) {
    return (
      <LoginBetterAuth
        callbackURL={callbackPath}
        description={translate('signIn.description')}
        title={translate('signIn.title', { clientName })}
      />
    );
  }

  const { result } = consentState;

  return (
    <OAuthConsentLayout
      description={translate('description')}
      footer={translate('footer')}
      isWide
      title={translate('title')}
    >
      <div className="space-y-6">
        {!hasRequiredParams ? (
          <div className="space-y-2">
            <h2 className="font-semibold">{translate('invalid.title')}</h2>
            <p className="text-sm text-muted-foreground">
              {translate('invalid.description')}
            </p>
          </div>
        ) : result ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <h2 className="font-semibold">
                {result.decision === 'approved'
                  ? translate('result.approvedTitle')
                  : translate('result.deniedTitle')}
              </h2>
              <p className="text-sm text-muted-foreground">
                {translate('result.description', { clientName })}
              </p>
            </div>
            <Button asChild className="w-full" withWrapper={false}>
              <a href={result.redirectUrl}>
                {translate('result.returnAction', { clientName })}
                <ArrowUpRight className="size-4" />
              </a>
            </Button>
          </div>
        ) : (
          <>
            <OAuthConsentColumns>
              <OAuthConsentColumn>
                <OAuthClientCard
                  detail={translate('request.returnsTo', {
                    host: getCallbackHost(
                      callbackUrl,
                      translate('callbackHost.unknownClient'),
                    ),
                  })}
                  icon={<Lock className="size-4 text-muted-foreground" />}
                  label={translate('request.clientLabel')}
                  logoSrc={clientLogo}
                  name={clientName}
                />

                {isLoadingOrganizations ? (
                  <InlineMessage tone="muted">
                    {translateOrganization('loading')}
                  </InlineMessage>
                ) : organizationError ? (
                  <InlineMessage tone="error">
                    {organizationError}
                  </InlineMessage>
                ) : organizations.length === 1 ? (
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium">
                      {translateOrganization('label')}
                    </p>
                    <p className="text-sm">{organizations[0].label}</p>
                  </div>
                ) : (
                  <SelectField
                    isDisabled={consentState.isSubmitting}
                    isTextCaseKept
                    label={translateOrganization('label')}
                    name="consent-organization"
                    placeholder={translateOrganization('placeholder')}
                    value={selectedOrganizationId || undefined}
                    onChange={(event) => {
                      setSelectedOrganizationId(event.target.value);
                    }}
                  >
                    {organizations.map((organization) => (
                      <option key={organization.id} value={organization.id}>
                        {organization.label}
                      </option>
                    ))}
                    {canChooseAllOrganizations && (
                      <option value={ALL_ORGANIZATIONS}>
                        {translateOrganization('all.label')}
                      </option>
                    )}
                  </SelectField>
                )}

                <div className="space-y-1.5">
                  <SelectField
                    isDisabled={
                      consentState.isSubmitting ||
                      isLoadingBrands ||
                      !selectedOrganizationId ||
                      isAllOrganizations
                    }
                    isTextCaseKept
                    label={translateBrand('label')}
                    name="consent-brand"
                    value={selectedBrandId}
                    onChange={(event) => {
                      setSelectedBrandId(event.target.value);
                    }}
                  >
                    <option value="">{translateBrand('allBrands')}</option>
                    {brands.map((brand) => (
                      <option key={brand.id} value={brand.id}>
                        {brand.label}
                      </option>
                    ))}
                  </SelectField>
                </div>

                {availableAccessLevels.length > 1 && (
                  <SelectField
                    isDisabled={consentState.isSubmitting}
                    label={translate('access.label')}
                    name="consent-access-level"
                    value={accessLevel}
                    onChange={(event) => {
                      setSelectedAccessLevel(event.target.value as AccessLevel);
                    }}
                  >
                    {availableAccessLevels.map((level) => (
                      <option key={level} value={level}>
                        {translate(`access.levels.${level}`)}
                      </option>
                    ))}
                  </SelectField>
                )}
              </OAuthConsentColumn>

              <OAuthConsentColumn>
                <div className="space-y-3">
                  <p className="text-sm font-medium">
                    {translate('request.scopesLabel', { clientName })}
                  </p>
                  <ul className="grid grid-cols-3 gap-2">
                    {scopeTiles.map(
                      ({
                        addableScopes,
                        icon: Icon,
                        isDisabled,
                        isGranted,
                        key,
                      }) => {
                        const isAddable = addableScopes.length > 0;
                        // A label makes the whole tile tick its checkbox.
                        const TileBody = isAddable ? 'label' : 'div';
                        return (
                          <Card
                            aria-disabled={isDisabled || undefined}
                            as="li"
                            className={cn(isDisabled && 'opacity-40')}
                            key={key}
                            padding={CardPadding.SM}
                            variant={CardVariant.BORDERED}
                          >
                            <TileBody
                              className={cn(
                                'flex flex-col gap-2',
                                isAddable && 'cursor-pointer',
                              )}
                            >
                              <span className="flex items-center justify-between">
                                <CardIcon
                                  as="span"
                                  tone={isGranted ? 'primary' : 'muted'}
                                  size="xs"
                                  icon={
                                    <Icon
                                      aria-hidden="true"
                                      className="size-3.5"
                                    />
                                  }
                                />
                                {isAddable && (
                                  <Checkbox
                                    isChecked={isGranted}
                                    isDisabled={consentState.isSubmitting}
                                    name={`consent-add-${key}`}
                                    onChange={(event) =>
                                      toggleAddedTile(key, event.target.checked)
                                    }
                                  />
                                )}
                              </span>
                              <span className="text-sm">
                                {translateTiles(key)}
                              </span>
                            </TileBody>
                          </Card>
                        );
                      },
                    )}
                  </ul>
                  {hasAddableTiles && (
                    <p className="text-sm text-muted-foreground">
                      {translate('request.addHint', { clientName })}
                    </p>
                  )}
                </div>

                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Building2 aria-hidden="true" className="size-4 shrink-0" />
                  {isAllOrganizations
                    ? translateOrganization('all.description', {
                        count: organizations.length,
                        organization: organizations[0]?.label ?? '',
                      })
                    : selectedBrand
                      ? translateBrand('onlyBrandDescription', {
                          brand: selectedBrand.label,
                          organization:
                            organizations.find(
                              (organization) =>
                                organization.id === selectedOrganizationId,
                            )?.label ?? '',
                        })
                      : translateBrand('allBrandsDescription', {
                          organization:
                            organizations.find(
                              (organization) =>
                                organization.id === selectedOrganizationId,
                            )?.label ?? '',
                        })}
                </p>

                {isClaude && connectorOrganization && (
                  <div className="flex items-center gap-3 rounded-lg border border-dashed border-border px-3 py-2.5 text-sm">
                    <CardIcon
                      as="span"
                      tone="primary"
                      size="sm"
                      icon={Sparkles}
                    />
                    <span className="min-w-0 flex-1">
                      {translate('request.mediaInvite')}
                    </span>
                    <Button
                      asChild
                      variant={ButtonVariant.SECONDARY}
                      withWrapper={false}
                    >
                      <Link
                        href={createOrganizationAppRoute(
                          connectorOrganization.slug,
                          getConnectorsLandingPath('agents'),
                        )}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        {translate('request.mediaInviteAction')}
                        <ArrowUpRight className="size-4" />
                      </Link>
                    </Button>
                  </div>
                )}

                {showAdminNotice && (
                  <p className="text-sm text-muted-foreground">
                    {translate('request.adminNotice')}
                  </p>
                )}
              </OAuthConsentColumn>
            </OAuthConsentColumns>

            {consentState.error && (
              <InlineMessage tone="error">{consentState.error}</InlineMessage>
            )}

            {isCodexLoopback && (
              <p className="text-sm text-muted-foreground">
                {translate('request.codexHandoff', { host: callbackUrl.host })}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <Button
                className="w-full"
                disabled={consentState.isSubmitting}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
                onClick={() => submitDecision(false)}
              >
                {translate('request.actions.deny')}
              </Button>
              <Button
                className="w-full"
                disabled={
                  consentState.isSubmitting ||
                  isLoadingOrganizations ||
                  !selectedOrganizationId
                }
                withWrapper={false}
                onClick={() => submitDecision(true)}
              >
                {consentState.isSubmitting
                  ? translate('request.actions.authorizing')
                  : translate('request.actions.authorize')}
              </Button>
            </div>
          </>
        )}
      </div>
    </OAuthConsentLayout>
  );
}
