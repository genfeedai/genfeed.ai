import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const PACKAGE_TEST_TASK_PATTERN = /^@genfeedai\/[a-z0-9-]+#test$/u;
const WHITESPACE_PATTERN = /\s+/u;

// Scheduling estimates from run 37527722448 (2026-10-06), not coverage rules.
// Each pool runs one Turbo task at a time. Vitest can use the runner's CPUs
// without competing with nine other packages' worker pools.
// Weights only balance legs. They are about four times the seconds measured on
// 2026-11-08/09 (all package pools together: 730 s of tests in the median run).
const PACKAGE_SECONDS = {
  '@genfeedai/agent': 650,
  '@genfeedai/workflows': 530,
  '@genfeedai/hooks': 525,
  '@genfeedai/services': 280,
  '@genfeedai/contexts': 230,
  '@genfeedai/prisma': 220,
  '@genfeedai/serializers': 200,
  '@genfeedai/contracts': 185,
  '@genfeedai/cli': 160,
  '@genfeedai/libs': 140,
  '@genfeedai/models': 110,
  '@genfeedai/helpers': 110,
  '@genfeedai/actions': 90,
};

// The two light groups share legs with packages instead of paying their own
// ~90 s checkout and install: web measured 125 s of tests (500 in these units),
// the extension 50 s (200). On multi-pool plans, individual `--filter=` targets
// split out so heavy marketing tests (~270 files) balance independently of
// mobile and docs while preserving the 500 total weight (700 with extension,
// staying below POOL_TARGET_SECONDS = 1000; see test-plan-handoff.mjs).
const WEB_FILTER_SECONDS = {
  '--filter=@genfeedai/marketing': 420,
  '--filter=@genfeedai/mobile': 50,
  '--filter=@genfeedai/docs': 30,
};
const DEFAULT_WEB_FILTER_SECONDS = 30;
const WEB_SECONDS = 500;
const BROWSER_EXTENSION_SECONDS = 200;
// A leg is worth its setup once it carries about this much test work (about
// 250 s measured). Test Workspaces runs at most five legs at once (the
// `max-parallel` in _ci-validation.yml): the server leg plus three pools, or
// plus the four UI pools. Seven legs waited for a second wave (median span
// 797 s against a 397 s longest leg over 39 runs); a fifth leg held back by a
// limit of four started a median 242 s late.
const POOL_TARGET_SECONDS = 1000;
const MAX_POOLS = 3;
const UI_SHARD_POOLS = 4;

// Median seconds of the UI step in each slot across 17 four-pool plans.
// Reserve that time before assigning ordinary packages to the same runner.
const UI_SHARD_SECONDS = [75, 89, 91, 94];

// Pool count is part of the preflight contract. Once four UI legs have
// been selected, schedule the heaviest tasks by measured uncached seconds
// instead. The old estimates put marketing, extension and UI 4 together.
// Medians from PR logs, 2026-12-23 to 2026-12-25, rounded to whole seconds.
const UI_POOL_SECONDS = {
  'web:--filter=@genfeedai/marketing': 231,
  'web:--filter=@genfeedai/mobile': 17,
  'web:--filter=@genfeedai/docs': 2,
  '@genfeedai/agent': 193,
  '@genfeedai/workflows': 103,
  'browser-extension': 71,
  '@genfeedai/services': 39,
  '@genfeedai/serializers': 34,
  '@genfeedai/hooks': 25,
  '@genfeedai/contracts': 24,
  '@genfeedai/create': 21,
  '@genfeedai/libs': 20,
  '@genfeedai/contexts': 19,
  '@genfeedai/helpers': 16,
  '@genfeedai/actions': 13,
  '@genfeedai/cli': 11,
  '@genfeedai/models': 6,
};

export function allPackageTestTasks(root) {
  return readdirSync(path.join(root, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const manifest = JSON.parse(
        readFileSync(
          path.join(root, 'packages', entry.name, 'package.json'),
          'utf8',
        ),
      );
      return manifest.scripts?.test ? [`${manifest.name}#test`] : [];
    });
}

function balance(items, count, hasUi) {
  const weight = (item) =>
    hasUi ? (UI_POOL_SECONDS[item.key] ?? item.weight / 4) : item.weight;
  const pools = Array.from({ length: count }, (_, index) => ({
    items: [],
    weight: hasUi ? (UI_SHARD_SECONDS[index] ?? 0) : 0,
  }));
  const ordered = [...items].sort(
    (a, b) => weight(b) - weight(a) || a.key.localeCompare(b.key, 'en'),
  );
  for (const item of ordered) {
    const pool = pools.reduce((best, candidate) =>
      candidate.weight < best.weight ? candidate : best,
    );
    pool.items.push(item);
    pool.weight += weight(item);
  }
  return pools;
}

/**
 * Legs of the Test Workspaces job. Packages, the web group and the browser
 * extension share balanced `workspaces-i/N` legs; the server group keeps its
 * own leg because it owns the workers cron and MCP e2e steps. UI shards need
 * four distinct legs, so a selected UI package always yields four pools.
 *
 * `serverFilters` and `webFilters` are the Turbo filters of those groups, or an
 * empty string when the group does not apply. `browserExtension` is a boolean:
 * the extension always runs in full, never narrowed by --affected.
 */
export function buildWorkspaceTestMatrix({
  packageTasks,
  serverFilters = '',
  webFilters = '',
  browserExtension = false,
}) {
  const selected = [...new Set(packageTasks)];
  for (const task of selected) {
    if (!PACKAGE_TEST_TASK_PATTERN.test(task))
      throw new Error(`Invalid package test task: ${task}`);
  }
  const hasUi = selected.includes('@genfeedai/ui#test');
  const items = selected
    .filter((task) => task !== '@genfeedai/ui#test')
    .map((task) => task.slice(0, -'#test'.length))
    .map((name) => ({
      key: name,
      kind: 'filter',
      filters: `--filter=${name}`,
      weight: PACKAGE_SECONDS[name] ?? 30,
    }));
  const webItems = [];
  if (webFilters) {
    const webTokens = webFilters
      .trim()
      .split(WHITESPACE_PATTERN)
      .filter(Boolean);
    const canSplitWebFilters =
      webTokens.length > 0 &&
      webTokens.every(
        (token) =>
          token.startsWith('--filter=') && !token.startsWith('--filter=!'),
      );
    if (canSplitWebFilters) {
      for (const token of webTokens) {
        webItems.push({
          key: `web:${token}`,
          kind: 'filter',
          filters: token,
          weight: WEB_FILTER_SECONDS[token] ?? DEFAULT_WEB_FILTER_SECONDS,
        });
      }
    } else {
      webItems.push({
        key: 'web',
        kind: 'filter',
        filters: webFilters,
        weight: WEB_SECONDS,
      });
    }
  }
  const webTotal = webItems.reduce((sum, item) => sum + item.weight, 0);
  if (browserExtension)
    items.push({
      key: 'browser-extension',
      kind: 'extension',
      filters: '',
      weight: BROWSER_EXTENSION_SECONDS,
    });

  const total =
    items.reduce((sum, item) => sum + item.weight, 0) +
    (webFilters ? Math.max(webTotal, WEB_SECONDS) : 0);
  const count = hasUi
    ? UI_SHARD_POOLS
    : items.length + webItems.length === 0
      ? 0
      : Math.min(
          MAX_POOLS,
          Math.max(1, Math.ceil(total / POOL_TARGET_SECONDS)),
        );
  if (webFilters) {
    if (count > 1) {
      items.push(...webItems);
    } else {
      items.push({
        key: 'web',
        kind: 'filter',
        filters: webFilters,
        weight: WEB_SECONDS,
      });
    }
  }
  const legs = balance(items, count, hasUi).map((pool, index) => ({
    group: 'workspaces',
    name: `workspaces-${index + 1}/${count}`,
    filters: pool.items
      .map((item) => item.filters)
      .filter(Boolean)
      .join(' '),
    extension: pool.items.some((item) => item.kind === 'extension')
      ? 'true'
      : '',
    ui_shard: hasUi ? `${index + 1}/${UI_SHARD_POOLS}` : '',
  }));
  if (serverFilters)
    legs.push({
      group: 'server',
      name: 'server',
      filters: serverFilters,
      extension: '',
      ui_shard: '',
    });
  return legs;
}
