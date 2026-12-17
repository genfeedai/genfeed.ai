import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  DesktopEditingToolKey,
  IDesktopEditingTool,
  IDesktopEditingToolsReadiness,
} from '@genfeedai/contracts/desktop';
import { GENFEED_CLI_INSTALL_COMMAND } from './genfeed-cli-launch.util';
import { buildDesktopToolPath } from './local-tools.util';

const VERSION_TIMEOUT_MS = 5_000;
const VERSION_PATTERN = /\d+(?:\.\d+)+/;

interface EditingToolSpec {
  /** Executable names looked up on PATH, then absolute paths, first match wins. */
  candidates: string[];
  installCommand: string;
  key: DesktopEditingToolKey;
  label: string;
  /** Oldest version the Genfeed skills need. Null: any version, or none is read. */
  minimumVersion: string | null;
  /** Arguments that print the version; null for a tool whose version is not read. */
  versionArguments: string[] | null;
}

const MAC_BROWSER_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

/**
 * Minimums come from the skills that ship in `genfeedai/skills`: Bun 1.1+ in
 * clip-cutter, motion-video, reverse-video, threejs-previs and ad-pack-assembly,
 * and ffmpeg 5.0+ in ad-pack-assembly. A skill that names no version sets none.
 * The speech-to-text, Python and yt-dlp entries come from the edit reviewed in
 * #11250; no skill in that repository requires them yet.
 */
const EDITING_TOOLS: readonly EditingToolSpec[] = [
  {
    candidates: ['ffmpeg'],
    installCommand: 'brew install ffmpeg',
    key: 'ffmpeg',
    label: 'ffmpeg',
    minimumVersion: '5.0',
    versionArguments: ['-version'],
  },
  {
    candidates: ['ffprobe'],
    installCommand: 'brew install ffmpeg',
    key: 'ffprobe',
    label: 'ffprobe',
    minimumVersion: '5.0',
    versionArguments: ['-version'],
  },
  {
    candidates: [
      'google-chrome',
      'chromium',
      'chrome-headless-shell',
      ...MAC_BROWSER_PATHS,
    ],
    installCommand: 'brew install --cask google-chrome',
    key: 'browser',
    label: 'Chrome or Chromium',
    minimumVersion: null,
    versionArguments: ['--version'],
  },
  {
    candidates: ['bun'],
    installCommand: 'brew install bun',
    key: 'bun',
    label: 'Bun',
    minimumVersion: '1.1',
    versionArguments: ['--version'],
  },
  {
    candidates: ['python3'],
    installCommand: 'brew install python',
    key: 'python',
    label: 'Python 3',
    minimumVersion: null,
    versionArguments: ['--version'],
  },
  {
    candidates: ['whisper-cli', 'whisper'],
    installCommand: 'brew install whisper.cpp',
    key: 'speech-to-text',
    label: 'Speech to text (whisper.cpp or Whisper)',
    minimumVersion: null,
    versionArguments: null,
  },
  {
    candidates: ['yt-dlp'],
    installCommand: 'brew install yt-dlp',
    key: 'yt-dlp',
    label: 'yt-dlp',
    minimumVersion: null,
    versionArguments: ['--version'],
  },
  {
    // Also the folder the Genfeed CLI session installs it into when the member says yes.
    candidates: [
      'gf',
      'genfeed',
      path.join(os.homedir(), '.genfeedai', 'cli', 'bin', 'gf'),
      path.join(os.homedir(), '.genfeedai', 'cli', 'bin', 'genfeed'),
    ],
    installCommand: GENFEED_CLI_INSTALL_COMMAND,
    key: 'genfeed-cli',
    label: 'Genfeed CLI',
    minimumVersion: null,
    versionArguments: ['--version'],
  },
];

const REQUIRED_FFMPEG_FILTERS = ['loudnorm', 'drawtext', 'ass'] as const;

export interface EditingToolProbe {
  /** Absolute path of the executable, or null when it is not installed. */
  findExecutable(candidate: string): Promise<string | null>;
  /** Optional probe for verified ffmpeg filter capabilities. */
  probeFfmpegFilters?(executable: string): Promise<string[]>;
  /** The version number the executable prints, or null when it prints none. */
  readVersion(
    executable: string,
    versionArguments: string[],
  ): Promise<string | null>;
}

export interface DetectDesktopEditingToolsOptions {
  forceRefresh?: boolean;
  probe?: EditingToolProbe;
}

const executablePathCache = new Map<string, string | null>();
let cachedEditingToolsReadiness: IDesktopEditingToolsReadiness | null = null;
let inFlightEditingToolsReadiness: Promise<IDesktopEditingToolsReadiness> | null =
  null;

export function clearDesktopEditingToolsCache(): void {
  executablePathCache.clear();
  cachedEditingToolsReadiness = null;
  inFlightEditingToolsReadiness = null;
}

async function isExecutableFile(filePath: string): Promise<boolean> {
  try {
    await fs.promises.access(filePath, fs.constants.X_OK);
    const stat = await fs.promises.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

export async function findExecutableOnPath(
  candidate: string,
  pathEnv: string = buildDesktopToolPath(),
): Promise<string | null> {
  const cacheKey = path.isAbsolute(candidate)
    ? candidate
    : `${pathEnv}\0${candidate}`;

  if (executablePathCache.has(cacheKey)) {
    return executablePathCache.get(cacheKey) ?? null;
  }

  let resolved: string | null = null;
  if (path.isAbsolute(candidate)) {
    resolved = (await isExecutableFile(candidate)) ? candidate : null;
  } else {
    const directories = pathEnv.split(':').filter(Boolean);
    const checks = await Promise.all(
      directories.map(async (directory) => {
        const filePath = path.join(directory, candidate);
        return (await isExecutableFile(filePath)) ? filePath : null;
      }),
    );
    resolved = checks.find((match): match is string => match !== null) ?? null;
  }

  executablePathCache.set(cacheKey, resolved);
  return resolved;
}

function readVersionFromExecutable(
  executable: string,
  versionArguments: string[],
): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      executable,
      versionArguments,
      {
        env: { ...process.env, PATH: buildDesktopToolPath() },
        timeout: VERSION_TIMEOUT_MS,
      },
      (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        resolve(VERSION_PATTERN.exec(stdout.split('\n')[0] ?? '')?.[0] ?? null);
      },
    );
  });
}

function probeFfmpegFiltersFromExecutable(
  executable: string,
): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      executable,
      ['-hide_banner', '-filters'],
      {
        env: { ...process.env, PATH: buildDesktopToolPath() },
        maxBuffer: 2 * 1024 * 1024,
        timeout: VERSION_TIMEOUT_MS,
      },
      (error, stdout) => {
        if (error) {
          resolve([]);
          return;
        }
        const found = REQUIRED_FFMPEG_FILTERS.filter((filterName) =>
          new RegExp(`\\b${filterName}\\b`).test(stdout),
        );
        resolve([...found]);
      },
    );
  });
}

const defaultProbe: EditingToolProbe = {
  findExecutable: (candidate) => findExecutableOnPath(candidate),
  probeFfmpegFilters: probeFfmpegFiltersFromExecutable,
  readVersion: readVersionFromExecutable,
};

/** True when `version` is older than `minimum`, comparing numeric parts left to right. */
export function isVersionOlderThan(version: string, minimum: string): boolean {
  const found = version.split('.').map(Number);
  const needed = minimum.split('.').map(Number);

  for (
    let index = 0;
    index < Math.max(found.length, needed.length);
    index += 1
  ) {
    const difference = (found[index] ?? 0) - (needed[index] ?? 0);
    if (difference !== 0) {
      return difference < 0;
    }
  }

  return false;
}

async function detectEditingTool(
  spec: EditingToolSpec,
  probe: EditingToolProbe,
): Promise<IDesktopEditingTool> {
  const base = {
    installCommand: spec.installCommand,
    key: spec.key,
    label: spec.label,
    minimumVersion: spec.minimumVersion,
  };

  for (const candidate of spec.candidates) {
    const executable = await probe.findExecutable(candidate);
    if (!executable) {
      continue;
    }

    const version = spec.versionArguments
      ? await probe.readVersion(executable, spec.versionArguments)
      : null;
    // A build that prints no number (a git build of ffmpeg) cannot be called
    // too old, so it counts as found.
    const isTooOld =
      version !== null &&
      spec.minimumVersion !== null &&
      isVersionOlderThan(version, spec.minimumVersion);

    const capabilities =
      spec.key === 'ffmpeg' && probe.probeFfmpegFilters
        ? await probe.probeFfmpegFilters(executable)
        : undefined;
    const missingCapabilities =
      spec.key === 'ffmpeg' && capabilities
        ? REQUIRED_FFMPEG_FILTERS.filter((name) => !capabilities.includes(name))
        : undefined;

    return {
      ...base,
      ...(capabilities ? { capabilities } : {}),
      ...(missingCapabilities && missingCapabilities.length > 0
        ? { missingCapabilities }
        : {}),
      path: executable,
      status: isTooOld ? 'too-old' : 'found',
      version,
    };
  }

  return { ...base, path: null, status: 'missing', version: null };
}

/** Looks for each tool a local edit calls. Nothing is installed or changed. */
export async function detectDesktopEditingTools(
  options: DetectDesktopEditingToolsOptions = {},
): Promise<IDesktopEditingToolsReadiness> {
  const probe = options.probe ?? defaultProbe;

  if (options.forceRefresh) {
    executablePathCache.clear();
    cachedEditingToolsReadiness = null;
  } else {
    if (cachedEditingToolsReadiness) {
      return cachedEditingToolsReadiness;
    }

    if (inFlightEditingToolsReadiness) {
      return inFlightEditingToolsReadiness;
    }
  }

  const probePromise = Promise.all(
    EDITING_TOOLS.map((spec) => detectEditingTool(spec, probe)),
  ).then((tools) => {
    const readiness: IDesktopEditingToolsReadiness = { tools };
    cachedEditingToolsReadiness = readiness;
    return readiness;
  });

  inFlightEditingToolsReadiness = probePromise;

  try {
    return await probePromise;
  } finally {
    if (inFlightEditingToolsReadiness === probePromise) {
      inFlightEditingToolsReadiness = null;
    }
  }
}
