import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import config from '../../apps/mobile/app.config.js';

const BUILD_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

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

export function submissionId(builds, projectId, sha) {
  const build = builds?.[0];
  if (
    !Array.isArray(builds) ||
    builds.length !== 1 ||
    !BUILD_ID.test(build?.id) ||
    build.status !== 'FINISHED' ||
    build.platform !== 'IOS' ||
    build.distribution !== 'STORE' ||
    build.buildProfile !== 'production' ||
    build.appIdentifier !== 'ai.genfeed.mobile' ||
    !projectId ||
    build.app?.id !== projectId ||
    !sha ||
    build.gitCommitHash !== sha
  )
    throw new Error(
      'Expected exactly one completed production iOS build for this project and commit',
    );
  return build.id;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await verifyProductionApi();
  if (process.argv[2]) {
    const builds = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    process.stdout.write(
      submissionId(builds, process.env.EXPO_PROJECT_ID, process.env.GITHUB_SHA),
    );
  }
}
