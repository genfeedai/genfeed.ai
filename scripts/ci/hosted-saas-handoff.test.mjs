import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const releaseWorkflow = readFileSync(
  fileURLToPath(
    new URL('../../.github/workflows/release.yml', import.meta.url),
  ),
  'utf8',
);
const publicDeployWorkflow = readFileSync(
  fileURLToPath(
    new URL('../../.github/workflows/deploy-hosted-saas.yml', import.meta.url),
  ),
  'utf8',
);
const publicDeployCore = readFileSync(
  fileURLToPath(
    new URL(
      '../../.github/workflows/_deploy-hosted-saas-core.yml',
      import.meta.url,
    ),
  ),
  'utf8',
);
const publicDeployVercel = readFileSync(
  fileURLToPath(
    new URL(
      '../../.github/workflows/_deploy-hosted-saas-vercel.yml',
      import.meta.url,
    ),
  ),
  'utf8',
);
const rollbackWorkflow = readFileSync(
  fileURLToPath(
    new URL(
      '../../.github/workflows/rollback-hosted-saas.yml',
      import.meta.url,
    ),
  ),
  'utf8',
);

const notifyReleaseWorkflow = readFileSync(
  fileURLToPath(
    new URL('../../.github/workflows/notify-release.yml', import.meta.url),
  ),
  'utf8',
);

const { parse: parseYaml } = createRequire(
  new URL('../../apps/server/api/package.json', import.meta.url),
)('yaml');
const DISPLAY_INPUTS = [
  'MARKETING_CONTENT_REPOSITORY',
  'MARKETING_CONTENT_COMMIT',
  'MARKETING_CONTENT_DIGEST',
  'GENFEED_BOT_CLIENT_ID',
  'GENFEED_BOT_PRIVATE_KEY',
];
const FRONTEND_SECRETS = [
  ...DISPLAY_INPUTS,
  'VERCEL_TOKEN',
  'NEXT_PUBLIC_POSTHOG_KEY',
  'SENTRY_AUTH_TOKEN',
  'TURBO_TOKEN',
];
const ENGINE_SECRETS = [
  ...FRONTEND_SECRETS,
  'POST_DEPLOY_CANARY_EMAIL',
  'POST_DEPLOY_CANARY_PASSWORD',
];
const ENTRY_SECRETS = ENGINE_SECRETS;

// A skipped verify-suite must only be accepted when validate-release proved the
// release SHA already carries green Full Suite evidence. A failed or
// evidence-less skip still blocks the deploy, so both lanes carry this clause
// verbatim.
const VERIFY_SUITE_ACCEPTANCE =
  /\(needs\.verify-suite\.result == 'success' \|\|\n\s+\(needs\.verify-suite\.result == 'skipped' &&\n\s+needs\.validate-release\.outputs\.suite_verified == 'true'\)\)/;

function assertDeployGate(jobYaml) {
  for (const condition of [
    /!cancelled\(\)/,
    /inputs\.recovery_run_id == ''/,
    /needs\.validate-release\.result == 'success'/,
    VERIFY_SUITE_ACCEPTANCE,
  ]) {
    assert.match(jobYaml, condition);
  }
}

function jobBlock(jobId) {
  const match = releaseWorkflow.match(
    new RegExp(`^  ${jobId}:\\n((?:    .*?(?:\\n|$)|\\n)+)`, 'm'),
  );
  assert.ok(match, `release.yml must define the ${jobId} job`);
  return match[1];
}

function workflowCallSecrets(yaml) {
  const match = yaml.match(
    /(?:^|\n)[ \t]*workflow_call:\n(?:[ \t]+.*\n)*?[ \t]+secrets:\n((?:[ \t]+.+\n)+)/,
  );
  assert.ok(match, 'workflow_call must declare secrets');
  return [...match[1].matchAll(/^[ \t]+([A-Z][A-Z0-9_]+):/gm)].map(
    (item) => item[1],
  );
}

function jobSecretMapping(jobYaml) {
  assert.doesNotMatch(jobYaml, /secrets:\s*inherit/);
  const match = jobYaml.match(/^[ \t]*secrets:\n((?:[ \t]+.+\n)+)/m);
  assert.ok(match, 'job must map secrets explicitly');
  const mapping = parseYaml(match[0].trimStart()).secrets;
  for (const [name, value] of Object.entries(mapping)) {
    assert.equal(value, `\${{ secrets.${name} }}`);
  }
  return Object.keys(mapping);
}

function reusableCallBlock(yaml, workflowPath) {
  const escaped = workflowPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = yaml.match(
    new RegExp(
      `uses: ${escaped}\\n((?:[ \\t]+.*(?:\\n|$))+?)(?=\\n  [A-Za-z]|\\n[A-Za-z]|$)`,
    ),
  );
  assert.ok(match, `workflow must call ${workflowPath}`);
  return match[1];
}

test('hosted SaaS has one public deployment lane', () => {
  assert.doesNotMatch(
    releaseWorkflow,
    /saas_lane:|deploy-saas-via-operations|CONSOLE_REPOSITORY/,
  );

  const deploy = jobBlock('deploy-saas');
  assertDeployGate(deploy);
  assert.match(
    deploy,
    /uses: \.\/\.github\/workflows\/deploy-hosted-saas\.yml/,
  );
  assert.match(
    deploy,
    /source_sha: \$\{\{ needs\.validate-release\.outputs\.release_sha \}\}/,
  );
  assert.deepEqual(jobSecretMapping(deploy), ENGINE_SECRETS);
  assert.doesNotMatch(deploy, /node scripts\/ci\/dispatch-hosted-saas\.mjs/);
  assert.doesNotMatch(deploy, /CONSOLE_DEPLOY_TOKEN/);
});

test('public deploy workflow runs the in-repo engine and never calls console', () => {
  assert.match(
    publicDeployWorkflow,
    /uses: \.\/\.github\/workflows\/_deploy-hosted-saas-core\.yml/,
  );
  assert.doesNotMatch(
    publicDeployWorkflow,
    /uses: genfeedai\/console\.genfeed\.ai\//,
  );
  assert.match(
    publicDeployWorkflow,
    /Hosted SaaS deploys must run from refs\/heads\/master/,
  );
  assert.doesNotMatch(publicDeployWorkflow, /tofu apply|RDS_INSTANCE|\bprj_/);
  assert.doesNotMatch(
    publicDeployWorkflow,
    /aws-actions\/configure-aws-credentials/,
  );
  assert.doesNotMatch(publicDeployWorkflow, /VERCEL_ORG_ID|vercel build/);
  assert.match(
    readFileSync(
      fileURLToPath(
        new URL('../../infra/tofu/hosted-saas/providers.tf', import.meta.url),
      ),
      'utf8',
    ),
    /backend "s3"/,
  );
});

test('validates Genfeed against master without private Marketplace access', () => {
  assert.match(
    publicDeployWorkflow,
    /source_sha must be an exact lowercase 40-character Git commit SHA/,
  );
  assert.match(publicDeployWorkflow, /\^\[0-9a-f\]\{40\}\$/);
  assert.match(
    publicDeployWorkflow,
    /node scripts\/deploy\/hosted-saas\/verify-source-commit\.mjs/,
  );
  assert.doesNotMatch(
    publicDeployWorkflow,
    /marketplace-source|MARKETPLACE_DEPLOY_TOKEN/,
  );
});

test('maps only declared hosted SaaS secrets across each workflow boundary', () => {
  assert.deepEqual(workflowCallSecrets(publicDeployWorkflow), ENTRY_SECRETS);
  assert.deepEqual(workflowCallSecrets(publicDeployCore), ENGINE_SECRETS);
  assert.deepEqual(workflowCallSecrets(publicDeployVercel), FRONTEND_SECRETS);
  assert.match(
    publicDeployVercel,
    /deploy:\n(?: {4}.*\n)*? {4}environment: production/,
  );
  assert.deepEqual(
    jobSecretMapping(
      reusableCallBlock(
        publicDeployWorkflow,
        './.github/workflows/_deploy-hosted-saas-core.yml',
      ),
    ),
    ENGINE_SECRETS,
  );
  assert.deepEqual(
    jobSecretMapping(
      reusableCallBlock(
        publicDeployCore,
        './.github/workflows/_deploy-hosted-saas-vercel.yml',
      ),
    ),
    FRONTEND_SECRETS,
  );
  assert.doesNotMatch(publicDeployWorkflow, /secrets:\s*inherit/);
  assert.doesNotMatch(publicDeployCore, /secrets:\s*inherit/);
  assert.doesNotMatch(publicDeployVercel, /secrets:\s*inherit/);
});

test('only the protected marketing reader consumes optional display inputs', () => {
  const entry = parseYaml(publicDeployWorkflow);
  const core = parseYaml(publicDeployCore);
  const stage = parseYaml(publicDeployVercel);
  for (const workflow of [entry, core, stage]) {
    for (const name of DISPLAY_INPUTS) {
      assert.deepEqual(workflow.on.workflow_call.secrets[name], {
        required: false,
      });
    }
  }
  const release = parseYaml(releaseWorkflow);
  // The full suite and release publisher already use the App. The new
  // content pins must never be available to either of those jobs.
  for (const job of ['verify-suite', 'publish-release']) {
    assert.ok(
      !JSON.stringify(release.jobs[job]).includes('MARKETING_CONTENT_'),
    );
    delete release.jobs[job];
  }
  for (const [workflow, job] of [
    [release, 'deploy-saas'],
    [parseYaml(rollbackWorkflow), 'deploy'],
    [entry, 'deploy'],
    [core, 'deploy-vercel-frontends'],
  ]) {
    const transport = workflow.jobs[job].secrets;
    for (const name of DISPLAY_INPUTS) {
      assert.equal(transport[name], `\${{ secrets.${name} }}`);
      delete transport[name];
      assert.ok(!JSON.stringify([workflow.env, workflow.jobs]).includes(name));
    }
  }
  assert.match(
    core.jobs['deploy-vercel-frontends'].if,
    /^\$\{\{ !inputs\.dry_run && [^|]*\}\}$/,
  );
  const deploy = stage.jobs.deploy;
  assert.equal(deploy.environment, 'production');
  const [check, mint, verify] = deploy.steps.filter(
    (step) =>
      ['display', 'display-token'].includes(step.id) ||
      step.name === 'Verify pinned display input',
  );
  assert.equal(
    check.if,
    `\${{ matrix.label == 'web' && hashFiles('apps/marketing/scripts/import-gift-content.ts', 'apps/marketing/src/data/gift-manifest.ts') != '' }}`,
  );
  assert.equal(mint.if, `\${{ steps.display.outputs.enabled == 'true' }}`);
  assert.equal(verify.if, mint.if);
  assert.match(mint.uses, /^actions\/create-github-app-token@[0-9a-f]{40}$/);
  assert.deepEqual(mint.with, {
    'client-id': `\${{ secrets.GENFEED_BOT_CLIENT_ID }}`,
    'private-key': `\${{ secrets.GENFEED_BOT_PRIVATE_KEY }}`,
    owner: 'genfeedai',
    repositories: `\${{ secrets.MARKETING_CONTENT_REPOSITORY }}`,
    'permission-contents': 'read',
  });
  const pins = {
    CONTENT_REPOSITORY: `\${{ secrets.MARKETING_CONTENT_REPOSITORY }}`,
    CONTENT_COMMIT: `\${{ secrets.MARKETING_CONTENT_COMMIT }}`,
    CONTENT_DIGEST: `\${{ secrets.MARKETING_CONTENT_DIGEST }}`,
  };
  assert.deepEqual(check.env, pins);
  assert.deepEqual(verify.env, {
    ...pins,
    GH_TOKEN: `\${{ steps.display-token.outputs.token }}`,
  });
  assert.deepEqual(verify.run.trim().split('\n'), [
    'set -euo pipefail',
    '# A rollback to a single-file reader still verifies its own digest.',
    'if [[ "$CONTENT_DIGEST" == v1:* && ! -f apps/marketing/src/data/christmas-content.ts ]]; then',
    `  single="\${CONTENT_DIGEST#v1:}"`,
    `  export CONTENT_DIGEST="\${single%%:*}"`,
    'fi',
    'bun apps/marketing/scripts/import-gift-content.ts',
  ]);
  delete check.env;
  delete mint.with;
  delete verify.env;
  for (const name of [...DISPLAY_INPUTS, 'display-token.outputs.token']) {
    assert.ok(!JSON.stringify([stage.env, stage.jobs]).includes(name));
  }
});

test('direct verification is master-only with no deploy credentials, staging or artifacts', () => {
  const stage = parseYaml(publicDeployVercel);
  assert.equal(stage.on.workflow_dispatch, null);
  assert.equal(stage.on.workflow_call.inputs.source_sha.required, true);
  const job = stage.jobs.deploy;
  assert.equal(
    job.if,
    `\${{ github.ref == 'refs/heads/master' && github.event_name == 'workflow_dispatch' }}`,
  );
  assert.equal(job.env.FRONTEND_SHA, `\${{ inputs.source_sha || github.sha }}`);
  for (const key of [
    'VERCEL_TOKEN',
    'SENTRY_AUTH_TOKEN',
    'TURBO_TOKEN',
    'NEXT_PUBLIC_POSTHOG_KEY',
  ]) {
    assert.equal(
      job.env[key],
      `\${{ inputs.source_sha && secrets.${key} || '' }}`,
    );
  }
  assert.match(
    job.env.VERCEL_PROJECT_ID,
    /^\$\{\{ inputs\.source_sha && \([^)]+\) \|\| '' \}\}$/,
  );
  for (const step of job.steps) {
    if (
      step.uses?.startsWith('actions/checkout@') ||
      step.uses === './.github/actions/setup-bun-env'
    ) {
      assert.equal(
        step.if,
        `\${{ env.VERCEL_PROJECT_ID != '' || matrix.label == 'web' }}`,
      );
      continue;
    }
    if (step.name === 'Require verified input on direct runs') {
      assert.equal(
        step.if,
        `\${{ !inputs.source_sha && matrix.label == 'web' && steps.display.outputs.enabled != 'true' }}`,
      );
      assert.match(step.run, /exit 1/);
      continue;
    }
    if (
      ['display', 'display-token'].includes(step.id) ||
      step.name === 'Verify pinned display input' ||
      step.name === 'Skip optional frontend'
    )
      continue;
    assert.match(
      step.if,
      /inputs\.source_sha != ''|env\.VERCEL_PROJECT_ID != ''/,
      step.name,
    );
  }
});

test('a rollback reader gets only its verified gift digest', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'display-reader-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = parseYaml(publicDeployVercel).jobs.deploy.steps.find(
    (step) => step.name === 'Verify pinned display input',
  ).run;
  const gift = 'b'.repeat(64);
  const pair = `v1:${gift}:${'c'.repeat(64)}`;
  function read(digest, cwd) {
    const result = spawnSync(
      'bash',
      ['-c', `bun() { echo "$CONTENT_DIGEST"; }\n${script}`],
      {
        cwd,
        encoding: 'utf8',
        env: { CONTENT_DIGEST: digest },
      },
    );
    assert.equal(result.status, 0);
    return result.stdout.trim();
  }
  const current = fileURLToPath(new URL('../..', import.meta.url));
  assert.equal(read(pair, current), pair);
  assert.equal(read(pair, dir), gift);
  assert.equal(read(gift, current), gift);
  assert.equal(read(gift, dir), gift);
});

test('display configuration skips absent pins and rejects incomplete or untrusted input', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'display-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'source');
  const envFile = join(source, '.vercel/.env.production.local');
  for (const file of [
    'apps/marketing/scripts/import-gift-content.ts',
    'apps/marketing/src/data/gift-manifest.ts',
  ]) {
    mkdirSync(dirname(join(source, file)), { recursive: true });
    writeFileSync(join(source, file), '');
  }
  mkdirSync(dirname(envFile), { recursive: true });
  const output = join(dir, 'result');
  const script = parseYaml(publicDeployVercel).jobs.deploy.steps.find(
    (step) => step.id === 'display',
  ).run;
  const pins = {
    CONTENT_REPOSITORY: 'example',
    CONTENT_COMMIT: 'a'.repeat(40),
    CONTENT_DIGEST: 'b'.repeat(64),
  };
  function check(overrides, cwd = source) {
    writeFileSync(output, '');
    const result = spawnSync('bash', ['-c', script], {
      cwd,
      encoding: 'utf8',
      env: {
        GITHUB_REF: 'refs/heads/master',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_OUTPUT: output,
        GITHUB_ENV: output,
        ...pins,
        ...overrides,
      },
    });
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, '');
    return [result.status, readFileSync(output, 'utf8')];
  }
  assert.deepEqual(check({}, dir), [1, '']);
  for (let mask = 0; mask < 7; mask++) {
    const partial = Object.fromEntries(
      Object.keys(pins)
        .filter((_, i) => !(mask & (1 << i)))
        .map((key) => [key, '']),
    );
    assert.deepEqual(check(partial), [mask === 0 ? 0 : 1, '']);
  }
  for (const invalid of [
    { GITHUB_REF: 'refs/heads/feature' },
    { GITHUB_EVENT_NAME: 'pull_request_target' },
    { CONTENT_REPOSITORY: 'org/example' },
    { CONTENT_COMMIT: 'master' },
    { CONTENT_DIGEST: 'bad' },
    { CONTENT_DIGEST: `v1:${pins.CONTENT_DIGEST}:` },
    { CONTENT_DIGEST: `v2:${pins.CONTENT_DIGEST}:${pins.CONTENT_DIGEST}` },
  ])
    assert.deepEqual(check(invalid), [1, '']);
  assert.deepEqual(
    check({
      CONTENT_DIGEST: `v1:${pins.CONTENT_DIGEST}:${pins.CONTENT_DIGEST}`,
    }),
    check({}),
  );
  assert.deepEqual(check({}), [
    0,
    'enabled=true\nTURBO_CACHE=local:rw\nTURBO_TOKEN=\n',
  ]);

  // The pulled env file turns TURBO_REMOTE_ONLY on, and turbo refuses to start
  // when that meets TURBO_CACHE (v0.3.22, run 49737697797).
  writeFileSync(
    envFile,
    'KEPT="yes"\nTURBO_REMOTE_ONLY="true"\nTURBO_TOKEN="pulled"\n',
  );
  const toEnv = (text) =>
    Object.fromEntries(
      text
        .trim()
        .split('\n')
        .map((line) => line.replaceAll('"', '').split('=')),
    );
  const stepEnv = toEnv(check({})[1]);
  const pulledEnv = toEnv(readFileSync(envFile, 'utf8'));
  assert.deepEqual(pulledEnv, { KEPT: 'yes' });

  // `vercel build` keeps a job variable over the file only when it is not empty.
  const buildEnv = { ...stepEnv, ...pulledEnv };
  for (const [key, value] of Object.entries(stepEnv))
    if (value) buildEnv[key] = value;
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const plan = spawnSync(
    join(root, 'node_modules/.bin/turbo'),
    ['run', 'build', '--filter=@genfeedai/marketing', '--dry=json'],
    {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...buildEnv },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  assert.equal(plan.status, 0, plan.stderr);
});

test('rollback redeploy maps the same secrets as the release deploy', () => {
  assert.deepEqual(
    jobSecretMapping(
      reusableCallBlock(
        rollbackWorkflow,
        './.github/workflows/deploy-hosted-saas.yml',
      ),
    ),
    ENGINE_SECRETS,
  );
});

test('in-repo engine never clones console and keeps OpenTofu off the entry workflow', () => {
  assert.doesNotMatch(
    publicDeployCore,
    /repository: genfeedai\/console\.genfeed\.ai/,
  );
  assert.doesNotMatch(
    publicDeployCore,
    /token: \$\{\{ secrets\.CONSOLE_DEPLOY_TOKEN \}\}/,
  );
  assert.match(publicDeployCore, /Checkout public deploy engine/);
  assert.match(publicDeployCore, /environment: production/);
  assert.match(publicDeployCore, /aws-actions\/configure-aws-credentials/);
  assert.match(publicDeployCore, /Login to GHCR/);
  assert.match(publicDeployCore, /registry: ghcr.io/);
  assert.match(
    publicDeployCore,
    /uses: \.\/\.github\/workflows\/_deploy-hosted-saas-vercel\.yml/,
  );
  assert.doesNotMatch(
    publicDeployCore,
    /uses: genfeedai\/console\.genfeed\.ai\//,
  );
  assert.match(publicDeployVercel, /environment: production/);
  assert.doesNotMatch(publicDeployVercel, /secrets\.CONSOLE_DEPLOY_TOKEN/);
});

test('hosted SaaS site identity comes from GitHub environment variables', () => {
  const tofuVariables = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/variables.tf', import.meta.url),
    ),
    'utf8',
  );
  const tofuIam = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/iam.tf', import.meta.url),
    ),
    'utf8',
  );
  const tofuProviders = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/providers.tf', import.meta.url),
    ),
    'utf8',
  );

  assert.match(publicDeployCore, /Require hosted SaaS site variables/);
  assert.match(
    publicDeployCore,
    /-backend-config="bucket=\$\{TF_STATE_BUCKET\}"/,
  );
  assert.match(publicDeployCore, /vars\.RDS_INSTANCE_ID/);
  assert.match(
    publicDeployCore,
    /https:\/\/api\.\$\{DOMAIN\}\/v1\/health\/ready/,
  );
  assert.doesNotMatch(publicDeployCore, /vpc-[0-9a-f]{8,}/);
  assert.doesNotMatch(publicDeployCore, /prj_[A-Za-z0-9]+/);
  assert.doesNotMatch(publicDeployCore, /genfeed-data/);
  assert.doesNotMatch(publicDeployVercel, /prj_[A-Za-z0-9]+/);
  assert.doesNotMatch(publicDeployVercel, /team_[A-Za-z0-9]+/);
  assert.match(publicDeployVercel, /vars\.VERCEL_PROJECT_APP/);
  assert.match(publicDeployVercel, /Require selected Vercel project ids/);
  const vercelMatrix = publicDeployVercel.slice(
    publicDeployVercel.indexOf('strategy:'),
    publicDeployVercel.indexOf('env:'),
  );
  assert.doesNotMatch(vercelMatrix, /vars\.VERCEL_PROJECT_/);
  assert.match(tofuVariables, /variable "rds_instance_id"/);
  assert.doesNotMatch(tofuVariables, /default\s*=\s*"genfeed\.ai"/);
  assert.doesNotMatch(tofuVariables, /vpc-[0-9a-f]{8,}/);
  assert.doesNotMatch(tofuVariables, /genfeed-data/);
  assert.doesNotMatch(tofuIam, /cdn\.genfeed\.ai/);
  assert.match(tofuProviders, /backend "s3"/);
  assert.doesNotMatch(tofuProviders, /bucket\s*=\s*"genfeed-tfstate"/);
});

test('hosted SaaS owns the canonical browser app origin', () => {
  const localsTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/locals.tf', import.meta.url),
    ),
    'utf8',
  );
  const servicesTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/services.tf', import.meta.url),
    ),
    'utf8',
  );
  const internalEnv = servicesTf.slice(
    servicesTf.indexOf('internal_env ='),
    servicesTf.indexOf('module "service"'),
  );

  assert.match(
    internalEnv,
    /\{ name = "GENFEEDAI_APP_URL", value = "https:\/\/app\.\$\{var\.domain\}" \}/,
  );
  assert.match(
    localsTf,
    /reserved_env_names\s*=\s*toset\(concat\(\s*\[for e in local\.internal_env : e\.name\]/,
  );
});

test('scopes public ECS tasks to service-required secrets and IAM', () => {
  const localsTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/locals.tf', import.meta.url),
    ),
    'utf8',
  );
  const iamTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/iam.tf', import.meta.url),
    ),
    'utf8',
  );
  const servicesTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/services.tf', import.meta.url),
    ),
    'utf8',
  );

  assert.match(localsTf, /public_backend_secret_allowlist/);
  assert.match(localsTf, /public_backend_task_secrets/);
  assert.match(localsTf, /public_backend_forbidden_secret_names/);
  assert.match(servicesTf, /aws_iam_role\.public_task\.arn/);
  assert.match(servicesTf, /local\.public_backend_task_secrets\[each\.key\]/);
  assert.match(iamTf, /resource "aws_iam_role" "public_task"/);

  const allowlist = localsTf.slice(
    localsTf.indexOf('public_backend_secret_allowlist'),
    localsTf.indexOf('public_backend_task_secrets'),
  );
  const notificationsAllowlist = allowlist.slice(
    allowlist.indexOf('notifications = toset'),
  );
  assert.doesNotMatch(
    notificationsAllowlist,
    /"SYSTEM_NOTIFICATIONS_DISCORD_WEBHOOK_URL"/,
    'signup and billing destinations belong in encrypted admin configuration',
  );
  for (const forbidden of [
    'DATABASE_URL',
    'DIRECT_URL',
    'TOKEN_ENCRYPTION_KEY',
    'BETTER_AUTH_SECRET',
    'AWS_SECRET_ACCESS_KEY',
    'STRIPE_SECRET_KEY',
  ]) {
    assert.doesNotMatch(
      allowlist,
      new RegExp(`"${forbidden}"`),
      `public backend allowlist must not include ${forbidden}`,
    );
  }

  const publicTask = iamTf.slice(
    iamTf.indexOf('resource "aws_iam_role" "public_task"'),
  );
  assert.doesNotMatch(publicTask, /s3:PutObject|s3:DeleteObject|CdnBucket/);
});

test('gives the Apple push credentials to notifications only', () => {
  const read = (file) =>
    readFileSync(
      fileURLToPath(
        new URL(`../../infra/tofu/hosted-saas/${file}`, import.meta.url),
      ),
      'utf8',
    );
  const localsTf = read('locals.tf');

  assert.match(
    localsTf,
    /\n {2}service_task_secrets = concat\(\n {4}\[for secret in local\.task_secrets : secret if secret\.name != "APNS_CREDENTIALS"\],/,
  );
  assert.match(
    localsTf,
    /\n {4}notifications = toset\(\[[^\]]*"APNS_CREDENTIALS"/,
  );
  assert.equal(localsTf.split('"APNS_CREDENTIALS"').length - 1, 2);
  assert.doesNotMatch(
    read('services.tf'),
    /local\.task_secrets/,
    'the unfiltered list must not reach a task',
  );
});

test('injects each internal caller key only into the service that owns it', () => {
  const localsTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/locals.tf', import.meta.url),
    ),
    'utf8',
  );
  const servicesTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/services.tf', import.meta.url),
    ),
    'utf8',
  );

  for (const caller of [
    'FILES',
    'NOTIFICATIONS',
    'DISCORD',
    'SLACK',
    'TELEGRAM',
  ]) {
    assert.match(
      localsTf,
      new RegExp(
        `${caller.toLowerCase()}\\s*=\\s*"GENFEEDAI_API_KEY_${caller}"`,
      ),
    );
  }
  assert.match(
    localsTf,
    /excluded_ssm_secret_names\s*=\s*setunion\([^)]*internal_caller_key_secret_names/,
    'caller keys must not ride the recursive SSM injection',
  );
  assert.match(
    localsTf,
    /for caller, secret_name in local.internal_caller_key_secret_names/,
    'the API must receive parked caller keys too so the shared key cannot authorize bot routes',
  );
  assert.doesNotMatch(
    localsTf,
    /@genfeedai\/(discord|slack|telegram)/,
    'the chat bots are not hosted services',
  );
  assert.match(
    localsTf,
    /if service == "api" \|\| caller == trimsuffix\(service, "-render"\)\n/,
  );
  assert.deepEqual(
    [...localsTf.matchAll(/"?([\w-]+-render)"?\s*=\s*\{/g)].map(
      ([, name]) => name,
    ),
    ['files-render'],
    'only the files app may run under a second service name with its caller key',
  );
  assert.match(
    servicesTf,
    /local\.service_internal_caller_secrets\[each\.key\]/,
  );
  assert.doesNotMatch(
    localsTf.slice(localsTf.indexOf('public_backend_secret_allowlist')),
    /"GENFEEDAI_API_KEY_/,
    'public backend allowlists must not name caller keys',
  );
});

// Removes Terraform comments (#, // and /* */) while leaving string literals
// untouched, so a commented-out setting never satisfies an assertion.
function stripTerraformComments(source) {
  let result = '';
  let inString = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (inString) {
      result += char;
      if (char === '\\') {
        result += next ?? '';
        i += 1;
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
      result += char;
    } else if (char === '#' || (char === '/' && next === '/')) {
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
      result += '\n';
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 1;
      result += ' ';
    } else {
      result += char;
    }
  }
  return result;
}

// Returns the body of `resource "<type>" "<name>" { ... }` with comments
// removed, or an empty string when the resource is not declared.
function terraformResourceBody(source, type, name) {
  const code = stripTerraformComments(source);
  const header = new RegExp(`resource\\s+"${type}"\\s+"${name}"\\s*\\{`);
  const match = header.exec(code);
  if (!match) {
    return '';
  }
  const start = match.index + match[0].length;
  let depth = 1;
  let inString = false;
  for (let i = start; i < code.length; i += 1) {
    if (inString) {
      if (code[i] === '\\') {
        i += 1;
      } else if (code[i] === '"') {
        inString = false;
      }
    } else if (code[i] === '"') {
      inString = true;
    } else if (code[i] === '{') {
      depth += 1;
    } else if (code[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return code.slice(start, i);
      }
    }
  }
  return '';
}

const REDIS_RETENTION_PATTERN =
  /^\s*snapshot_retention_limit\s*=\s*[1-9]\d*\s*$/m;

function hasActiveRedisRetention(source) {
  return REDIS_RETENTION_PATTERN.test(
    terraformResourceBody(source, 'aws_elasticache_replication_group', 'redis'),
  );
}

test('requires active Redis backup retention inside the replication group', () => {
  const group = (body) =>
    `resource "aws_elasticache_replication_group" "redis" {\n${body}\n}\n`;
  const other = `resource "aws_elasticache_cluster" "other" {\n  snapshot_retention_limit = 7\n}\n`;

  // Active seven-day retention on the intended resource passes.
  assert.equal(
    hasActiveRedisRetention(group('  snapshot_retention_limit = 7')),
    true,
  );
  // Commented out (all three Terraform comment styles) fails.
  assert.equal(
    hasActiveRedisRetention(group('  # snapshot_retention_limit = 7')),
    false,
  );
  assert.equal(
    hasActiveRedisRetention(group('  // snapshot_retention_limit = 7')),
    false,
  );
  assert.equal(
    hasActiveRedisRetention(group('  /* snapshot_retention_limit = 7 */')),
    false,
  );
  // Missing or zero fails.
  assert.equal(hasActiveRedisRetention(group('  port = 6379')), false);
  assert.equal(
    hasActiveRedisRetention(group('  snapshot_retention_limit = 0')),
    false,
  );
  // A positive value on a different resource fails.
  assert.equal(
    hasActiveRedisRetention(`${other}${group('  port = 6379')}`),
    false,
  );
  // Nested blocks and string braces do not end the resource early.
  assert.equal(
    hasActiveRedisRetention(
      group(
        '  description = "a # b }"\n  lifecycle {\n    ignore_changes = []\n  }\n  snapshot_retention_limit = 7',
      ),
    ),
    true,
  );
});

test('requires Redis TLS plus AUTH for shared ECS tasks', () => {
  const localsTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/locals.tf', import.meta.url),
    ),
    'utf8',
  );
  const elasticacheTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/elasticache.tf', import.meta.url),
    ),
    'utf8',
  );
  const servicesTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/services.tf', import.meta.url),
    ),
    'utf8',
  );
  const variablesTf = readFileSync(
    fileURLToPath(
      new URL('../../infra/tofu/hosted-saas/variables.tf', import.meta.url),
    ),
    'utf8',
  );

  assert.match(elasticacheTf, /transit_encryption_enabled\s+=\s+true/);
  assert.match(elasticacheTf, /transit_encryption_mode\s+=\s+"required"/);
  // A single node with no snapshot loses every queued job when it is replaced.
  assert.equal(hasActiveRedisRetention(elasticacheTf), true);
  assert.match(
    elasticacheTf,
    /auth_token\s+=\s+random_password\.redis_auth_token\.result/,
  );
  assert.match(
    elasticacheTf,
    /auth_token_update_strategy\s+=\s+var\.redis_auth_token_update_strategy/,
  );
  assert.match(
    variablesTf,
    /variable "redis_auth_token_update_strategy"[\s\S]*default\s+=\s+"SET"/,
  );
  assert.doesNotMatch(
    elasticacheTf,
    /transit_encryption_mode\s+=\s+"preferred"/,
  );
  assert.doesNotMatch(elasticacheTf, /ignore_changes\s+=\s+\[auth_token/);
  assert.match(
    elasticacheTf,
    /data "aws_elasticache_replication_group" "current"/,
  );
  assert.match(
    elasticacheTf,
    /replication_group_id\s+=\s+"\$\{local\.name_prefix\}-redis"/,
  );
  assert.match(
    localsTf,
    /valueFrom\s+=\s+aws_ssm_parameter\.redis_password\.arn/,
  );
  assert.doesNotMatch(localsTf, /redis_task_secrets\s+=\s+\[\]/);
  assert.match(servicesTf, /REDIS_TLS", value = "true"/);
  assert.match(servicesTf, /rediss:\/\//);
  assert.match(
    servicesTf,
    /data\.aws_elasticache_replication_group\.current\.primary_endpoint_address/,
  );
  assert.doesNotMatch(
    servicesTf,
    /aws_elasticache_replication_group\.redis\.primary_endpoint_address/,
  );
  assert.match(
    publicDeployCore,
    /-exclude=aws_elasticache_replication_group\.redis/,
  );
  assert.match(publicDeployCore, /Require Redis TLS and AUTH/);
  const registerApply = publicDeployCore.slice(
    publicDeployCore.indexOf(
      'Register migration, backfill, and boot-smoke task definitions',
    ),
    publicDeployCore.indexOf('Snapshot RDS before migrations'),
  );
  const rollApply = publicDeployCore.slice(
    publicDeployCore.indexOf('Roll metadata clients before Files'),
    publicDeployCore.indexOf('Wait for services stable'),
  );
  const authApply = publicDeployCore.slice(
    publicDeployCore.indexOf('Require Redis TLS and AUTH'),
    publicDeployCore.indexOf('Print active service logs on rollout failure'),
  );
  assert.match(registerApply, /-target=aws_ecs_task_definition\.migrate/);
  assert.doesNotMatch(registerApply, /-exclude=/);
  assert.match(rollApply, /-exclude=aws_elasticache_replication_group\.redis/);
  assert.doesNotMatch(rollApply, /-target=/);
  assert.match(authApply, /AuthTokenEnabled/);
  assert.match(authApply, /TF_VAR_redis_auth_token_update_strategy=ROTATE/);
  assert.match(authApply, /-target=aws_elasticache_replication_group\.redis/);
  assert.doesNotMatch(authApply, /-exclude=/);
});

test('passes deploy values through env instead of interpolating into shell or JS', () => {
  assert.match(publicDeployCore, /SOURCE_SHA: \$\{\{ inputs\.source_sha \}\}/);
  assert.match(
    publicDeployCore,
    /run: bun ops\/scripts\/deploy\/hosted-saas\/prepare-server-image\.ts/,
  );
  assert.match(
    publicDeployCore,
    /IMAGE_SHA: \$\{\{ steps\.image\.outputs\.sha \}\}/,
  );
  assert.match(publicDeployCore, /const sourceSha = process\.env\.SOURCE_SHA/);
  assert.match(
    publicDeployCore,
    /echo "Public source SHA: \\`\$\{SOURCE_SHA\}\\`"/,
  );
  assert.doesNotMatch(
    publicDeployCore,
    /Public source SHA: \\`\$\{\{ inputs\.source_sha \}\}/,
  );
  assert.doesNotMatch(publicDeployCore, /-var="image_tag=\$\{\{/);
  assert.doesNotMatch(
    publicDeployCore,
    /SHA="\$\{\{ steps\.image\.outputs\.sha \}\}"/,
  );
});

test('authenticates to the private GHCR server package before inspect or copy', () => {
  const releasing = readFileSync(
    fileURLToPath(new URL('../../RELEASING.md', import.meta.url)),
    'utf8',
  );

  assert.match(
    publicDeployCore,
    /uses: docker\/login-action@[0-9a-f]{40} # v4\.\d+\.\d+/,
  );
  assert.match(publicDeployCore, /registry: ghcr\.io/);
  assert.match(publicDeployCore, /password: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(publicDeployCore, /private GHCR package/);
  assert.match(
    publicDeployCore,
    /imagetools inspect "\$\{REPO\}:\$1" >\/dev\/null\n/,
  );
  assert.doesNotMatch(
    publicDeployCore,
    /imagetools inspect "\$\{REPO\}:\$1" >\/dev\/null 2>&1/,
  );
  assert.match(
    releasing,
    /Do not change the visibility of the internal `genfeed\.ai\/server` package/,
  );
  assert.match(releasing, /authenticates to GHCR with `GITHUB_TOKEN`/);
});

test('keeps smoke retry budget consistent with the configured URL set', () => {
  const smokeJob = publicDeployCore.slice(
    publicDeployCore.indexOf('post-deploy-smoke:'),
    publicDeployCore.indexOf('report-post-deploy-smoke-failure:'),
  );
  const timeoutMinutes = Number(
    smokeJob.match(/timeout-minutes:\s+(\d+)/)?.[1],
  );
  const retry = Number(smokeJob.match(/SMOKE_RETRY:\s+"(\d+)"/)?.[1]);
  const retryDelay = Number(
    smokeJob.match(/SMOKE_RETRY_DELAY:\s+"(\d+)"/)?.[1],
  );
  const maxTime = Number(smokeJob.match(/SMOKE_MAX_TIME:\s+"(\d+)"/)?.[1]);

  assert.equal(Number.isFinite(timeoutMinutes), true);
  assert.equal(retry, 6);
  assert.equal(retryDelay, 10);
  assert.equal(maxTime, 20);
  assert.match(smokeJob, /smoke_specs=\(/);
  assert.match(smokeJob, /url_count="\$\{#smoke_specs\[@\]\}"/);
  assert.match(smokeJob, /budget_seconds=/);
  assert.match(smokeJob, /api-ready\|https:\/\/api\.\$\{DOMAIN\}/);
  assert.match(smokeJob, /mcp-health\|https:\/\/mcp\.\$\{DOMAIN\}/);
  assert.match(
    smokeJob,
    /notifications-health\|https:\/\/notifications\.\$\{DOMAIN\}/,
  );
  assert.match(smokeJob, /if \[ -n "\$\{DOCS_HOST\}" \]/);

  const requiredUrls = 5;
  const optionalDocs = 1;
  const perUrlSeconds = (retry + 1) * maxTime + retry * retryDelay;
  const maxBudgetSeconds = (requiredUrls + optionalDocs) * perUrlSeconds;
  assert.equal(perUrlSeconds, 200);
  assert.ok(
    timeoutMinutes * 60 >= maxBudgetSeconds,
    `timeout-minutes ${timeoutMinutes} must cover ${requiredUrls + optionalDocs} URLs at ${perUrlSeconds}s each`,
  );
});

test('blocks irreversible promotion until normal or recovered SaaS evidence is exact', () => {
  for (const jobId of [
    'promote-community',
    'publish-packages',
    'publish-release',
  ]) {
    const block = jobBlock(jobId);
    assert.match(
      block,
      /needs:[\s\S]*deploy-saas/,
      `${jobId} must wait for deploy-saas`,
    );
    assert.match(block, /needs\.deploy-saas\.result == 'success'/);
    assert.doesNotMatch(block, /deploy-saas-via-operations/);
    assert.match(
      block,
      /needs\.validate-release\.outputs\.recovery_mode == 'true'[\s\S]*needs\.validate-release\.outputs\.recovery_saas_verified == 'true'[\s\S]*needs\.deploy-saas\.result == 'skipped'/,
      `${jobId} must promote a recovery only from validated historical SaaS evidence`,
    );
  }
});

test('notifies release watch when production deploy succeeds, before npm and publication', () => {
  const notify = jobBlock('notify-release');
  assert.match(notify, /name: Notify production deploy/);
  assert.match(notify, /uses: \.\/\.github\/workflows\/notify-release\.yml/);
  assert.match(notify, /needs:[\s\S]*- validate-release[\s\S]*- deploy-saas/);
  assert.match(notify, /needs\.deploy-saas\.result == 'success'/);
  assert.match(
    notify,
    /tag: \$\{\{ needs\.validate-release\.outputs\.release_tag \}\}/,
  );
  assert.match(
    notify,
    /sha: \$\{\{ needs\.validate-release\.outputs\.release_sha \}\}/,
  );
  assert.match(notify, /trigger: production-deploy/);
  assert.match(notify, /permissions:\n {6}contents: read\n/);
  assert.doesNotMatch(
    notify,
    /id-token:|packages:|issues:|actions:|pull-requests:/,
  );
  assert.doesNotMatch(
    notify,
    /publish-packages|promote-community|publish-release/,
  );
  assert.doesNotMatch(notify, /secrets:\s*inherit/);
  assert.deepEqual(jobSecretMapping(notify), [
    'RELEASE_WATCH_WEBHOOK_URL',
    'RELEASE_WATCH_WEBHOOK_AUTH',
    'QA_POST_DEPLOY_WEBHOOK_URL',
    'QA_POST_DEPLOY_WEBHOOK_AUTH',
  ]);

  for (const jobId of [
    'promote-community',
    'publish-packages',
    'publish-release',
  ]) {
    assert.doesNotMatch(
      jobBlock(jobId),
      /notify-release/,
      `${jobId} must not wait for the release notification`,
    );
  }

  const dispatch = notifyReleaseWorkflow.slice(
    notifyReleaseWorkflow.indexOf('\n  workflow_dispatch:\n'),
    notifyReleaseWorkflow.indexOf('\nconcurrency:\n'),
  );
  assert.match(dispatch, /tag:\n {8}description:[\s\S]*?\n {8}required: true/);
  assert.match(dispatch, /sha:\n {8}description:[\s\S]*?\n {8}required: false/);
  assert.doesNotMatch(dispatch, /^\s*trigger:/m);
  assert.doesNotMatch(notifyReleaseWorkflow, /workflow_run:/);
  assert.match(
    notifyReleaseWorkflow,
    /group: notify-release-\$\{\{ inputs\.tag \}\}/,
  );
  assert.match(notifyReleaseWorkflow, /cancel-in-progress: false/);
  assert.match(notifyReleaseWorkflow, /permissions:\n {2}contents: read\n/);
  // Only Release's call may swallow a failure; a manual dispatch shows it.
  assert.match(
    notifyReleaseWorkflow,
    /continue-on-error: \$\{\{ inputs\.trigger == 'production-deploy' \}\}/,
  );
  assert.doesNotMatch(notifyReleaseWorkflow, /isDraft or \.isPrerelease/);
  assert.match(notifyReleaseWorkflow, /\.isPrerelease/);
  // Release notifies while its GitHub release is still a draft, which a
  // contents:read token cannot see (#8300).
  assert.match(
    notifyReleaseWorkflow,
    /elif \[ "\$trigger" = "production-deploy" \] && grep -qi 'release not found' "\$lookup_error"; then[\s\S]*?isDraft:true, isPrerelease:false/,
  );
  assert.match(
    notifyReleaseWorkflow,
    /echo "::error::release \$tag could not be read; nothing sent"\n {12}exit 1/,
  );
  assert.match(
    notifyReleaseWorkflow,
    /trigger="\$\{TRIGGER:-workflow_dispatch\}"[\s\S]*gh release view/,
    'the trigger must be known before the release lookup',
  );
  assert.match(
    notifyReleaseWorkflow,
    /draft:\$release\.isDraft, trigger:\$trigger/,
  );
  assert.match(notifyReleaseWorkflow, /event:"release\.published"/);
  assert.match(notifyReleaseWorkflow, /args\+=\(-H "\$auth"\)/);
  assert.match(
    notifyReleaseWorkflow,
    /echo "::warning::failed to notify \$name"/,
  );
});

test('caps pre-migration RDS snapshots before creating the next one', () => {
  const snapshotStep = publicDeployCore.slice(
    publicDeployCore.indexOf('Snapshot RDS before migrations'),
    publicDeployCore.indexOf('Run DB migrations'),
  );
  assert.match(snapshotStep, /PRE_MIGRATE_SNAPSHOTS_KEEP: "5"/);
  assert.match(snapshotStep, /PRE_MIGRATE_CONSOLE_SNAPSHOTS_KEEP: "3"/);
  assert.ok(
    snapshotStep.indexOf('aws rds delete-db-snapshot') <
      snapshotStep.indexOf('aws rds create-db-snapshot'),
    'old snapshots are pruned before the new one is created',
  );

  const filter = snapshotStep.match(
    /--argjson keep_console "\$PRE_MIGRATE_CONSOLE_SNAPSHOTS_KEEP" '([\s\S]+?)'/,
  )?.[1];
  assert.ok(filter, 'the prune jq filter is present');

  const snapshots = [
    ['pre-migrate-aaa-20260901000000', '2026-09-01T00:00:00Z'],
    ['pre-migrate-bbb-20260902000000', '2026-09-02T00:00:00Z'],
    ['pre-migrate-ccc-20260903000000', '2026-09-03T00:00:00Z'],
    ['pre-migrate-console-0f0a1efff301-1', '2026-08-01T00:00:00Z'],
    ['pre-migrate-console-3da15438da8a-1', '2026-08-02T00:00:00Z'],
    ['pre-migrate-console-7839211f858e-1', '2026-08-03T00:00:00Z'],
    ['marketplace-pre-migrate-99ab93288342-1', '2026-08-01T00:00:00Z'],
    ['pre-purge-dead-accounts-20261014104706', '2026-08-02T00:00:00Z'],
    ['post-content-reset-20260728-2144', '2026-08-03T00:00:00Z'],
  ];
  const result = spawnSync(
    'jq',
    [
      '-r',
      '--argjson',
      'keep_core',
      '2',
      '--argjson',
      'keep_console',
      '2',
      filter,
    ],
    {
      input: JSON.stringify(snapshots),
      encoding: 'utf8',
    },
  );
  if (result.error?.code === 'ENOENT') return;
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stdout,
    'pre-migrate-aaa-20260901000000\npre-migrate-console-0f0a1efff301-1\n',
  );
});

const FRONTENDS = ['frontend', 'app', 'web', 'docs'];
const TARGETS = ['everything', ...FRONTENDS, 'server'];

// Evaluates the expression subset these workflows use, as GitHub does.
function evaluate(expression, { inputs, needs = {}, cancelled = false }) {
  const body = expression
    .replace(/^\$\{\{|\}\}$/g, '')
    .replace(/needs\.([\w-]+)\.result/g, (_, job) => {
      assert.ok(job in needs, `${job} is not in needs`);
      return `needs['${job}']`;
    });
  return new Function(
    'inputs',
    'needs',
    'contains',
    'fromJSON',
    'format',
    'always',
    'cancelled',
    `return (${body});`,
  )(
    inputs,
    needs,
    (list, item) => list.includes(item),
    JSON.parse,
    (template, value) => template.replace('{0}', value),
    () => true,
    () => cancelled,
  );
}

// Walks the core jobs in order. `outcomes` overrides the result of jobs that run.
function runDeploy({ target, dry_run = false, outcomes = {}, cancelled }) {
  const { jobs } = parseYaml(publicDeployCore);
  const inputs = { target, dry_run };
  const results = {};
  for (const [name, job] of Object.entries(jobs)) {
    const needs = Object.fromEntries(
      [job.needs ?? []].flat().map((dependency) => {
        assert.ok(dependency in results, `${dependency} must come first`);
        return [dependency, results[dependency]];
      }),
    );
    // Without a status function GitHub adds success(), which a skip fails.
    const handlesStatus = /always\(\)|cancelled\(\)/.test(job.if);
    const runs =
      (handlesStatus ||
        Object.values(needs).every((result) => result === 'success')) &&
      evaluate(job.if, { inputs, needs, cancelled });
    results[name] = runs ? (outcomes[name] ?? 'success') : 'skipped';
  }
  return results;
}

const ran = (results) =>
  Object.keys(results).filter((job) => results[job] !== 'skipped');

test('each deploy target runs only its own side, and smokes it', () => {
  const frontendOnly = [
    'verify-frontend-compatibility',
    'deploy-vercel-frontends',
    'promote-vercel-frontends',
    'post-deploy-smoke',
  ];
  const expected = {
    everything: [
      'deploy',
      'deploy-vercel-frontends',
      'promote-vercel-frontends',
      'post-deploy-smoke',
      'promote-server-image',
    ],
    server: ['deploy', 'post-deploy-smoke', 'promote-server-image'],
    ...Object.fromEntries(FRONTENDS.map((target) => [target, frontendOnly])),
  };
  for (const target of TARGETS)
    assert.deepEqual(ran(runDeploy({ target })), expected[target], target);
});

test('a dry run of any target only runs its read-only check', () => {
  for (const target of TARGETS)
    assert.deepEqual(
      ran(runDeploy({ target, dry_run: true })),
      [FRONTENDS.includes(target) ? 'verify-frontend-compatibility' : 'deploy'],
      target,
    );
});

test('a failed or cancelled step never counts as a side the target left out', () => {
  for (const result of ['failure', 'cancelled']) {
    for (const target of TARGETS) {
      for (const job of ['deploy', 'verify-frontend-compatibility']) {
        const results = runDeploy({ target, outcomes: { [job]: result } });
        if (results[job] !== result) continue;
        assert.equal(results['promote-vercel-frontends'], 'skipped', target);
        assert.equal(results['promote-server-image'], 'skipped', target);
        assert.equal(results['post-deploy-smoke'], 'skipped', target);
      }
      for (const job of [
        'deploy-vercel-frontends',
        'promote-vercel-frontends',
        'post-deploy-smoke',
      ]) {
        const results = runDeploy({ target, outcomes: { [job]: result } });
        if (results[job] !== result) continue;
        assert.equal(results['promote-server-image'], 'skipped', target);
      }
    }
  }
  // Half-promoted frontends are live, so they are still smoked.
  const partial = runDeploy({
    target: 'frontend',
    outcomes: { 'promote-vercel-frontends': 'failure' },
  });
  assert.equal(partial['post-deploy-smoke'], 'success');
});

test('one frontend target stages and promotes just that frontend', () => {
  const promote = readFileSync(
    fileURLToPath(
      new URL(
        '../../.github/workflows/_deploy-hosted-saas-vercel-promote.yml',
        import.meta.url,
      ),
    ),
    'utf8',
  );
  for (const workflow of [publicDeployVercel, promote]) {
    const [job] = Object.values(parseYaml(workflow).jobs);
    for (const target of TARGETS)
      assert.deepEqual(
        evaluate(job.strategy.matrix.label, { inputs: { target } }),
        ['app', 'web', 'docs'].includes(target)
          ? [target]
          : ['app', 'web', 'docs'],
      );
  }
});

test('targets default to everything, and releases and rollbacks never narrow them', () => {
  const entry = parseYaml(publicDeployWorkflow);
  assert.deepEqual(entry.on.workflow_dispatch.inputs.target.options, TARGETS);
  for (const inputs of [
    entry.on.workflow_dispatch.inputs,
    entry.on.workflow_call.inputs,
    parseYaml(publicDeployCore).on.workflow_call.inputs,
  ])
    assert.equal(inputs.target.default, 'everything');
  assert.ok(!('target' in parseYaml(releaseWorkflow).jobs['deploy-saas'].with));
  assert.ok(!('target' in parseYaml(rollbackWorkflow).jobs.deploy.with));
  for (const [workflow, job] of [
    [entry, 'deploy'],
    [parseYaml(publicDeployCore), 'deploy-vercel-frontends'],
    [parseYaml(publicDeployCore), 'promote-vercel-frontends'],
  ])
    assert.equal(workflow.jobs[job].with.target, `\${{ inputs.target }}`);
});

test('master supplies the source check, and only its result is deployed', () => {
  const { jobs } = parseYaml(publicDeployWorkflow);
  const { steps, outputs } = jobs['validate-and-resolve'];
  const checkout = steps.find((step) =>
    step.uses?.startsWith('actions/checkout'),
  );
  assert.equal(checkout.with.ref, undefined);
  const verify = steps.findIndex((step) => step.id === 'resolve');
  assert.ok(verify > steps.indexOf(checkout));
  assert.match(steps[verify].run, /verify-source-commit\.mjs/);
  assert.equal(steps[verify].env.RELEASE_TAG, `\${{ inputs.release_tag }}`);
  assert.equal(outputs.source_sha, `\${{ steps.resolve.outputs.source_sha }}`);
  assert.equal(
    jobs.deploy.with.source_sha,
    `\${{ needs.validate-and-resolve.outputs.source_sha }}`,
  );
});
