import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const require = createRequire(new URL('../package.json', import.meta.url));
const prismaEntrypoint = require.resolve('prisma/build/index.js');
const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const release = process.argv.find((arg) => arg.startsWith('--from='))?.slice(7);
assert(
  release && (release === 'HEAD' || /^v\d+\.\d+\.\d+$/.test(release)),
  'Pass --from=vX.Y.Z for the previous published stable release, or --from=HEAD for repeated-release verification',
);
const adminUrl = process.env.UPGRADE_VERIFY_ADMIN_URL;
assert(
  adminUrl,
  'Set UPGRADE_VERIFY_ADMIN_URL to a disposable PostgreSQL server',
);
const parsedAdmin = new URL(adminUrl);
assert(
  ['localhost', '127.0.0.1', '[::1]'].includes(parsedAdmin.hostname),
  'Upgrade verification only accepts a local disposable database server',
);
const baselineSha = execFileSync(
  'git',
  [
    'rev-parse',
    '--verify',
    release === 'HEAD' ? 'HEAD^{commit}' : `refs/tags/${release}^{commit}`,
  ],
  { cwd: root, encoding: 'utf8' },
).trim();
const artifactsRoot = join(homedir(), '.codex/artifacts');
await mkdir(artifactsRoot, { recursive: true });
const artifact = await mkdtemp(join(artifactsRoot, 'release-upgrade-'));
const database = `release_upgrade_${process.pid}_${Date.now()}`;
const connectionUrl = new URL(adminUrl);
connectionUrl.pathname = `/${database}`;
const connectionString = connectionUrl.toString();
const admin = new Client({ connectionString: adminUrl });
const db = new Client({ connectionString });
const migrate = (config: string) =>
  execFileSync(
    process.execPath,
    [prismaEntrypoint, 'migrate', 'deploy', '--config', config],
    {
      cwd: root,
      env: { ...process.env, DATABASE_URL: connectionString },
      stdio: 'inherit',
    },
  );

let created = false;
try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${database}"`);
  created = true;
  const files = execFileSync(
    'git',
    ['ls-tree', '-r', '--name-only', baselineSha, 'packages/prisma/prisma'],
    { cwd: root, encoding: 'utf8' },
  )
    .trim()
    .split('\n')
    .filter(
      (path) => path.endsWith('schema.prisma') || path.includes('/migrations/'),
    );
  for (const path of files) {
    const destination = join(artifact, path);
    await mkdir(resolve(destination, '..'), { recursive: true });
    await writeFile(
      destination,
      execFileSync('git', ['show', `${baselineSha}:${path}`], { cwd: root }),
    );
  }
  const config = join(artifact, 'prisma.config.mjs');
  await writeFile(
    config,
    `export default ${JSON.stringify({
      schema: join(artifact, 'packages/prisma/prisma/schema.prisma'),
      migrations: { path: join(artifact, 'packages/prisma/prisma/migrations') },
      datasource: { url: connectionString },
    })}`,
  );
  migrate(config);
  await db.connect();
  // Fixture shape follows the baseline schema: 20260926090000_member_current_brand
  // retired brands."isSelected" and made members."currentBrandId" required, so a
  // baseline at or after it takes the post-migration shape and one before it
  // takes the historical shape the migration backfills.
  const columnExists = async (table: string, column: string) =>
    (
      await db.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
        [table, column],
      )
    ).rowCount === 1;
  const hadIsSelected = await columnExists('brands', 'isSelected');
  const hadCurrentBrand = await columnExists('members', 'currentBrandId');
  assert.notEqual(
    hadIsSelected,
    hadCurrentBrand,
    'Baseline must carry exactly one of brands.isSelected and members.currentBrandId',
  );
  const brandColumns = (isSelected: boolean, isDeleted: boolean) => ({
    names: `${hadIsSelected ? '"isSelected", ' : ''}${isDeleted ? '"isDeleted", ' : ''}`,
    values: `${hadIsSelected ? `${isSelected}, ` : ''}${isDeleted ? 'true, ' : ''}`,
  });
  const memberInsert = (
    id: string,
    organizationId: string,
    currentBrandId: string,
  ) => `INSERT INTO members (id, "organizationId", "userId", "roleId", ${hadCurrentBrand ? '"currentBrandId", ' : ''}"updatedAt")
    VALUES ('${id}', '${organizationId}', 'upgrade-user', 'upgrade-role', ${hadCurrentBrand ? `'${currentBrandId}', ` : ''}NOW());`;
  const liveBrand = brandColumns(true, false);
  const deletedBrand = brandColumns(false, true);
  await db.query(`INSERT INTO users (id, handle, email, "updatedAt")
    VALUES ('upgrade-user', 'upgrade-user', 'upgrade@example.invalid', NOW());
    INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
    VALUES ('upgrade-org', 'upgrade-user', 'Upgrade', 'upgrade-org', NOW());
    INSERT INTO brands (id, "organizationId", "userId", slug, label, ${liveBrand.names}"updatedAt")
    VALUES ('upgrade-brand', 'upgrade-org', 'upgrade-user', 'upgrade-brand', 'Upgrade', ${liveBrand.values}NOW());
    INSERT INTO credentials (id, "organizationId", "brandId", "userId", platform, "accessToken", "refreshToken", "updatedAt")
    VALUES ('upgrade-credential', 'upgrade-org', 'upgrade-brand', 'upgrade-user', 'YOUTUBE', 'synthetic-access', 'synthetic-refresh', NOW());
    INSERT INTO credentials (id, platform, "accessToken", "isDeleted", "updatedAt")
    VALUES ('upgrade-deleted', 'YOUTUBE', 'synthetic-deleted', true, NOW());
    -- #5291 fixtures: member_current_brand (20260926090000) must backfill
    -- every historical shape, not just an org with a live selected brand.
    INSERT INTO roles (id, label, key, "updatedAt")
    VALUES ('upgrade-role', 'Upgrade Role', 'upgrade-role', NOW());
    ${memberInsert('upgrade-member', 'upgrade-org', 'upgrade-brand')}
    -- Org whose only brand is soft-deleted (e.g. the last brand was
    -- removed pre-#5219, when BrandsService.remove had no last-brand guard).
    INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
    VALUES ('upgrade-org-deleted-brand', 'upgrade-user', 'Upgrade Deleted Brand', 'upgrade-org-deleted-brand', NOW());
    INSERT INTO brands (id, "organizationId", "userId", slug, label, ${deletedBrand.names}"updatedAt")
    VALUES ('upgrade-brand-deleted', 'upgrade-org-deleted-brand', 'upgrade-user', 'upgrade-brand-deleted', 'Upgrade Deleted Brand', ${deletedBrand.values}NOW());
    ${memberInsert('upgrade-member-deleted-brand-org', 'upgrade-org-deleted-brand', 'upgrade-brand-deleted')}
    -- Org with a member row but zero brand rows at all (brand relocation
    -- emptied it, or it never had one). Only representable before
    -- members."currentBrandId" became a required foreign key.
    INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
    VALUES ('upgrade-org-no-brand', 'upgrade-user', 'Upgrade No Brand', 'upgrade-org-no-brand', NOW());
    ${hadCurrentBrand ? '' : memberInsert('upgrade-member-no-brand', 'upgrade-org-no-brand', '')}
    -- #5407 fixtures: the running deployment's platform-settings singleton
    -- and a recorded system event, whose earliest occurrence becomes the
    -- recording start once SYSTEM_EVENTS_ENABLED_AT leaves env.
    INSERT INTO platform_settings (id, key, "updatedAt")
    VALUES ('upgrade-platform-settings', 'platform', NOW());
    INSERT INTO system_event_webhooks (id, type, payload, "occurredAt", "updatedAt")
    VALUES ('user.created/upgrade-user', 'user.created', '{}', '2026-09-20 10:00:00', NOW()),
      ('user.created/upgrade-user-later', 'user.created', '{}', '2026-09-21 10:00:00', NOW())`);
  // #5407: whether the baseline already carried the feature-switch columns
  // (a `--from=HEAD` run). Only an upgrade across the migration seeds values.
  const hadFeatureSwitches =
    (
      await db.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_name = 'platform_settings' AND column_name = 'isMediaPerceptionEnabled'`,
      )
    ).rowCount === 1;
  migrate(join(root, 'packages/prisma/prisma.config.mjs'));

  assert.equal(
    (
      await db.query('SELECT "userId" FROM organizations WHERE id = $1', [
        'upgrade-org',
      ])
    ).rows[0].userId,
    'upgrade-user',
  );
  assert.equal(
    (
      await db.query('SELECT "organizationId" FROM brands WHERE id = $1', [
        'upgrade-brand',
      ])
    ).rows[0].organizationId,
    'upgrade-org',
  );
  // #5407: 20260927200000_platform_feature_switches carries production's
  // env values onto the existing singleton and leaves the rest at defaults.
  const platformSettings = (
    await db.query(
      `SELECT "isMediaPerceptionEnabled", "isEmailVerificationRequired",
         "systemEventsEnabledAt" IS NULL AS "isRecordingOff",
         "systemEventsEnabledAt" = TIMESTAMP '2026-09-20 10:00:00' AS "isRecordingFromFirstEvent",
         "moderationMode", "moderationThresholds",
         "untrustedContentMinConfidence", "taskRoutingDecisionMode"
       FROM platform_settings WHERE key = 'platform'`,
    )
  ).rows[0];
  assert.equal(platformSettings.moderationMode, 'shadow');
  assert.deepEqual(platformSettings.moderationThresholds, {});
  assert.equal(platformSettings.untrustedContentMinConfidence, 0.95);
  assert.equal(platformSettings.taskRoutingDecisionMode, 'shadow');
  if (hadFeatureSwitches) {
    assert.equal(platformSettings.isMediaPerceptionEnabled, true);
    assert.equal(platformSettings.isEmailVerificationRequired, false);
    assert.equal(platformSettings.isRecordingOff, true);
  } else {
    assert.equal(platformSettings.isMediaPerceptionEnabled, false);
    assert.equal(platformSettings.isEmailVerificationRequired, true);
    assert.equal(platformSettings.isRecordingFromFirstEvent, true);
  }
  // #5291: 20260926090000_member_current_brand must have backfilled
  // Member.currentBrandId for every historical shape without aborting —
  // a live selected brand, an org whose only brand is soft-deleted, and an
  // org with a member but no brand row at all (placeholder-brand fallback).
  assert.equal(
    (
      await db.query('SELECT "currentBrandId" FROM members WHERE id = $1', [
        'upgrade-member',
      ])
    ).rows[0].currentBrandId,
    'upgrade-brand',
  );
  assert.equal(
    (
      await db.query('SELECT "currentBrandId" FROM members WHERE id = $1', [
        'upgrade-member-deleted-brand-org',
      ])
    ).rows[0].currentBrandId,
    'upgrade-brand-deleted',
  );
  // A baseline that already has members.currentBrandId cannot hold a member of
  // a brandless org, so the placeholder-brand backfill only runs on older ones.
  if (!hadCurrentBrand) {
    const noBrandMember = (
      await db.query('SELECT "currentBrandId" FROM members WHERE id = $1', [
        'upgrade-member-no-brand',
      ])
    ).rows[0];
    assert(
      typeof noBrandMember.currentBrandId === 'string' &&
        noBrandMember.currentBrandId.length > 0,
      'member of a brandless org must receive a non-null currentBrandId',
    );
    // The placeholder brand id must be a valid Genfeed entity id — every route
    // and validator that checks a brand id (select/switch, generation, PATCH)
    // rejects anything else. Mirrors the UUID branch of isEntityId in
    // packages/contracts/src/api-types/helpers/entity-id.ts (that package
    // isn't a dependency of @genfeedai/prisma, so the regex is duplicated
    // here rather than imported).
    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    assert(
      uuidPattern.test(noBrandMember.currentBrandId),
      `placeholder brand id must be a valid entity id, got ${noBrandMember.currentBrandId}`,
    );
    const placeholderBrand = (
      await db.query(
        'SELECT "organizationId", "isDeleted" FROM brands WHERE id = $1',
        [noBrandMember.currentBrandId],
      )
    ).rows[0];
    assert.equal(placeholderBrand.organizationId, 'upgrade-org-no-brand');
    assert.equal(placeholderBrand.isDeleted, false);
  }
  const readCredentials = async () =>
    (
      await db.query(
        `SELECT id, "organizationId", "accessToken", "refreshToken", "isDeleted"
         FROM credentials WHERE id LIKE 'upgrade-%' ORDER BY id`,
      )
    ).rows;
  const credentials = await readCredentials();
  assert.deepEqual(credentials, [
    {
      accessToken: 'synthetic-access',
      id: 'upgrade-credential',
      isDeleted: false,
      organizationId: 'upgrade-org',
      refreshToken: 'synthetic-refresh',
    },
    {
      accessToken: 'synthetic-deleted',
      id: 'upgrade-deleted',
      isDeleted: true,
      organizationId: null,
      refreshToken: null,
    },
  ]);
  migrate(join(root, 'packages/prisma/prisma.config.mjs'));
  assert.deepEqual(await readCredentials(), credentials);
  const evidence = {
    baselineRelease: release,
    baselineSha,
    candidateSha: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    }).trim(),
    passed: [
      'released-schema-upgrade',
      'ownership-preservation',
      'credential-preservation',
      'migration-rerun',
      'member-current-brand-backfill',
    ],
  };
  await writeFile(
    join(artifact, 'evidence.json'),
    JSON.stringify(evidence, null, 2),
  );
  console.log(
    `PASS: release upgrade verified. Evidence: ${join(artifact, 'evidence.json')}`,
  );
} finally {
  await db.end();
  if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
  await admin.end();
  // Config includes only local synthetic credentials; remove it regardless.
  await rm(join(artifact, 'prisma.config.mjs'), { force: true });
}
