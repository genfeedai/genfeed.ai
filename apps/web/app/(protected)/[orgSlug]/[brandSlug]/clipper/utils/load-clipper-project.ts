import type { ClipperApiService } from '../services/clipper-api.service';

export async function loadClipperProject(
  client: ClipperApiService,
  projectId: string,
  signal: AbortSignal,
) {
  const [data, hookApproval] = await Promise.all([
    client.getProject(projectId, signal),
    client.getHookApproval(projectId, signal),
  ]);
  const highlightsResponse =
    data.status === 'analyzed'
      ? await client.getHighlights(projectId, signal)
      : null;
  return { data, hookApproval, highlightsResponse };
}
