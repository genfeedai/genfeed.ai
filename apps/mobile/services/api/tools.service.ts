import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { apiRequest } from '@/services/api/base-http.service';
import { loadRequestScope } from '@/services/api/request-scope';

export const collections = {
  discovery: [
    `${API_ENDPOINTS.TRENDS}/discovery`,
    'Trending topics',
    'Draft a post about',
  ],
  ads: [
    API_ENDPOINTS.SAVED_ADS,
    'Saved ads',
    'Suggest three ad variations for',
  ],
  messages: [API_ENDPOINTS.MESSAGES, 'Conversations', 'Draft a reply to'],
  newsletter: ['/newsletters', 'Issues', 'Draft a newsletter about'],
  storyboard: ['storyboard-runs', 'Storyboards', 'Plan a shot list for'],
  turbo: [
    API_ENDPOINTS.TURBO_RUNS,
    'Production runs',
    'Plan a batch of posts for',
  ],
  motion: [
    '/visual-projects/projects',
    'Visual projects',
    'Write an animation brief for',
  ],
  clipper: [
    '/clipper-projects',
    'Clip projects',
    'Suggest highlight ideas for',
  ],
  editor: [
    API_ENDPOINTS.EDITOR_PROJECTS,
    'Video projects',
    'Outline a video edit for',
  ],
  workflows: [API_ENDPOINTS.WORKFLOWS, 'Workflows', 'Plan a workflow for'],
} as const;
export type Collection = keyof typeof collections;
export interface ToolItem {
  id: string;
  title: string;
  summary: string;
  detail: string;
}
function text(...values: unknown[]) {
  for (const v of values)
    if (typeof v === 'string' && v.trim()) return v.trim();
  return '';
}
function toItem(row: unknown, index: number): ToolItem {
  if (!isRecord(row) || typeof row.id !== 'string')
    throw new Error('Invalid item received.');
  const a = isRecord(row.attributes) ? row.attributes : row;
  const config = isRecord(a.config) ? a.config : {};
  const meta = isRecord(a.metadata) ? a.metadata : {};
  const progress =
    typeof a.totalCount === 'number'
      ? `${a.completedCount ?? 0} of ${a.totalCount} complete`
      : '';
  return {
    id: row.id,
    title:
      text(
        a.title,
        a.topic,
        a.name,
        a.label,
        a.subject,
        a.participantName,
        a.participantHandle,
        a.senderName,
        a.senderHandle,
        config.name,
        a.sourceContentTitle,
        a.prompt,
        progress,
        a.platform,
      ) || `Item ${index + 1}`,
    summary: [
      text(a.platform, a.advertiserName, a.type),
      text(a.status),
      typeof a.mentions === 'number' ? `${a.mentions} mentions` : '',
      typeof a.unreadCount === 'number' && a.unreadCount
        ? `${a.unreadCount} unread`
        : '',
      text(a.updatedAt, a.createdAt).slice(0, 10),
    ]
      .filter(Boolean)
      .join(' · '),
    detail: text(
      a.latestMessageText,
      a.body,
      a.description,
      a.content,
      a.brief,
      a.caption,
      meta.sampleContent,
      a.text,
      a.prompt,
      config.sourceUrl,
    ),
  };
}
export async function loadToolItems(
  token: string,
  tool: Collection,
  conversation?: string,
) {
  const { brandId } = await loadRequestScope(token);
  let endpoint: string = collections[tool][0];
  let params: Record<string, string | number> = { brandId };
  if (tool === 'storyboard') {
    endpoint = `brands/${encodeURIComponent(brandId)}/storyboard-runs`;
    params = { limit: 20 };
  } else if (tool === 'editor') params = { brandId, sort: '-updatedAt' };
  else if (tool === 'messages' && conversation) {
    endpoint += `/${encodeURIComponent(conversation)}/messages`;
    params = { brandId, limit: 50 };
  }
  const result = await apiRequest<unknown>(token, endpoint, { params });
  const rows = isRecord(result)
    ? tool === 'discovery'
      ? result.trends
      : result.data
    : null;
  if (!Array.isArray(rows)) throw new Error('Could not read the app data.');
  return rows.map(toItem);
}
