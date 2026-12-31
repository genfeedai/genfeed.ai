import {
  getMcpSupportedScopes,
  type resolveMcpAccessModeForResource,
} from '@genfeedai/helpers/integrations/mcp-resource.helper';
import {
  BadgeCheck,
  BarChart3,
  BookOpen,
  Bot,
  CalendarClock,
  Clapperboard,
  Coins,
  Image as ImageIcon,
  Inbox,
  Link2,
  type LucideIcon,
  Megaphone,
  MessageSquareText,
  Newspaper,
  Palette,
  PenLine,
  Scissors,
  Settings,
  StickyNote,
  SwatchBook,
  TrendingUp,
  Video,
  Wand2,
  Workflow,
} from 'lucide-react';
import type { ConsentScopeTile } from '@/features/auth/props/consent-permission-list.props';

const WHITESPACE_RUN_PATTERN = /\s+/;

export type AccessLevel = 'full' | 'drafts' | 'read';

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

/** Scopes that write posts. The API lets each one read posts and accounts. */
const POSTING_SCOPES: readonly string[] = [
  'posts:draft',
  'posts:schedule',
  'posts:approve',
  'posts:publish',
];
const POSTING_READ_SCOPES: readonly string[] = [
  'posts:read',
  'credentials:read',
];

/**
 * What the server would grant: the request, under the endpoint's own list. The
 * reads that come with posting are named, so read-only access keeps them.
 */
export function getRequestedScopes(
  scope: string | null,
  accessMode: ReturnType<typeof resolveMcpAccessModeForResource>,
): string[] {
  const ceiling = getMcpSupportedScopes(accessMode);
  const requested = scope?.split(WHITESPACE_RUN_PATTERN) ?? ceiling;
  const isPosting = requested.some((name) => POSTING_SCOPES.includes(name));
  return Array.from(
    new Set([...requested, ...(isPosting ? POSTING_READ_SCOPES : [])]),
  ).filter((candidate) => ceiling.includes(candidate));
}

/**
 * The access levels a user can pick, narrowest last. A level is offered only
 * when it differs from the one above it, so a client that already asks for
 * read-only access gets no dropdown choice to make.
 */
export function getAccessLevels(
  requested: string[],
): Record<AccessLevel, string[]> {
  const drafts = requested.filter(
    (scope) => !BEYOND_DRAFTS_SCOPES.includes(scope),
  );
  const read = requested.filter((scope) => scope.endsWith(':read'));
  return { drafts, full: requested, read };
}

export function getAvailableAccessLevels(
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

export type ConsentTileKey =
  | 'accounts'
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
  | 'posts'
  | 'prompts'
  | 'publishing'
  | 'scheduling'
  | 'settings'
  | 'skills'
  | 'trends'
  | 'videos'
  | 'workflows';

/** One tile per capability; it is on when any of its scopes is granted. */
export const CONSENT_TILES: {
  icon: LucideIcon;
  isCreation?: boolean;
  key: ConsentTileKey;
  scopes: string[];
}[] = [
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
  { icon: StickyNote, key: 'posts', scopes: ['posts:read'] },
  { icon: Link2, key: 'accounts', scopes: ['credentials:read'] },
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

type ConsentTile = (typeof CONSENT_TILES)[number];

/**
 * What the user may add to each tile the client asked nothing for. Clients keep
 * sending the permission list they first learned, so a newer permission is
 * missing from their request however often they reconnect. Each one starts
 * unticked: only the user adds it.
 */
export function getAddableScopes(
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
 * Every tile is always returned: one the chosen access level or endpoint
 * cannot grant is marked disabled instead of removed.
 */
export function getScopeTiles(
  granted: string[],
  requested: string[],
  accessLevel: AccessLevel,
  accessMode: ReturnType<typeof resolveMcpAccessModeForResource>,
): ConsentScopeTile[] {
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
