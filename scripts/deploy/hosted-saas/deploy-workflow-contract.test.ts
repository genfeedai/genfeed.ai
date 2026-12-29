import { describe, expect, test } from 'bun:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

const workflow = (name: string): Promise<string> =>
  Bun.file(`../../../.github/workflows/${name}`).text();
const turboConfig = (): Promise<string> =>
  Bun.file('../../../turbo.json').text();

describe('hosted SaaS Vercel deployment contract', () => {
  test('deploys only this repository and its three Genfeed frontends', async () => {
    const vercel = await workflow('_deploy-hosted-saas-vercel.yml');
    const deploy = await workflow('deploy-hosted-saas.yml');
    const release = await workflow('release.yml');
    expect(vercel).toContain(`'["app","web","docs"]') }}`);
    expect(vercel).toContain('FRONTEND_REPOSITORY: ${{ github.repository }}');
    for (const content of [vercel, deploy, release]) {
      expect(content).not.toContain('marketplace_source_sha');
      expect(content).not.toContain('MARKETPLACE_DEPLOY_TOKEN');
      expect(content).not.toContain('genfeedai/shop.genfeed.ai');
    }
    expect(vercel).toContain('Require Vercel token');
    expect(vercel).toContain('Require selected Vercel project ids');
  });

  test('isolates the optional display input to the trusted marketing build', async () => {
    const stage = await workflow('_deploy-hosted-saas-vercel.yml');
    const begin = stage.indexOf(
      '- name: Check marketing display configuration',
    );
    const end = stage.indexOf('- name: Build ${{ matrix.label }}');
    expect(begin).toBeGreaterThan(stage.indexOf('environment: production'));
    expect(end).toBeGreaterThan(begin);
    const reader = stage.slice(begin, end);
    expect(reader).toContain("matrix.label == 'web'");
    expect(reader).toContain('refs/heads/master');
    expect(reader).toContain(
      'repositories: ${{ secrets.MARKETING_CONTENT_REPOSITORY }}',
    );
    expect(reader).toContain('permission-contents: read');
    expect(reader).toContain('TURBO_CACHE=local:rw');
    expect(reader).toContain(
      'bun apps/marketing/scripts/import-gift-content.ts',
    );
    expect(await workflow('deploy-preview-frontend.yml')).not.toContain(
      'MARKETING_CONTENT_',
    );
  });

  test('resolves Vercel project ids after the production environment, not in matrix', async () => {
    const vercel = await workflow('_deploy-hosted-saas-vercel.yml');
    const matrix = vercel.slice(
      vercel.indexOf('strategy:'),
      vercel.indexOf('env:'),
    );

    expect(matrix).not.toContain('vars.VERCEL_PROJECT_');
  });

  test('gates Genfeed frontends only on the Genfeed API release', async () => {
    const core = await workflow('_deploy-hosted-saas-core.yml');
    expect(core).toContain(
      '    needs: [deploy, deploy-vercel-frontends, verify-frontend-compatibility]',
    );
    expect(core).toContain(
      "((inputs.target == 'everything' && needs.deploy.result == 'success')",
    );
    expect(core).not.toContain('deploy-marketplace-api');
    expect(core).not.toContain('marketplace_source_sha');
    expect(core).not.toContain('MARKETPLACE_DEPLOY_TOKEN');
  });

  test('stages frontends alongside the API and promotes them only after it is live', async () => {
    const core = await workflow('_deploy-hosted-saas-core.yml');
    const stage = await workflow('_deploy-hosted-saas-vercel.yml');
    const promote = await workflow('_deploy-hosted-saas-vercel-promote.yml');
    const stageJob = core.slice(
      core.indexOf('  deploy-vercel-frontends:'),
      core.indexOf('  promote-vercel-frontends:'),
    );

    // Staging starts with the API rollout instead of waiting for it.
    expect(stageJob).not.toContain('needs:');
    // Staging must never put the new build in front of users.
    expect(stage).toContain('vercel deploy --prebuilt --prod --skip-domain');
    expect(stage).not.toContain('vercel promote');
    expect(stage).not.toContain('serwist/sw.js');
    // Promotion reuses the staged build and serves it only after promote.
    expect(promote).toContain('vercel promote "${STAGED_URL}"');
    expect(promote).not.toContain('vercel build');
    expect(promote).not.toContain('vercel deploy');
    expect(promote).toContain('environment: production');
    // The smoke and image promotion wait for the live frontends.
    expect(core).toContain(
      'needs: [deploy, deploy-vercel-frontends, promote-vercel-frontends]',
    );
    expect(core).toContain(
      'needs: [deploy, deploy-vercel-frontends, promote-vercel-frontends, post-deploy-smoke]',
    );
  });

  test('stabilizes metadata clients before rolling authenticated Files', async () => {
    const core = await workflow('_deploy-hosted-saas-core.yml');
    const clients = core.indexOf('- name: Roll metadata clients before Files');
    const clientsWait = core.indexOf(
      '- name: Wait for metadata clients stable',
    );
    const files = core.indexOf('- name: Roll Files after metadata clients');
    const servicesWait = core.indexOf('- name: Wait for services stable');
    const redisAuth = core.indexOf('- name: Require Redis TLS and AUTH');

    expect(clients).toBeGreaterThan(-1);
    expect(clientsWait).toBeGreaterThan(clients);
    expect(files).toBeGreaterThan(clientsWait);
    expect(servicesWait).toBeGreaterThan(files);
    expect(redisAuth).toBeGreaterThan(servicesWait);
    expect(core.slice(clients, clientsWait)).toContain(
      `-exclude='module.service["files"]'`,
    );
    expect(core.slice(clients, clientsWait)).toContain(
      '-exclude=aws_elasticache_replication_group.redis',
    );
    expect(core.slice(clientsWait, files)).toContain(
      `map(select(. != "files")) | join(",")`,
    );
    expect(core.slice(clientsWait, files)).toContain('--services "$SERVICES"');
    expect(core.slice(clientsWait, files)).toContain('set -euo pipefail');
    expect(core.slice(files, servicesWait)).not.toContain(
      `-exclude='module.service["files"]'`,
    );
    expect(core.slice(files, servicesWait)).toContain(
      '-exclude=aws_elasticache_replication_group.redis',
    );
    expect(core).toContain("steps.wait-metadata-clients.outcome == 'failure'");
  });

  test('lets the Sentry build plugin see its token through turbo strict env mode', async () => {
    for (const workspace of ['web', 'marketing']) {
      const turbo = await Bun.file(
        `../../../apps/${workspace}/turbo.json`,
      ).text();
      expect(turbo).toContain('"SENTRY_AUTH_TOKEN"');
      // A hashed secret would also bust the remote cache on every rotation.
      expect(turbo).not.toMatch(/"env": \[[^\]]*SENTRY_AUTH_TOKEN/);
    }
  });

  test('routes the production app auth proxy through the public API', async () => {
    const vercel = await workflow('_deploy-hosted-saas-vercel.yml');
    const core = await workflow('_deploy-hosted-saas-core.yml');
    const turbo = await turboConfig();

    expect(vercel).toContain(`DOMAIN: \${{ vars.DOMAIN }}`);
    const appEnvFilter = vercel.match(
      /awk '!\/\^\(([^)]+)\)=\/' "\$\{env_file\}\.tmp" > "\$\{env_file\}\.app"/,
    );
    expect(appEnvFilter?.[1]?.split('|')).toContain('API_URL');
    expect(vercel).toContain(`printf 'API_URL=https://api.%s\\n' "$DOMAIN"`);
    expect(turbo).toContain(
      `"env": ["API_URL", "E2E_COVERAGE", "NEXT_PUBLIC_*", "NODE_ENV"]`,
    );
    expect(core).toContain(
      `app-auth-proxy|https://\${APP_HOST}/v1/auth/get-session|null`,
    );
  });

  test('fails closed unless the production app receives valid self-serve prices', async () => {
    const vercel = await workflow('_deploy-hosted-saas-vercel.yml');

    expect(vercel).toContain(
      `STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: \${{ vars.STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY }}`,
    );
    expect(vercel).toContain(
      `NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY=%s\\n`,
    );
    expect(vercel).toContain(
      `NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY|NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY)=/`,
    );
    expect(vercel).toContain('Production Scale checkout is not configured.');
    expect(vercel).toContain(
      `printf '%s' "$STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY" | grep -Eq '^price_[A-Za-z0-9]+$'`,
    );
    expect(vercel).toContain("'^price_[A-Za-z0-9]+$'");
    expect(vercel).not.toContain(
      'echo "$STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY"',
    );
  });

  test('passes the Creator price to the app only when it is a valid price id', async () => {
    const vercel = await workflow('_deploy-hosted-saas-vercel.yml');

    expect(vercel).toContain(
      `STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY: \${{ vars.STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY }}`,
    );
    expect(vercel).toContain(
      `NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY=%s\\n`,
    );
    expect(vercel).toContain(
      `printf '%s' "$STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY" | grep -Eq '^price_[A-Za-z0-9]+$'`,
    );
    expect(vercel).toContain('Production Creator checkout is misconfigured.');
    expect(vercel).not.toContain(
      'echo "$STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY"',
    );
  });

  test('passes the Team price to the app only when it is a valid price id', async () => {
    const vercel = await workflow('_deploy-hosted-saas-vercel.yml');

    expect(vercel).toContain(
      `STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY: \${{ vars.STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY }}`,
    );
    expect(vercel).toContain(
      `NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY=%s\\n`,
    );
    expect(vercel).toContain(
      `printf '%s' "$STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY" | grep -Eq '^price_[A-Za-z0-9]+$'`,
    );
    expect(vercel).toContain('Production Team checkout is misconfigured.');
    expect(vercel).not.toContain(
      'echo "$STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY"',
    );
  });
});

describe('preview frontend deployment contract', () => {
  test('never deploys to production or takes a production domain', async () => {
    const preview = await workflow('deploy-preview-frontend.yml');

    expect(preview).toContain('environment: preview');
    expect(preview).not.toContain('--prod');
    expect(preview).not.toContain('vercel promote');
    expect(preview).not.toContain('environment: production');
    // apps/web/vercel.json aliases app.genfeed.ai; the preview build drops it.
    expect(preview).toContain("jq 'del(.alias)' apps/web/vercel.json");
    // Only a preview.* host may be aliased.
    expect(preview).toContain("grep -Eq '^preview(\\.[a-z0-9-]+)+$'");
    expect(preview).toContain(
      'vercel alias set "${DEPLOY_URL}" "${PREVIEW_DOMAIN}"',
    );
  });

  test('builds against the preview API and refuses the production API', async () => {
    const preview = await workflow('deploy-preview-frontend.yml');

    expect(preview).toContain('PREVIEW_API_URL: ${{ vars.PREVIEW_API_URL }}');
    expect(preview).toContain(`printf 'API_URL=%s\\n' "\${PREVIEW_API_URL%/}"`);
    expect(preview).toContain('PREVIEW_API_URL points at the production API.');
  });

  test('passes the dispatched ref through env, never into script text', async () => {
    const preview = await workflow('deploy-preview-frontend.yml');

    expect(preview).toContain('REQUESTED_REF: ${{ inputs.ref }}');
    const interpolations = preview
      .split('\n')
      .filter((line) => line.includes('${{ inputs.'));
    expect(interpolations.length).toBeGreaterThan(0);
    for (const line of interpolations) {
      expect(line).toMatch(
        /^(run-name: |\s+[A-Z_]+: |\s+ref: |\s+SET_ALIAS: )/,
      );
    }
  });
});

describe('hosted SaaS rollback contract', () => {
  test('rolls back only through the public deploy lane, from master', async () => {
    const rollback = await workflow('rollback-hosted-saas.yml');

    expect(rollback).toContain(
      'uses: ./.github/workflows/deploy-hosted-saas.yml',
    );
    expect(rollback).toContain('Rollbacks must run from refs/heads/master');
    expect(rollback).not.toContain('allow_rollback');
    expect(rollback).not.toContain('image_tag');
    expect(rollback).not.toMatch(/tofu |aws rds|restore-db/);
  });

  test('restores a published stable release older than the latest one', async () => {
    const rollback = await workflow('rollback-hosted-saas.yml');

    expect(rollback).toContain('.draft == false and .prerelease == false');
    expect(rollback).toContain('is not a published stable release');
    expect(rollback).toContain('is already the latest stable release');
    expect(rollback).toContain('A rollback needs a reason.');
  });

  test('passes user input through env, never into the script text', async () => {
    const rollback = await workflow('rollback-hosted-saas.yml');

    expect(rollback).toContain('REQUESTED_TAG: ${{ inputs.target_tag }}');
    expect(rollback).toContain('REASON: ${{ inputs.reason }}');
    // dry_run is a boolean input and cannot carry script text.
    const interpolations = rollback
      .split('\n')
      .filter(
        (line) =>
          line.includes('${{ inputs.') &&
          /inputs\.(target_tag|reason)/.test(line),
      );
    expect(interpolations.length).toBeGreaterThan(0);
    for (const line of interpolations) {
      expect(line).toMatch(/^(run-name: |\s+[A-Z_]+: )/);
    }
  });

  test('smokes the MCP wire contract after every deploy', async () => {
    const core = await workflow('_deploy-hosted-saas-core.yml');

    expect(core).toContain('hosted-saas/mcp-smoke.mjs');
    expect(core).toContain('--mcp-url "https://mcp.${DOMAIN}/mcp"');
  });

  test('signs in as the canary account after every deploy, with no identity in the repo', async () => {
    const core = await workflow('_deploy-hosted-saas-core.yml');
    const smokeJob = core.slice(
      core.indexOf('  post-deploy-smoke:'),
      core.indexOf('  report-post-deploy-smoke-failure:'),
    );

    expect(smokeJob).toContain('environment: production');
    expect(smokeJob).toContain('hosted-saas/signed-in-smoke.mjs');
    expect(smokeJob).toContain(
      'CANARY_EMAIL: ${{ secrets.POST_DEPLOY_CANARY_EMAIL }}',
    );
    expect(smokeJob).toContain(
      'CANARY_PASSWORD: ${{ secrets.POST_DEPLOY_CANARY_PASSWORD }}',
    );
    // A failure of the journey fails the job the failure reporter watches.
    expect(smokeJob).not.toContain('continue-on-error');
    expect(smokeJob).toContain('exit "${status}"');
  });

  test('keeps the signed-in journey read-only', async () => {
    const script = await Bun.file('./signed-in-smoke.mjs').text();
    const methods = [...script.matchAll(/method:\s*'([A-Z]+)'/g)].map(
      (match) => match[1],
    );

    // The sign-in call is the only request the journey is allowed to POST.
    expect(methods).toEqual(['POST']);
    expect(script).toContain('pathname === SIGN_IN_PATH');
    expect(script).toContain("method === 'GET' || isSignIn");
  });

  test('points a failed post-deploy smoke at the rollback workflow', async () => {
    const core = await workflow('_deploy-hosted-saas-core.yml');

    expect(core).toContain('Rollback hosted SaaS');
    expect(core).toContain('docs/operations/rollback.md');
  });
});

describe('hosted SaaS on-demand seed contract', () => {
  test('runs only from master, behind the production environment and the deploy lock', async () => {
    const seed = await workflow('seed-hosted-saas.yml');

    expect(seed).toContain('Seeds must run from refs/heads/master');
    expect(seed).toContain('environment: production');
    expect(seed).toContain('group: hosted-saas-core-production');
    expect(seed).toContain('cancel-in-progress: false');
  });

  test('defaults to a dry run and never changes infrastructure', async () => {
    const seed = await workflow('seed-hosted-saas.yml');

    const liveInput = seed.match(/\n {6}live:\n((?: {8}.*\n)+)/)?.[1] ?? '';
    expect(liveInput).toContain('default: false');
    expect(seed).toContain('A live articles seed needs brand_slug');
    expect(seed).toContain('"--brandSlug=${BRAND_SLUG}"');
    expect(seed).not.toMatch(/tofu (apply|plan|destroy)/);
    expect(seed).toContain('A seed needs a reason.');
  });

  test('model retirement runs the sync task with --retire-models, live only when asked', async () => {
    const seed = await workflow('seed-hosted-saas.yml');

    expect(seed).toContain('          - model-registry-retirement');
    expect(seed).toContain('--retire-models');
    expect(seed).toMatch(
      /model-registry-retirement\)[\s\S]*reference_data_sync_task_definition_arn[\s\S]*if \[ "\$\{LIVE\}" = "true" \]; then\n\s+retire_args\+=\(--live\)/,
    );
  });

  test('the Instagram recheck needs opaque workspace references and prints counts only', async () => {
    const seed = await workflow('seed-hosted-saas.yml');
    const start = seed.indexOf('\n            instagram-recheck)');
    const block = seed.slice(start, seed.indexOf('\n              ;;', start));

    expect(seed).toContain('          - instagram-recheck');
    expect(seed).toContain(
      '[[ ! "${WORKSPACES}" =~ ^[0-9a-f]{12}(,[0-9a-f]{12})*$ ]]',
    );
    expect(block).toContain('"--ownerEmail=${HOSTED_OWNER_EMAIL}"');
    expect(block).toContain('"--workspaces=${WORKSPACES}"');
    expect(block).toMatch(
      /if \[ "\$\{LIVE\}" = "true" \]; then\n\s+recheck_args\+=\(--live\)/,
    );
    expect(seed).toMatch(
      /= "instagram-recheck" \]; then\n\s+aws logs tail [^\n]+\n\s+grep -E ' instagram-recheck count '/,
    );
  });

  test('legacy replies are a dry run unless live is ticked, and print counts only', async () => {
    const seed = await workflow('seed-hosted-saas.yml');
    const label =
      'legacy-replies-copy | legacy-replies-hide | legacy-replies-undo)';
    const start = seed.indexOf(`\n            ${label}`);
    const block = seed.slice(start, seed.indexOf('\n              ;;', start));

    expect(start).toBeGreaterThan(-1);
    for (const command of ['copy', 'hide', 'undo'])
      expect(seed).toContain(`          - legacy-replies-${command}\n`);
    expect(block).toContain(
      'replies_args=(apps/server/dist/apps/api-legacy-replies/main "${SEED#legacy-replies-}")',
    );
    expect(block).toMatch(
      /if \[ "\$\{LIVE\}" = "true" \]; then\n\s+replies_args\+=\(--live\)/,
    );
    expect(seed).toMatch(
      /== legacy-replies-\* \]\]; then\n\s+aws logs tail [^\n]+\n\s+grep -E ' legacy-replies \(dry-run\|live\) count '/,
    );
  });

  test.each([
    'articles',
    'reference-data-sync',
    'model-registry-retirement',
    'instagram-recheck',
    'legacy-replies-copy | legacy-replies-hide | legacy-replies-undo',
  ])(
    'the %s override loop hands every argument to the task runner in equals form',
    async (seedName) => {
      const seed = await workflow('seed-hosted-saas.yml');
      const start = seed.indexOf(`\n            ${seedName})`);
      const end = seed.indexOf('\n              ;;', start);
      const block = seed.slice(start, end);

      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      // An option-like value such as --live or --env=production must not ride
      // as a separate token: the runner's parser would read it as an option.
      expect(block).toContain('override+=("--command-arg=${arg}")');
      expect(block).not.toMatch(/override\+=\([^)]*--command-arg\s/);
      expect(block).not.toMatch(/override\+=\(\s*"?--command-arg"?\s+/);
    },
  );

  const reportNames = [
    'backfill-report',
    'linkedin-credential-report',
    'model-usage-report',
    'legacy-counts-report',
  ];
  const reportBranch = `            ${reportNames.join(' | ')})`;

  function packageReport(seed: string, name: string) {
    const start =
      seed.indexOf('READ_ONLY_REPORT_SCRIPT: |\n') +
      'READ_ONLY_REPORT_SCRIPT: |\n'.length;
    const source = seed
      .slice(start, seed.indexOf('        run: |', start))
      .split('\n')
      .map((line) => line.slice(12))
      .join('\n');
    return Bun.spawnSync(['node', '-e', source, name]);
  }

  test('only fixed reports can be packaged for the migrate task', async () => {
    const seed = await workflow('seed-hosted-saas.yml');
    expect(seed).toContain(reportBranch);
    expect(seed).toContain(
      'READ_ONLY_REPORT_SCRIPT=$(node -e "${READ_ONLY_REPORT_SCRIPT}" "${SEED}")',
    );
    expect(packageReport(seed, 'unknown').exitCode).not.toBe(0);
    expect(packageReport(seed, 'constructor').exitCode).not.toBe(0);
  });

  test('legacy counts publish only bands and reject unexpected text', async () => {
    const seed = await workflow('seed-hosted-saas.yml');
    const script = packageReport(
      seed,
      'legacy-counts-report',
    ).stdout.toString();
    const reader = script.slice(
      0,
      script.indexOf('(async function readReport'),
    );
    const run = (values: string[]) =>
      Bun.spawnSync([
        'node',
        '-e',
        `${reader}
        const rows = ${JSON.stringify(values)}.map(total => ({ total }));
        readCounts({ query: async () => ({rows}) }, 'counts', '-- sample\\nSELECT 1')
          .catch(() => process.exit(1));`,
      ]);
    const result = run(
      [
        0, 1, 19, 20, 999, 1000, 99999, 100000, 999999, 1000000, 4999999,
        5000000,
      ].map(String),
    );
    expect(result.exitCode).toBe(0);
    expect(
      result.stdout
        .toString()
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line.slice('counts '.length)).total),
    ).toEqual([
      0,
      '1-19',
      '1-19',
      '20-999',
      '20-999',
      '1k-99k',
      '1k-99k',
      '100k-999k',
      '100k-999k',
      '1M-4.9M',
      '1M-4.9M',
      '5M or more',
    ]);
    const unexpected = run(['unexpected data']);
    expect(unexpected.exitCode).toBe(1);
    expect(unexpected.stdout.toString()).toBe('');
  });

  test.each(reportNames)(
    '%s ships bounded, read-only SQL in an ECS override',
    async (name) => {
      const seed = await workflow('seed-hosted-saas.yml');
      expect(seed).toContain(`          - ${name}`);
      const result = packageReport(seed, name);
      expect(result.exitCode).toBe(0);
      const script = result.stdout.toString();
      const command = ['node', '-e', script, name];
      const override = JSON.stringify({
        containerOverrides: [{ command, name: 'migrate' }],
      });
      expect(override.length).toBeLessThanOrEqual(8192);
      expect(script).toMatch(
        /BEGIN READ ONLY[\s\S]+client\.query\(sql\)[\s\S]+ROLLBACK/,
      );
      const packed = script.match(
        /process\.argv\[1\],'([A-Za-z0-9+/=]+)'/,
      )?.[1];
      if (!packed) throw new Error('Missing fixed SQL');
      const unpack =
        name === 'legacy-counts-report' ? brotliDecompressSync : gunzipSync;
      const sql = unpack(Buffer.from(packed, 'base64')).toString();
      expect(sql).not.toMatch(
        /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|COMMIT)\b/i,
      );
      if (name === 'legacy-counts-report') {
        expect(sql).toBe(await Bun.file('legacy-counts.sql').text());
        expect(sql.match(/^-- \w+$/gm)).toEqual([
          '-- source_posts',
          '-- brand',
          '-- artifacts',
          '-- grants',
          '-- runs',
          '-- posts',
        ]);
        expect(script).toContain("SET LOCAL statement_timeout = '12s'");
        expect(script).toContain('ROLLBACK TO section');
        expect(script).not.toContain('error.message');
        expect(seed).toContain("grep -E ' legacy-counts-report");
        expect(seed).not.toMatch(
          /HOSTED_(OWNER_EMAIL|ORGANIZATION_LABEL): \$\{\{ vars\./,
        );
      } else if (name === 'model-usage-report') {
        expect(script).toContain("SET LOCAL statement_timeout = '12s'");
        expect(script).toContain("SET LOCAL lock_timeout = '1s'");
        expect(script).not.toContain('error.message');
        expect(sql).toContain('v.id=w."currentVersionId"');
        expect(sql).toContain('v."organizationId"=w."organizationId"');
        expect(sql).toContain('k.key=p.value');
        expect(sql).toContain("coalesce(k.key,'other')");
        expect(sql).toContain('HAVING count(*)>50000');
        expect(sql).not.toMatch(
          /workflow_executions|receipts|ingredients|agent_messages/,
        );
        expect(sql).not.toMatch(/nano-banana-(2|3|pro)/);
        expect(seed).toContain("grep -E ' model-usage-report");
      } else {
        expect(sql).toMatch(/LIMIT \d+$/);
        if (name === 'linkedin-credential-report')
          expect(sql).toContain(`c."platform" = 'LINKEDIN'`);
      }
    },
  );

  test('report seeds select the migrate task and override its command with the reader', async () => {
    const seed = await workflow('seed-hosted-saas.yml');
    const start = seed.indexOf(reportBranch);
    const branch = seed.slice(start, seed.indexOf('              ;;', start));

    expect(start).toBeGreaterThan(-1);
    expect(branch).toContain(
      'TASK_DEFINITION=$(tofu output -raw migrate_task_definition_arn)',
    );
    expect(branch).toContain('CONTAINER=migrate');
    // Without this override the task would run the migration command itself.
    expect(branch).toContain(
      'override=(--container-name "${CONTAINER}" --command-arg node --command-arg=-e --command-arg "${READ_ONLY_REPORT_SCRIPT}" --command-arg "${SEED}")',
    );
    expect(branch).not.toContain('articles_seed_task_definition_arn');
  });

  test('the backfill report keeps deterministic ordering and a 100 row limit', async () => {
    const seed = await workflow('seed-hosted-saas.yml');
    const start = seed.indexOf("'backfill-report': '");
    const query = seed.slice(start, seed.indexOf('\n', start));

    expect(start).toBeGreaterThan(-1);
    expect(query).toContain('FROM data_backfills');
    expect(query).toContain('ORDER BY "completedAt" DESC LIMIT 100');
  });

  test('passes user input through env, never into the script text', async () => {
    const seed = await workflow('seed-hosted-saas.yml');

    const interpolations = seed
      .split('\n')
      .filter((line) => line.includes('${{ inputs.'));
    expect(interpolations.length).toBeGreaterThan(0);
    for (const line of interpolations) {
      expect(line).toMatch(/^(run-name: |\s+name: |\s+[A-Z_]+: )/);
    }
  });
});

interface WorkflowStep {
  name?: string;
  uses?: string;
  if?: string;
  run?: string;
}
interface WorkflowJob {
  if?: string;
  steps?: WorkflowStep[];
}
interface Workflow {
  jobs: Record<string, WorkflowJob>;
}

const parseWorkflow = async (name: string): Promise<Workflow> =>
  Bun.YAML.parse(await workflow(name)) as Workflow;

// `if: ${{ !inputs.dry_run }}` or `if: ${{ !inputs.dry_run && ... }}`. A
// top-level `||` would let its right-hand side run in a dry run; one inside
// parentheses, such as a list of step outcomes, cannot.
const isDryRunGuarded = (condition: string | undefined): boolean => {
  const text = condition ?? '';
  let topLevel = text;
  for (let previous = ''; previous !== topLevel; ) {
    previous = topLevel;
    topLevel = topLevel.replace(/\([^()]*\)/g, '');
  }
  return (
    /^\$\{\{\s*!inputs\.dry_run\s*(&&|\}\})/.test(text) &&
    !topLevel.includes('||')
  );
};

// The only steps that may run in a dry run, with why each is read-only.
const READ_ONLY_DEPLOY_STEPS = [
  'Require hosted SaaS site variables', // env checks only
  'Materialize list variables', // writes GITHUB_ENV on the runner
  'Checkout public deploy engine', // git read
  'Checkout exact public application source', // git read
  'Setup Bun (ECS poll script)', // runner tooling
  'Install ECS poll script deps (isolated)', // runner install
  'Resolve image tag', // string checks
  'Configure AWS credentials (OIDC)', // STS assume role, no resource change
  'Login to GHCR', // local docker config
  'Login to ECR', // token fetch + local docker config
  'Resolve available server image', // registry inspect
  'opentofu/setup-opentofu', // runner tooling
  'Tofu init', // backend read, no state write, no lock
] as const;

// Steps that exist only to rehearse; they must not run in a real deploy.
const DRY_RUN_ONLY_DEPLOY_STEPS = [
  'Resolve server image digest (dry run)',
  'Verify serving image schemas (dry run)',
] as const;

const WRITING_COMMAND =
  /tofu (apply|destroy)|imagetools create|prepare-server-image|ecs-run-task-and-wait|aws (rds|ecs|ssm|s3)|docker push|vercel|put-parameter|gh (issue|release|api --method)/;

describe('hosted SaaS rollback dry-run contract', () => {
  test('no writing step or job can run when dry_run is true', async () => {
    const core = await parseWorkflow('_deploy-hosted-saas-core.yml');
    const readOnly = new Set<string>(READ_ONLY_DEPLOY_STEPS);
    const dryRunOnly = new Set<string>(DRY_RUN_ONLY_DEPLOY_STEPS);
    const unclassified: string[] = [];

    for (const [jobName, job] of Object.entries(core.jobs)) {
      if (jobName === 'verify-frontend-compatibility') {
        // Runs in a dry run too: it only reads the registry, state and ECS.
        for (const step of job.steps ?? []) {
          expect(step.run ?? '').not.toMatch(WRITING_COMMAND);
        }
        continue;
      }
      if (jobName !== 'deploy') {
        // Every other job writes (Vercel, issues, image promotion) or follows one.
        expect({ jobName, guarded: isDryRunGuarded(job.if) }).toEqual({
          jobName,
          guarded: true,
        });
        continue;
      }
      for (const step of job.steps ?? []) {
        const label = step.name ?? step.uses?.split('@')[0] ?? '';
        if (dryRunOnly.has(label)) {
          expect(step.if).toBe('${{ inputs.dry_run }}');
        } else if (readOnly.has(label)) {
          expect(step.if ?? '').not.toContain('inputs.dry_run');
          expect(step.run ?? '').not.toMatch(WRITING_COMMAND);
        } else if (!isDryRunGuarded(step.if)) {
          unclassified.push(label);
        }
      }
    }

    // A new step must either skip in a dry run or be listed above as read-only.
    expect(unclassified).toEqual([]);
  });

  test('keeps the read-only and dry-run-only lists in step with the workflow', async () => {
    const core = await parseWorkflow('_deploy-hosted-saas-core.yml');
    const labels = (core.jobs.deploy?.steps ?? []).map(
      (step) => step.name ?? step.uses?.split('@')[0],
    );

    for (const label of [
      ...READ_ONLY_DEPLOY_STEPS,
      ...DRY_RUN_ONLY_DEPLOY_STEPS,
    ]) {
      expect(labels).toContain(label);
    }
  });

  test('the real deploy and rollback default to dry_run false and pass it through', async () => {
    const core = await workflow('_deploy-hosted-saas-core.yml');
    const deploy = await workflow('deploy-hosted-saas.yml');
    const rollback = await workflow('rollback-hosted-saas.yml');
    const release = await parseWorkflow('release.yml');
    const flag = /\n {6}dry_run:\n((?: {8}.*\n)+)/g;

    for (const content of [core, deploy, rollback]) {
      const inputs = [...content.matchAll(flag)];
      expect(inputs.length).toBeGreaterThan(0);
      for (const [, body] of inputs) {
        expect(body).toContain('default: false');
        expect(body).toContain('type: boolean');
      }
    }
    expect(deploy).toContain('dry_run: ${{ inputs.dry_run }}');
    expect(rollback).toContain('dry_run: ${{ inputs.dry_run }}');
    // The release deploys for real: it must not opt in to a dry run.
    expect(JSON.stringify(release.jobs['deploy-saas'])).not.toContain(
      'dry_run',
    );
  });

  test('a dry run uses its own concurrency groups so it never blocks a real deploy', async () => {
    for (const name of [
      '_deploy-hosted-saas-core.yml',
      'deploy-hosted-saas.yml',
      'rollback-hosted-saas.yml',
    ]) {
      const content = await workflow(name);
      expect(content).toMatch(
        /\n {2}group: \$\{\{ inputs\.dry_run && '[a-z-]+-dry-run' \|\| '[a-z-]+' \}\}\n/,
      );
    }
  });

  test('the release rehearses the rollback after publishing, as a dry run that cannot fail it', async () => {
    const release = await workflow('release.yml');
    const job = release.slice(release.indexOf('  rehearse-rollback:'));

    expect(job).toContain('needs: [validate-release, publish-release]');
    expect(job).toContain("needs.publish-release.result == 'success'");
    expect(job).toContain('continue-on-error: true');
    expect(job).toContain('-f dry_run=true');
    expect(job).not.toContain('dry_run=false');
    expect(job).not.toContain('target_tag');
    expect(job).toContain('## Rollback rehearsal');
    // Nothing may wait on the rehearsal, including the release publication.
    expect(
      release.slice(0, release.indexOf('  rehearse-rollback:')),
    ).not.toContain('rehearse-rollback');
  });
});

describe('hosted SaaS cost hygiene contract', () => {
  test('caps core and console pre-migration RDS snapshots to prevent charged backup bloat', async () => {
    const core = await workflow('_deploy-hosted-saas-core.yml');
    const snapStepStart = core.indexOf(
      '- name: Snapshot RDS before migrations (fail-closed)',
    );
    const snapStepEnd = core.indexOf(
      '- name: Run DB migrations',
      snapStepStart,
    );
    const snapStep = core.slice(snapStepStart, snapStepEnd);

    expect(snapStep).toContain('PRE_MIGRATE_SNAPSHOTS_KEEP: "5"');
    expect(snapStep).toContain('PRE_MIGRATE_CONSOLE_SNAPSHOTS_KEEP: "3"');
    expect(snapStep).toContain('^pre-migrate-console-.+$');
    // Must not attempt to delete marketplace-pre-migrate-* (outside snapshot:pre-migrate-* IAM scope).
    expect(snapStep).not.toContain('marketplace-pre-migrate-');
  });

  test('routes background/stateless ECS services to FARGATE_SPOT while keeping api and mcp on-demand', async () => {
    const locals = await Bun.file(
      '../../../infra/tofu/hosted-saas/locals.tf',
    ).text();
    const services = await Bun.file(
      '../../../infra/tofu/hosted-saas/services.tf',
    ).text();

    expect(services).toContain(
      'capacity_provider = each.value.capacity_provider',
    );
    expect(locals).toMatch(
      /api\s*=\s*\{[^}]*cpu = 1024[^}]*mem = 3072[^}]*capacity_provider = "FARGATE"/,
    );
    expect(locals).toMatch(
      /workers\s*=\s*\{[^}]*cpu = 512[^}]*mem = 2048[^}]*capacity_provider = "FARGATE_SPOT"/,
    );
    expect(locals).toMatch(
      /files\s*=\s*\{[^}]*cpu = 4096[^}]*mem = 8192[^}]*capacity_provider = "FARGATE_SPOT"/,
    );
    expect(locals).toMatch(
      /mcp\s*=\s*\{[^}]*cpu = 256[^}]*mem = 512[^}]*capacity_provider = "FARGATE"/,
    );
    expect(locals).toMatch(
      /notifications\s*=\s*\{[^}]*cpu = 256[^}]*mem = 512[^}]*capacity_provider = "FARGATE_SPOT"/,
    );
  });

  test('keeps files task memory at least 2048 MB to match WatermarkExportService video limits', async () => {
    const locals = await Bun.file(
      '../../../infra/tofu/hosted-saas/locals.tf',
    ).text();
    const watermarkService = await Bun.file(
      '../../../apps/server/files/src/services/watermark-export/watermark-export.service.ts',
    ).text();

    const filesMemMatch = locals.match(/files\s*=\s*\{[^}]*mem = (\d+)/);
    expect(filesMemMatch).not.toBeNull();
    const filesMemMb = Number(filesMemMatch?.[1]);

    // WatermarkExportService calibrates 512 MB / 2560x1440 video encoding (#8001)
    // and Remotion Chromium rendering to a 2 GB container.
    expect(watermarkService).toContain('MAX_VIDEO_BYTES = 512 * 1024 * 1024');
    expect(watermarkService).toContain('MAX_VIDEO_PIXELS = 2560 * 1440');
    expect(filesMemMb).toBeGreaterThanOrEqual(2048);
  });

  test('runs the editor render service on demand and scaled between zero and one', async () => {
    const tofu = (file: string): Promise<string> =>
      Bun.file(`../../../infra/tofu/hosted-saas/${file}`).text();
    const locals = await tofu('locals.tf');
    const scaling = await tofu('editor-render.tf');
    const core = await workflow('_deploy-hosted-saas-core.yml');

    // Always deployed: exports must never depend on a switch to get a consumer.
    expect(await tofu('variables.tf')).not.toContain('editor_render');
    expect(core).not.toContain('EDITOR_RENDER');
    expect(scaling).not.toMatch(/\bcount\s*=/);
    expect(locals).toMatch(
      /"files-render"\s*=\s*\{[^}]*cpu = 4096[^}]*mem = 8192[^}]*capacity_provider = "FARGATE"[^}]*desired = 0/,
    );
    expect(scaling).toMatch(/min_capacity\s*= 0\s*max_capacity\s*= 1\s/);
  });

  test('starts the render service on the metric workers publishes and on scripts files has', async () => {
    const locals = await Bun.file(
      '../../../infra/tofu/hosted-saas/locals.tf',
    ).text();
    const scaling = await Bun.file(
      '../../../infra/tofu/hosted-saas/editor-render.tf',
    ).text();
    const publisher = await Bun.file(
      '../../../apps/server/workers/src/monitoring/editor-render-backlog.service.ts',
    ).text();
    const filesPackage = await Bun.file(
      '../../../apps/server/files/package.json',
    ).json();

    const metric = scaling.match(/metric_name\s*= "(\w+)"/)?.[1];
    const namespace = scaling.match(/namespace\s*= "(Genfeed\/\w+)"/)?.[1];
    expect(publisher).toContain(`MetricName: '${metric}'`);
    expect(publisher).toContain(`Namespace: '${namespace}'`);

    const scripts = [...locals.matchAll(/"(start:prod:[\w-]+)"/g)].map(
      ([, script]) => script,
    );
    expect(scripts).toHaveLength(2);
    for (const script of scripts) {
      expect(filesPackage.scripts).toHaveProperty([script]);
    }
  });

  test('lets only the render worker protect its own task from scale-in', async () => {
    const iam = await Bun.file('../../../infra/tofu/hosted-saas/iam.tf').text();
    const services = await Bun.file(
      '../../../infra/tofu/hosted-saas/services.tf',
    ).text();
    const worker = await Bun.file(
      '../../../apps/server/files/src/processors/render-task-protection.service.ts',
    ).text();

    // The shared task role, used by every other private service, cannot
    // protect tasks.
    const sharedPolicy = iam.slice(
      iam.indexOf('data "aws_iam_policy_document" "task"'),
      iam.indexOf('resource "aws_iam_role_policy" "task"'),
    );
    expect(sharedPolicy).toContain('CdnBucket');
    expect(sharedPolicy).not.toContain('TaskProtection');

    // One grant, on its own policy, attached to the render role alone.
    expect(iam.match(/ecs:UpdateTaskProtection/g)).toHaveLength(1);
    const protection = iam.slice(
      iam.indexOf('data "aws_iam_policy_document" "render_task_protection"'),
    );
    expect(protection).toMatch(
      /actions\s*= \["ecs:GetTaskProtection", "ecs:UpdateTaskProtection"\]\s*resources\s*= \["arn:aws:ecs:[^"]*:task\/\$\{aws_ecs_cluster\.main\.name\}\/\*"\]/,
    );
    expect(
      iam.match(
        /policy\s*= data\.aws_iam_policy_document\.render_task_protection\.json/g,
      ),
    ).toHaveLength(1);
    expect(
      protection.slice(
        protection.indexOf(
          'resource "aws_iam_role_policy" "render_task_protection"',
        ),
      ),
    ).toMatch(/role\s*= aws_iam_role\.render_task\.id/);

    // files-render, and no other service, runs as the render role.
    expect(services.match(/aws_iam_role\.render_task\.arn/g)).toHaveLength(1);
    expect(services).toMatch(
      /each\.key == "files-render" \? aws_iam_role\.render_task\.arn :/,
    );
    expect(worker).toContain('/task-protection/v1/state');
  });

  test('grants only the API task access to the isolated DeviceCheck parameter', async () => {
    const iam = await Bun.file('../../../infra/tofu/hosted-saas/iam.tf').text();
    const services = await Bun.file(
      '../../../infra/tofu/hosted-saas/services.tf',
    ).text();
    expect(services.match(/aws_iam_role\.api_task\.arn/g)).toHaveLength(1);
    expect(services).toContain(
      'each.key == "api" ? aws_iam_role.api_task.arn :',
    );
    const policy = iam
      .slice(iam.indexOf('data "aws_iam_policy_document" "api_runtime"'))
      .split('\n}')[0];
    expect(policy).toContain('actions   = ["ssm:GetParameter"]');
    expect(policy).toContain(
      `parameter/\${var.project}/devicecheck/\${var.environment}"]`,
    );
    expect(iam).toContain('role   = aws_iam_role.api_task.id');
  });

  test('passes the task memory to the container so a render can read its limit', async () => {
    const serviceModule = await Bun.file(
      '../../../infra/tofu/modules/service/main.tf',
    ).text();

    expect(
      serviceModule.slice(serviceModule.indexOf('container_definitions')),
    ).toMatch(/memory\s*= var\.memory/);
  });

  test('enables deletion protection on the shared production ALB', async () => {
    const alb = await Bun.file('../../../infra/tofu/hosted-saas/alb.tf').text();

    expect(alb).toContain('enable_deletion_protection = true');
  });

  test('keeps request evidence: ALB access logs expire in S3, service logs keep 30 days, rejected-request alarms exist', async () => {
    const alb = await Bun.file('../../../infra/tofu/hosted-saas/alb.tf').text();
    const logging = await Bun.file(
      '../../../infra/tofu/hosted-saas/security-logging.tf',
    ).text();
    const serviceVariables = await Bun.file(
      '../../../infra/tofu/modules/service/variables.tf',
    ).text();

    expect(alb).toMatch(/access_logs\s*{[^}]*enabled = true/);
    expect(logging).toContain('aws_s3_bucket_lifecycle_configuration');
    expect(logging).toContain('aws_cloudwatch_metric_alarm');
    expect(serviceVariables).toMatch(
      /variable "log_retention_days" {\s*type\s*= number\s*default\s*= 30/,
    );
  });

  test('gives files 30 GiB ephemeral disk and preserves autoscaled desired_count across deploys', async () => {
    const services = await Bun.file(
      '../../../infra/tofu/hosted-saas/services.tf',
    ).text();
    const serviceModule = await Bun.file(
      '../../../infra/tofu/modules/service/main.tf',
    ).text();

    expect(services).toContain(
      'ephemeral_storage_gib = contains(["files", "files-render"], each.key) ? 30 : null',
    );
    expect(serviceModule).toContain('dynamic "ephemeral_storage"');
    expect(serviceModule).toContain('ignore_changes = [desired_count]');
  });

  test('routes private subnet egress through fck-nat t4g.nano instead of a Managed NAT Gateway', async () => {
    const network = await Bun.file(
      '../../../infra/tofu/hosted-saas/network.tf',
    ).text();

    expect(network).not.toContain('resource "aws_nat_gateway"');
    expect(network).toContain('instance_type = "t4g.nano"');
    expect(network).toContain('source_dest_check = false');
    expect(network).toContain('fck-nat-al2023-hvm-*-arm64-ebs');
    expect(network).toContain(
      'network_interface_id = aws_network_interface.nat.id',
    );
  });

  test('builds and deploys the unified server image natively for Graviton ARM64 with rollback arch detection', async () => {
    const buildWorkflow = await workflow('build-server-image.yml');
    const buildAction = await Bun.file(
      '../../../.github/actions/build-unified-image/action.yml',
    ).text();
    const verifyWorkflow = await workflow('build-verify.yml');
    const securityWorkflow = await workflow('security-scan.yml');
    const serviceMain = await Bun.file(
      '../../../infra/tofu/modules/service/main.tf',
    ).text();
    const services = await Bun.file(
      '../../../infra/tofu/hosted-saas/services.tf',
    ).text();

    expect(buildWorkflow).toContain('runs-on: ubuntu-24.04-arm');
    expect(buildAction).toContain('platforms: linux/arm64');
    expect(verifyWorkflow).toContain('runs-on: ubuntu-24.04-arm');
    expect(securityWorkflow).toContain('runs-on: ubuntu-24.04-arm');
    expect(serviceMain).toContain(
      'cpu_architecture        = var.cpu_architecture',
    );
    expect(services).toContain('cpu_architecture  = var.cpu_architecture');
  });
});
