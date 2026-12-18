import { TargetExecutionState } from '@genfeedai/contracts';
import { apiRequest } from '@/services/api/base-http.service';
import { loadRequestScope } from '@/services/api/request-scope';

export const networks = {
  instagram: ['Instagram', 'instagram.com', 'facebook.com'],
  twitter: ['X', 'x.com', 'twitter.com'],
  linkedin: ['LinkedIn', 'linkedin.com'],
  facebook: ['Facebook', 'facebook.com'],
  threads: ['Threads', 'threads.net', 'threads.com', 'instagram.com'],
  tiktok: ['TikTok', 'tiktok.com'],
  youtube: ['YouTube', 'accounts.google.com'],
} as const;
export type Network = keyof typeof networks;
type Credential = {
  id: string;
  attributes: { label?: string; username?: string; platform: string };
};
type Readiness = {
  credentialId?: string;
  canSchedule: boolean;
  providerKey: string;
};
export async function fetchAccounts(token: string) {
  const scope = await loadRequestScope(token);
  const [accounts, readiness] = await Promise.all([
    apiRequest<{ data: Credential[] }>(token, 'credentials', {
      params: { ...scope, limit: 100 },
    }),
    apiRequest<Readiness[]>(
      token,
      'credentials/brand/' +
        encodeURIComponent(scope.brandId) +
        '/publishing-readiness',
    ),
  ]);
  return {
    data: accounts.data.map(({ id, attributes }) => {
      const platform = attributes.platform.toLowerCase();
      const name = Object.hasOwn(networks, platform)
        ? networks[platform as Network][0]
        : platform;
      return {
        id,
        platform,
        label: `${name} · ${attributes.username || attributes.label || id}`,
        ready: readiness.some(
          (row) => row.credentialId === id && row.canSchedule === true,
        ),
        brandId: scope.brandId,
      };
    }),
  };
}
type Account = Awaited<ReturnType<typeof fetchAccounts>>['data'][number];

export async function connectionUrl(token: string, network: Network) {
  const { brandId } = await loadRequestScope(token);
  const result = await apiRequest<{ data: { attributes: { url: string } } }>(
    token,
    `services/${network}/connect`,
    { method: 'POST', body: { brandId } },
  );
  const url = new URL(result.data.attributes.url);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !networks[network]
      .slice(1)
      .some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
      )
  )
    throw new Error('Unrecognized sign-in link.');
  return url.href;
}

export async function schedulePost(
  token: string,
  account: Account,
  description: string,
  date: Date,
  mediaId?: string,
) {
  const scope = await loadRequestScope(token);
  if (!account.ready || account.brandId !== scope.brandId)
    throw new Error('Choose a connected account for this brand.');
  if (!(date.getTime() > Date.now())) throw new Error('Choose a future time.');
  if (!description.trim()) throw new Error('Enter a caption.');
  return apiRequest(token, 'posts', {
    method: 'POST',
    body: {
      brandId: scope.brandId,
      credentialId: account.id,
      description: description.trim(),
      label: description.trim().slice(0, 60),
      ingredients: mediaId ? [mediaId] : [],
      scheduledDate: date.toISOString(),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    },
  });
}
