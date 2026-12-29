import { pathToFileURL } from 'node:url';

import config from '../../apps/mobile/app.config.js';

export async function verifyProductionApi(
  request = fetch,
  trialEnabled = config.expo.extra.guestTrialEnabled,
) {
  async function get(path) {
    const response = await request(`https://api.genfeed.ai/v1/${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok)
      throw new Error(`Production ${path} returned ${response.status}`);
    return response.json();
  }
  const health = await get('health/ready');
  if (health.service !== 'api' || health.status !== 'ready')
    throw new Error('Production API is not ready');
  const spec = await get('openapi.json');
  const required = ['agent/threads/turns', 'images', 'videos', 'posts'];
  if (trialEnabled) required.push('public/guest-images');
  if (!spec.paths?.['/v1/auth/bootstrap']?.get?.responses)
    throw new Error('Production auth bootstrap endpoint is missing');
  for (const route of required) {
    if (!spec.paths?.[`/v1/${route}`]?.post?.responses)
      throw new Error(`Production ${route} endpoint is missing`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await verifyProductionApi();
}
