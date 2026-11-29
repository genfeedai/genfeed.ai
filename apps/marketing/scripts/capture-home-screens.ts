/**
 * Homepage app captures: real screens of the running app, not drawn or mocked.
 *
 * The homepage shows the product in four places (Trends, the Ads wall, a post
 * in draft and the same kind of post scheduled). Each is a screenshot of
 * https://app.genfeed.ai on one of our own brands, taken by this operator
 * script and published to the CDN folder the other homepage assets use
 * (s3://cdn.genfeed.ai/assets/site/home/app/). Nothing here runs at request
 * time or at build time, and it writes nothing to the app: it only opens pages.
 *
 * Sign-in is the Better Auth session the Genfeed CLI already holds after
 * `genfeed admin login` (~/.gf/config.json). The cookie is read from that file,
 * given to the browser and never printed.
 *
 * Usage:
 *     bun run capture:home-screens -- --org <orgSlug> --brand <brandSlug> \
 *       --draft-post <postId> --scheduled-post <postId>
 *     ... --themes dark,light   # default: dark (the website is dark only)
 *     ... --upload              # publish to the CDN after capturing
 *
 * Output: .home-screens/<name>-<theme>.webp, 1440x900 viewport at 2x (2880x1800).
 * Requires `cwebp` on PATH for the WebP step and, for --upload, the `aws` CLI
 * with the project profile. The re-capture steps are in docs/home-app-captures.md.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const CDN_BUCKET = 'cdn.genfeed.ai';
const CDN_PREFIX = 'assets/site/home/app';
const CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';
const OUTPUT_DIR = path.resolve(import.meta.dirname, '../.home-screens');
const VIEWPORT = { height: 900, width: 1440 } as const;
const DEVICE_SCALE_FACTOR = 2;
const WEBP_QUALITY = '82';
const THEME_STORAGE_KEY = 'theme';
const APP_URL_DEFAULT = 'https://app.genfeed.ai';
const CONFIG_PATH = path.join(os.homedir(), '.gf', 'config.json');

const logger = {
  error: (message: string) => console.error(`[home-screens] ${message}`),
  log: (message: string) => console.log(`[home-screens] ${message}`),
};

type Theme = 'dark' | 'light';

interface CaptureTarget {
  /** File stem, which `_assets.ts` references. */
  name: string;
  /** Path under the app origin. */
  pathname: string;
  /** Text that must be on screen before the shot, so a loading state is never captured. */
  readyText: string;
}

interface SessionCookie {
  cookieName: string;
  cookieValue: string;
}

interface CliProfile {
  adminSession?: SessionCookie & { expiresAt: string };
}

interface CliConfig {
  activeProfile?: string;
  profiles?: Record<string, CliProfile>;
}

function readArgs(): Map<string, string> {
  const args = new Map<string, string>();
  const argv = process.argv.slice(2).filter((value) => value !== '--');

  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key?.startsWith('--')) continue;
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      args.set(key.slice(2), next);
      index += 1;
    } else {
      args.set(key.slice(2), 'true');
    }
  }

  return args;
}

function requireArg(args: Map<string, string>, name: string): string {
  const value = args.get(name);
  if (!value || value === 'true') {
    throw new Error(`Missing --${name}. See the header of this script.`);
  }
  return value;
}

function readSessionCookie(): SessionCookie {
  const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as CliConfig;
  const profile = config.profiles?.[config.activeProfile ?? 'default'];
  const session = profile?.adminSession;

  if (!session) {
    throw new Error('No CLI session found. Run `genfeed admin login` first.');
  }
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    throw new Error('The CLI session has expired. Run `genfeed admin login`.');
  }

  return { cookieName: session.cookieName, cookieValue: session.cookieValue };
}

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0] ?? ''} failed`);
  }
}

function buildTargets(args: Map<string, string>): CaptureTarget[] {
  const org = requireArg(args, 'org');
  const brand = requireArg(args, 'brand');
  const draft = requireArg(args, 'draft-post');
  const scheduled = requireArg(args, 'scheduled-post');
  const post = (id: string) => `/${org}/${brand}/publishing/posts/${id}`;

  return [
    {
      name: 'trends',
      pathname: `/${org}/~/discovery/trends`,
      readyText: 'Trends',
    },
    { name: 'ads', pathname: `/${org}/~/discovery/ads`, readyText: 'Ads' },
    { name: 'post-draft', pathname: post(draft), readyText: 'Draft' },
    {
      name: 'post-scheduled',
      pathname: post(scheduled),
      readyText: 'Scheduled',
    },
  ];
}

async function capture(
  targets: CaptureTarget[],
  themes: Theme[],
  appUrl: string,
): Promise<string[]> {
  const session = readSessionCookie();
  const host = new URL(appUrl).hostname;
  const files: string[] = [];
  const browser = await chromium.launch();

  try {
    for (const theme of themes) {
      const context = await browser.newContext({
        colorScheme: theme,
        deviceScaleFactor: DEVICE_SCALE_FACTOR,
        viewport: VIEWPORT,
      });
      await context.addCookies([
        {
          domain: host,
          httpOnly: true,
          name: session.cookieName,
          path: '/',
          secure: true,
          value: session.cookieValue,
        },
      ]);
      await context.addInitScript(
        ([key, value]) => window.localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );

      for (const target of targets) {
        const page = await context.newPage();
        await page.goto(new URL(target.pathname, appUrl).toString(), {
          waitUntil: 'networkidle',
        });
        await page.getByText(target.readyText).first().waitFor();

        const png = path.join(OUTPUT_DIR, `${target.name}-${theme}.png`);
        await page.screenshot({ path: png });
        await page.close();

        const webp = path.join(OUTPUT_DIR, `${target.name}-${theme}.webp`);
        run('cwebp', ['-q', WEBP_QUALITY, png, '-o', webp]);
        files.push(webp);
        logger.log(`captured ${path.basename(webp)}`);
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  return files;
}

function upload(files: string[]): void {
  for (const file of files) {
    const key = `${CDN_PREFIX}/${path.basename(file)}`;
    logger.log(`uploading ${key}`);
    run('aws', [
      's3',
      'cp',
      file,
      `s3://${CDN_BUCKET}/${key}`,
      '--content-type',
      'image/webp',
      '--cache-control',
      CACHE_CONTROL,
    ]);
  }
}

async function main(): Promise<void> {
  const args = readArgs();
  const themes = (args.get('themes') ?? 'dark')
    .split(',')
    .map((theme) => theme.trim())
    .filter((theme): theme is Theme => theme === 'dark' || theme === 'light');
  const appUrl = args.get('app-url') ?? APP_URL_DEFAULT;

  mkdirSync(OUTPUT_DIR, { recursive: true });
  const files = await capture(buildTargets(args), themes, appUrl);

  if (args.has('upload')) upload(files);
  else logger.log(`done, nothing uploaded (add --upload): ${OUTPUT_DIR}`);
}

main().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
