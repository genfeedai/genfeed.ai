/**
 * One post usually goes out to several networks from the same composer
 * submit, and each channel is its own post row. A creator's profile shows the
 * set once, as a post group. Rows that share a `groupId` are one group; the
 * rest, which are older posts or posts made one channel at a time, are paired
 * by what they say and when they went live: the same opening text within two
 * days, on different channels.
 */

const HTML_TAG_PATTERN = /<[^>]+>/g;
const HTML_ENTITY_PATTERN = /&(?:nbsp|amp|lt|gt|quot|#39);/g;
const WHITESPACE_PATTERN = /\s+/g;
const HTML_ENTITIES: Record<string, string> = {
  '&#39;': "'",
  '&amp;': '&',
  '&gt;': '>',
  '&lt;': '<',
  '&nbsp;': ' ',
  '&quot;': '"',
};

/** Characters of opening text two posts must share to be the same post. */
const CROSS_POST_TEXT_PREFIX_LENGTH = 80;
/** How far apart two channels may have gone live and still be one post. */
const CROSS_POST_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

export interface CrossPostCandidate {
  createdAt?: Date | string | null;
  description?: string | null;
  id: string;
  platform?: string | null;
  publishedAt?: Date | string | null;
  url?: string | null;
}

export interface PublicCrossPost {
  platform: string;
  url: string;
}

/** Raw characters read first; a caption with more is only read whole if they are not enough. */
const CROSS_POST_SCAN_LENGTH = 240;
/** The longest entity the key decodes, `&nbsp;`. */
const LONGEST_ENTITY_LENGTH = 6;

function normaliseCaption(description: string): string {
  return description
    .replace(HTML_TAG_PATTERN, ' ')
    .replace(HTML_ENTITY_PATTERN, (entity) => HTML_ENTITIES[entity] ?? ' ')
    .replace(WHITESPACE_PATTERN, ' ')
    .trim()
    .toLowerCase();
}

/**
 * The start of a long caption, cut where it stops being the same text the
 * whole caption would give: before a tag or entity that is still open.
 */
function exactCaptionHead(description: string): string {
  let head = description.slice(0, CROSS_POST_SCAN_LENGTH);
  const openTag = head.indexOf('<', head.lastIndexOf('>') + 1);
  if (openTag >= 0) head = head.slice(0, openTag);
  const openEntity = head.lastIndexOf('&');
  if (
    openEntity >= head.length - LONGEST_ENTITY_LENGTH &&
    !head.includes(';', openEntity)
  ) {
    head = head.slice(0, openEntity);
  }
  return head;
}

/** The opening text of a caption, without markup, case or spacing. */
export function crossPostTextKey(
  description: string | null | undefined,
): string {
  const caption = description ?? '';
  if (caption.length > CROSS_POST_SCAN_LENGTH) {
    // Most of a long caption never reaches the key. Read its start, and the
    // whole of it only when the start is mostly markup.
    const head = normaliseCaption(exactCaptionHead(caption));
    if (head.length > CROSS_POST_TEXT_PREFIX_LENGTH) {
      return head.slice(0, CROSS_POST_TEXT_PREFIX_LENGTH);
    }
  }
  return normaliseCaption(caption).slice(0, CROSS_POST_TEXT_PREFIX_LENGTH);
}

function liveAt(post: CrossPostCandidate): number {
  const value = post.publishedAt ?? post.createdAt;
  return value ? new Date(value).getTime() : Number.NaN;
}

/** Posts compared when grouping, with the shared id the composer stamped. */
export interface PostGroupCandidate extends CrossPostCandidate {
  groupId?: string | null;
}

/** One post as it goes out on several networks. `members` includes the lead. */
export interface PublicPostGroup {
  lead: PostGroupCandidate;
  members: PostGroupCandidate[];
}

interface OpenGroup {
  keys: Set<string>;
  members: PostGroupCandidate[];
  platforms: Set<string>;
}

const NATIVE_PLATFORM = 'genfeed';

function isWithinWindow(group: OpenGroup, at: number): boolean {
  return group.members.some((member) => {
    const memberAt = liveAt(member);
    return (
      Number.isFinite(memberAt) &&
      Math.abs(memberAt - at) <= CROSS_POST_WINDOW_MS
    );
  });
}

/** The native Genfeed post if the group has one, else the first one published. */
function pickLead(members: readonly PostGroupCandidate[]): PostGroupCandidate {
  return (
    members.find((member) => member.platform === NATIVE_PLATFORM) ?? members[0]
  );
}

/**
 * Sets the posts of a profile into post groups. A post joins the group of its
 * `groupId`; one without a group, or whose group is not yet open, joins an
 * open group that has the same opening text, went live within two days and
 * does not already have a post on its channel; otherwise it starts a group.
 * Posts are read oldest first, so the lead of a group of network posts is the
 * one published first, and a native Genfeed post leads whatever it is in.
 */
export function groupPublicPosts(
  posts: readonly PostGroupCandidate[],
): PublicPostGroup[] {
  const ordered = [...posts].sort((left, right) => {
    const l = liveAt(left);
    const r = liveAt(right);
    if (Number.isNaN(l)) return Number.isNaN(r) ? 0 : 1;
    if (Number.isNaN(r)) return -1;
    return l - r;
  });
  const groups: OpenGroup[] = [];
  const byGroupId = new Map<string, OpenGroup>();
  const byKey = new Map<string, OpenGroup[]>();

  const add = (group: OpenGroup, post: PostGroupCandidate, key: string) => {
    group.members.push(post);
    if (post.platform) group.platforms.add(post.platform);
    if (key && !group.keys.has(key)) {
      group.keys.add(key);
      const sameKey = byKey.get(key);
      if (sameKey) sameKey.push(group);
      else byKey.set(key, [group]);
    }
    if (post.groupId) byGroupId.set(post.groupId, group);
  };

  for (const post of ordered) {
    const key = crossPostTextKey(post.description);
    const at = liveAt(post);
    let target = post.groupId ? byGroupId.get(post.groupId) : undefined;
    if (!target && key && Number.isFinite(at)) {
      target = byKey
        .get(key)
        ?.find(
          (group) =>
            (!post.platform || !group.platforms.has(post.platform)) &&
            isWithinWindow(group, at),
        );
    }
    if (!target) {
      target = { keys: new Set(), members: [], platforms: new Set() };
      groups.push(target);
    }
    add(target, post, key);
  }

  return groups.map((group) => ({
    lead: pickLead(group.members),
    members: group.members,
  }));
}

/** Every post of a group that is not its lead: these never get a card of their own. */
export function nonLeadPostIds(groups: readonly PublicPostGroup[]): string[] {
  return groups.flatMap((group) =>
    group.members.flatMap((member) =>
      member.id === group.lead.id ? [] : [member.id],
    ),
  );
}

/**
 * Where the rest of a group went live, one link per channel, for the post
 * with `postId`. Genfeed's own copy has no link on a network and is left out.
 */
export function crossPostsOfGroup(
  group: PublicPostGroup,
  postId: string,
): PublicCrossPost[] {
  const byPlatform = new Map<string, PublicCrossPost>();
  const self = group.members.find((member) => member.id === postId);
  for (const member of group.members) {
    if (
      member.id === postId ||
      !member.platform ||
      !member.url ||
      member.platform === NATIVE_PLATFORM ||
      member.platform === self?.platform ||
      byPlatform.has(member.platform)
    ) {
      continue;
    }
    byPlatform.set(member.platform, {
      platform: member.platform,
      url: member.url,
    });
  }
  return [...byPlatform.values()];
}
