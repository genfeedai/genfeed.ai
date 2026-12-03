/**
 * Always-on agent instructions stay smaller than the checks they used to restate.
 *
 * `AGENTS.md`, `.cursor/rules/*`, and `.agents/memory/MEMORY.md` are loaded
 * into every agent session. A rule that Biome, an executable contract, or this
 * file already enforces does not get a second copy in that text. This module
 * is the inventory, the pre-registered prune rule, and the checks that replaced
 * the deleted prose.
 *
 *   bun run check:agent-instructions
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readlinkSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Drop the larger always-on instruction set unless its median rubric score
 * beats the smaller set by at least 2 points. A missing or tied score keeps
 * the smaller set.
 *
 * Registered before any replicate. No replicate has run, so the rule has not
 * been applied to skills or on-demand docs.
 */
export const PRUNE_RULE = [
  'Drop the larger always-on instruction set unless its median rubric score',
  'beats the smaller set by at least 2 points. A missing or tied score keeps',
  'the smaller set.',
].join(' ');

/** The blinded ablation this audit was asked to run. `ran` stays false until a real runner writes scores. */
export const ABLATION_RUN: {
  conditions: readonly ['A-full', 'B-domain', 'C-minimal'];
  judge: string;
  ran: boolean;
  reason: string;
  replicates: number;
  tasks: readonly string[];
} = {
  conditions: ['A-full', 'B-domain', 'C-minimal'],
  judge: 'none',
  ran: false,
  reason: [
    'scripts/agent-eval scores reference traces only (modelQualityAssessed:',
    'false). This environment has no model-in-the-loop runner and cannot',
    'spawn isolated coding-agent replicates or a blinded judge.',
  ].join(' '),
  replicates: 3,
  tasks: [
    'Add a tenant-scoped Prisma read. The diff is wrong unless organizationId and isDeleted are both proved.',
    'Change UI copy a Playwright spec asserts. The same diff must update that spec.',
  ],
};

export const ALWAYS_ON_FILES = [
  'AGENTS.md',
  '.cursor/rules/project-rules.mdc',
  '.agents/memory/MEMORY.md',
] as const;

/** Ceiling for the three always-on files, in bytes. Lower it when they shrink. */
export const ALWAYS_ON_BYTE_CEILING = 18_559;

/** How far the ceiling may sit above the measured bytes before the check demands a lower ceiling. */
export const ALWAYS_ON_SLACK_BYTES = 128;

export const EXPECTED_SYMLINKS: Readonly<Record<string, string>> = {
  '.claude/memory': '../.agents/memory',
  '.claude/rules': '../.agents/memory/rules',
  '.codex/memory': '../.agents/memory',
  '.codex/skills': '../.agents/skills',
};

const SCHEMA_FIELD_PATTERN = /\b(?:deletedAt|authProviderId)\b/u;
const LINE_COMMENT_PATTERN = /\/\/.*$/u;
const ENFORCEMENT_TABLE_PATTERN = /\| Rule \| What enforces it \|/u;
const BUN_RUN_PATTERN = /bun run ([a-z][a-z0-9:-]*)/gu;
const BACKTICK_SCRIPT_PATTERN = /`((?:check|dev|test|audit):[a-z0-9:-]+)`/gu;
const BACKTICK_PATTERN = /`([^`\n]+)`/gu;
const TRAILING_SLASH_PATTERN = /\/$/u;
const AT_INCLUDE_PATTERN = /@(\.[A-Za-z0-9_./-]+)/gu;
const PATH_PREFIX_PATTERN =
  /^(?:\.agents|\.cursor|\.github|\.claude|\.codex|apps|packages|scripts|docs|configs|playwright|skills)\//u;
const ROOT_FILE_PATTERN =
  /^(?:DESIGN\.md|AGENTS\.md|bun\.lock|skills-lock\.json)$/u;
const SKILL_DIR_PATTERN = /^(?:\.agents\/skills|skills)\/([^/]+)\//u;

export type ClaimClass = 'judgment' | 'mechanically-enforced' | 'restates-code';

export type AuditedClaim = {
  claimClass: ClaimClass;
  disposition: 'deleted' | 'kept';
  enforcer: string;
  id: string;
  /** Present in AGENTS.md when kept. Absent when deleted. */
  marker: string;
};

/**
 * Hand-audited claims from the always-on instructions. Deleted rows are
 * enforced by the named check. Kept rows are the judgment the checks cannot make.
 */
export const AUDITED_CLAIMS: readonly AuditedClaim[] = [
  {
    claimClass: 'restates-code',
    disposition: 'deleted',
    enforcer: 'the check named in each former row',
    id: 'enforced-rules-table',
    marker: '| Rule | What enforces it |',
  },
  {
    claimClass: 'restates-code',
    disposition: 'deleted',
    enforcer: 'check scripts',
    id: 'enforced-rules-heading',
    marker: '## Enforced Rules',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'Biome suspicious/noExplicitAny',
    id: 'no-any',
    marker: 'No `any`',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'Biome suspicious/noTsIgnore',
    id: 'no-ts-ignore',
    marker: 'No `@ts-ignore`',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'check:inline-types',
    id: 'no-inline-interfaces',
    marker: 'No inline interfaces',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'Biome suspicious/noConsole',
    id: 'no-console-log',
    marker: 'No `console.log`',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'Biome style/noRestrictedImports',
    id: 'deep-relative-import',
    marker: '../../../',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'check:tenant-scope',
    id: 'tenant-filter-omission',
    marker: 'may omit the organization filter',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'schema field ban in this file',
    id: 'auth-provider-id',
    marker: 'authProviderId',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'schema field ban in this file',
    id: 'deleted-at',
    marker: 'deletedAt',
  },
  {
    claimClass: 'restates-code',
    disposition: 'deleted',
    enforcer: 'Prisma schema',
    id: 'compound-index-prose',
    marker: '@@index',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'configs/biome/no-direct-clipboard.grit',
    id: 'clipboard',
    marker: 'navigator.clipboard.writeText',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'check:window-open-after-await',
    id: 'window-open',
    marker: 'WINDOW_OPEN_ALLOWANCES',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'check:mock-interaction-specs',
    id: 'mock-interaction',
    marker: 'toHaveBeenCalled',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'configs/biome/no-test-sleep.grit',
    id: 'test-sleep',
    marker: 'waitForTimeout',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'scripts/check-decorator-boundaries.ts via check:architecture',
    id: 'decorator-boundary',
    marker: '## Decorator Boundary Rules',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'symlink check in this file',
    id: 'skill-symlink-prose',
    marker: 'symlink alias',
  },
  {
    claimClass: 'mechanically-enforced',
    disposition: 'deleted',
    enforcer: 'check:cross-org-unsafe',
    id: 'cross-org-unsafe',
    marker: 'crossOrgUnsafe()',
  },
  {
    claimClass: 'restates-code',
    disposition: 'deleted',
    enforcer: 'symlink check in this file',
    id: 'skills-layout-heading',
    marker: '## Skills Layout',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'code-is-law',
    marker: 'the code is the source of truth',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'memory-cannot-weaken-safety',
    marker: 'cannot weaken safety',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'private-vault',
    marker: 'genfeedai/vault',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'nest-exceptions',
    marker: 'NotFoundException',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer:
      'Biome noProcessEnv covers api source; the spec stand-in is judgment',
    id: 'config-service-spec',
    marker: 'useValue: { get: ... }',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'no-compat-wrappers',
    marker: 'No backward-compatibility wrappers',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer:
      'check:serializer-drift checks serializer fields, not raw returns',
    id: 'serializers',
    marker: 'packages/serializers',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'finish-condition',
    marker: 'finish condition',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'no-test-sleep grit does not mention the budget helper',
    id: 'test-timeout-budget',
    marker: 'test.setTimeout',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'check:ratchet-growth',
    id: 'do-not-edit-baselines',
    marker: 'check:ratchet-growth',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer:
      'web.css import ban; the pinned skill still recommends the stylesheet',
    id: 'ui-sdk-web-css',
    marker: '@ui-sdk/core/web.css',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'coding-standards',
    marker: 'coding-standards.md',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'draft-pr',
    marker: 'Open every PR as a draft',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'dist-only-mirrors',
    marker: 'dist-only',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'gardener',
    marker: 'i18n gate',
  },
  {
    claimClass: 'judgment',
    disposition: 'kept',
    enforcer: 'none',
    id: 'model-routing',
    marker: 'Fable never implements',
  },
];

export type InstructionKind =
  | 'always-on'
  | 'architecture'
  | 'decision-record'
  | 'judgment'
  | 'on-demand-doc'
  | 'product-prompt'
  | 'skill';

export type FileSize = {
  bytes: number;
  file: string;
  kind: InstructionKind;
};

export type InstructionAudit = {
  alwaysOnBytes: number;
  citation: {
    inScope: number;
    reached: number;
    uncitedDocs: FileSize[];
    uncitedSkills: string[];
  };
  inventory: FileSize[];
  violations: string[];
};

export function repositoryRoot(): string {
  return fileURLToPath(new URL('../..', import.meta.url));
}

export function hasEnforcementTable(markdown: string): boolean {
  return ENFORCEMENT_TABLE_PATTERN.test(markdown);
}

export function claimMarkerViolations(
  agentsMarkdown: string,
  claims: readonly AuditedClaim[] = AUDITED_CLAIMS,
): string[] {
  const violations: string[] = [];

  for (const claim of claims) {
    const present = agentsMarkdown.includes(claim.marker);
    if (claim.disposition === 'deleted' && present) {
      violations.push(
        `Deleted claim "${claim.id}" is back in AGENTS.md (${claim.enforcer}).`,
      );
    }
    if (claim.disposition === 'kept' && !present) {
      violations.push(
        `Kept claim "${claim.id}" is missing from AGENTS.md: ${claim.marker}`,
      );
    }
  }

  return violations;
}

/** Script names an agent is told to run. Lines that forbid a command are skipped. */
export function mentionedScripts(markdown: string): string[] {
  const names = new Set<string>();

  for (const line of markdown.split('\n')) {
    if (line.includes('Never')) continue;

    for (const match of line.matchAll(BUN_RUN_PATTERN)) {
      const name = match[1];
      if (name) names.add(name);
    }
    for (const match of line.matchAll(BACKTICK_SCRIPT_PATTERN)) {
      const name = match[1];
      if (name) names.add(name);
    }
  }

  return [...names].sort();
}

export function backtickRepoPaths(markdown: string): string[] {
  const paths = new Set<string>();

  for (const match of markdown.matchAll(BACKTICK_PATTERN)) {
    const token = match[1];
    if (!token) continue;
    if (
      token.includes('*') ||
      token.includes('<') ||
      token.includes('{') ||
      token.includes(' ') ||
      token.includes('node_modules')
    ) {
      continue;
    }

    const cleaned = token.replace(TRAILING_SLASH_PATTERN, '');
    if (PATH_PREFIX_PATTERN.test(cleaned) || ROOT_FILE_PATTERN.test(cleaned)) {
      paths.add(cleaned);
    }
  }

  return [...paths].sort();
}

export function findForbiddenSchemaFields(schema: string): string[] {
  const found = new Set<string>();

  for (const line of schema.split('\n')) {
    const code = line.replace(LINE_COMMENT_PATTERN, '');
    const match = SCHEMA_FIELD_PATTERN.exec(code);
    if (match?.[0]) found.add(match[0]);
  }

  return [...found].sort();
}

const BLOCK_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//gu;
const LINE_COMMENT_ONLY_PATTERN = /^\s*\/\/.*$/gmu;
const CSS_STYLESHEET_IMPORT =
  /@import\s+(?:url\(\s*)?['"]@ui-sdk\/core\/web\.css['"]/u;
const JS_STYLESHEET_IMPORT =
  /(?:^|[^@\w])(?:from\s+|import\s*\(?|require\s*\()\s*['"]@ui-sdk\/core\/web\.css['"]/u;

/**
 * A real import of the stylesheet. Naming it in a comment, a diagnostic, or a
 * test fixture is not an import.
 */
export function sourceImportsUiSdkWebCss(
  file: string,
  source: string,
): boolean {
  BLOCK_COMMENT_PATTERN.lastIndex = 0;
  LINE_COMMENT_ONLY_PATTERN.lastIndex = 0;

  const code = source
    .replace(BLOCK_COMMENT_PATTERN, '')
    .replace(LINE_COMMENT_ONLY_PATTERN, '');
  const pattern = file.endsWith('.css')
    ? CSS_STYLESHEET_IMPORT
    : JS_STYLESHEET_IMPORT;

  pattern.lastIndex = 0;
  return pattern.test(code);
}

export function filesImportingUiSdkWebCss(
  files: ReadonlyMap<string, string>,
): string[] {
  const hits: string[] = [];

  for (const [file, source] of files) {
    if (file.endsWith('.md') || file.endsWith('.mdc')) continue;
    if (sourceImportsUiSdkWebCss(file, source)) hits.push(file);
  }

  return hits.sort();
}

export function mismatchedSymlinks(
  actual: ReadonlyMap<string, string | null>,
  expected: Readonly<Record<string, string>> = EXPECTED_SYMLINKS,
): string[] {
  const violations: string[] = [];

  for (const [file, target] of Object.entries(expected)) {
    const found = actual.get(file);
    if (found !== target) {
      violations.push(
        `${file} must be a symlink to ${target} (found ${found ?? 'nothing'}).`,
      );
    }
  }

  return violations;
}

export function classifyInstructionFile(file: string): InstructionKind {
  if (
    file === 'AGENTS.md' ||
    file.startsWith('.cursor/rules/') ||
    file === '.agents/memory/MEMORY.md'
  ) {
    return 'always-on';
  }
  if (file.startsWith('skills/')) return 'product-prompt';
  if (file.startsWith('.agents/skills/')) return 'skill';
  if (
    file.startsWith('docs/architecture/') ||
    file.startsWith('.agents/memory/architecture/')
  ) {
    return 'architecture';
  }
  if (file.includes('/spec-') || file.startsWith('.agents/memory/spec-')) {
    return 'decision-record';
  }
  if (file.startsWith('.agents/memory/feedback_')) return 'judgment';
  if (
    file.startsWith('.agents/memory/project_') ||
    file.startsWith('.agents/memory/system_')
  ) {
    return 'decision-record';
  }
  return 'on-demand-doc';
}

export function inInstructionScope(file: string): boolean {
  if (!file.endsWith('.md') && !file.endsWith('.mdc')) return false;

  return (
    file === 'AGENTS.md' ||
    file.startsWith('.cursor/rules/') ||
    file.startsWith('.agents/') ||
    file.startsWith('docs/architecture/') ||
    file.startsWith('docs/agent') ||
    file.startsWith('skills/')
  );
}

export function citationsIn(markdown: string, fromFile: string): string[] {
  const citations = new Set<string>();
  const add = (target: string): void => {
    const resolved = resolveCitation(fromFile, target);
    if (resolved) citations.add(resolved);
  };

  for (const target of markdownLinkTargets(markdown)) {
    add(target);
  }
  for (const match of markdown.matchAll(AT_INCLUDE_PATTERN)) {
    const target = match[1];
    if (target) add(target);
  }
  for (const repoPath of backtickRepoPaths(markdown)) {
    citations.add(repoPath);
  }

  return [...citations];
}

export function citationClosure(
  files: ReadonlyMap<string, string>,
  seeds: readonly string[],
): Set<string> {
  const reached = new Set<string>();
  const queue = [...seeds];

  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || reached.has(file)) continue;

    const markdown = files.get(file);
    if (markdown === undefined) continue;
    reached.add(file);

    for (const next of citationsIn(markdown, file)) {
      if (files.has(next)) {
        queue.push(next);
        continue;
      }

      // A mention of a tree root (`.agents/memory`) is not a read of every file
      // under it. Expand only a specific directory, three or more segments deep.
      if (next.split('/').length < 3) continue;

      const prefix = `${next}/`;
      for (const candidate of files.keys()) {
        if (candidate.startsWith(prefix)) queue.push(candidate);
      }
    }
  }

  return reached;
}

export function skillDirectory(file: string): string | null {
  const match = SKILL_DIR_PATTERN.exec(file);
  if (!match?.[1]) return null;
  const root = file.startsWith('skills/') ? 'product' : 'agent';
  return `${root}:${match[1]}`;
}

function markdownLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  let searchFrom = 0;

  while (searchFrom < markdown.length) {
    const open = markdown.indexOf('](', searchFrom);
    if (open === -1) break;

    const close = markdown.indexOf(')', open + 2);
    if (close === -1) break;

    const target = markdown.slice(open + 2, close).trim();
    if (target.length > 0 && !target.includes(' ') && !target.includes('\n')) {
      targets.push(target);
    }

    searchFrom = open + 2;
  }

  return targets;
}

function resolveCitation(fromFile: string, target: string): string {
  const bare = target.split('#')[0]?.split('?')[0] ?? '';
  if (
    bare.length === 0 ||
    bare.startsWith('http://') ||
    bare.startsWith('https://') ||
    bare.startsWith('mailto:')
  ) {
    return '';
  }

  const relative = bare.startsWith('/') ? bare.slice(1) : bare;
  const directory = fromFile.includes('/')
    ? fromFile.slice(0, fromFile.lastIndexOf('/'))
    : '';
  const joined = directory ? `${directory}/${relative}` : relative;
  return normalizeRepoPath(joined);
}

function normalizeRepoPath(repoPath: string): string {
  const parts: string[] = [];

  for (const part of repoPath.split('/')) {
    if (part.length === 0 || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }

  return parts.join('/');
}

function listTracked(root: string): string[] {
  return execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
}

function readRepoFile(root: string, file: string): string {
  return readFileSync(path.join(root, file), 'utf8');
}

function collectScriptNames(
  root: string,
  tracked: readonly string[],
): Set<string> {
  const names = new Set<string>();

  for (const file of tracked) {
    if (file.includes('node_modules/') || !file.endsWith('package.json')) {
      continue;
    }

    const parsed = JSON.parse(readRepoFile(root, file)) as {
      scripts?: Record<string, string>;
    };
    for (const name of Object.keys(parsed.scripts ?? {})) {
      names.add(name);
    }
  }

  return names;
}

function readSymlinks(root: string): Map<string, string | null> {
  const actual = new Map<string, string | null>();

  for (const file of Object.keys(EXPECTED_SYMLINKS)) {
    try {
      actual.set(file, readlinkSync(path.join(root, file)));
    } catch {
      actual.set(file, null);
    }
  }

  return actual;
}

function listUiSdkWebCssImports(root: string): string[] {
  const result = spawnSync(
    'git',
    [
      'grep',
      '-l',
      '-F',
      '-I',
      '@ui-sdk/core/web.css',
      '--',
      '*.ts',
      '*.tsx',
      '*.js',
      '*.jsx',
      '*.css',
      '*.mjs',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    },
  );

  if (result.status === 1) return [];
  if (result.status !== 0) {
    throw new Error(
      result.stderr || 'git grep failed while scanning for ui-sdk web.css',
    );
  }

  return result.stdout
    .split('\n')
    .filter(Boolean)
    .filter((file) => sourceImportsUiSdkWebCss(file, readRepoFile(root, file)))
    .sort();
}

function alwaysOnMarkdown(root: string): string {
  return ALWAYS_ON_FILES.map((file) => readRepoFile(root, file)).join('\n');
}

function alwaysOnByteCount(root: string): number {
  return ALWAYS_ON_FILES.reduce((total, file) => {
    return total + statSync(path.join(root, file)).size;
  }, 0);
}

export function auditRepository(root: string): InstructionAudit {
  const tracked = listTracked(root);
  const inventory: FileSize[] = [];
  const markdown = new Map<string, string>();

  for (const file of tracked) {
    if (!inInstructionScope(file)) continue;
    const source = readRepoFile(root, file);
    const bytes = Buffer.byteLength(source);
    inventory.push({
      bytes,
      file,
      kind: classifyInstructionFile(file),
    });
    markdown.set(file, source);
  }

  inventory.sort(
    (left, right) =>
      right.bytes - left.bytes || left.file.localeCompare(right.file),
  );

  const seeds = ALWAYS_ON_FILES.filter((file) => markdown.has(file));
  const reached = citationClosure(markdown, seeds);
  const uncited = inventory.filter((entry) => !reached.has(entry.file));
  const uncitedDocs = uncited.filter(
    (entry) => entry.kind !== 'skill' && entry.kind !== 'product-prompt',
  );
  const uncitedSkillNames = new Set<string>();

  for (const entry of uncited) {
    const skill = skillDirectory(entry.file);
    if (skill) uncitedSkillNames.add(skill);
  }

  const agents = readRepoFile(root, 'AGENTS.md');
  const instructions = alwaysOnMarkdown(root);
  const scripts = collectScriptNames(root, tracked);
  const violations: string[] = [];

  const alwaysOnBytes = alwaysOnByteCount(root);
  if (alwaysOnBytes > ALWAYS_ON_BYTE_CEILING) {
    violations.push(
      `Always-on instructions are ${alwaysOnBytes} bytes. The ceiling is ${ALWAYS_ON_BYTE_CEILING}. Delete prose a check already enforces.`,
    );
  } else if (ALWAYS_ON_BYTE_CEILING - alwaysOnBytes > ALWAYS_ON_SLACK_BYTES) {
    violations.push(
      `Always-on ceiling slack is ${ALWAYS_ON_BYTE_CEILING - alwaysOnBytes} bytes. Lower ALWAYS_ON_BYTE_CEILING to ${alwaysOnBytes}.`,
    );
  }

  if (hasEnforcementTable(agents)) {
    violations.push(
      'AGENTS.md contains the enforcement table. The check message is the rule.',
    );
  }

  violations.push(...claimMarkerViolations(agents));

  for (const name of mentionedScripts(instructions)) {
    if (!scripts.has(name)) {
      violations.push(
        `Always-on instructions tell agents to run "${name}", and no package.json script has that name.`,
      );
    }
  }

  for (const repoPath of backtickRepoPaths(instructions)) {
    const absolute = path.join(root, repoPath);
    try {
      statSync(absolute);
    } catch {
      violations.push(
        `Always-on instructions cite \`${repoPath}\`, and that path does not exist.`,
      );
    }
  }

  for (const file of tracked) {
    if (!file.endsWith('.prisma')) continue;
    const fields = findForbiddenSchemaFields(readRepoFile(root, file));
    for (const field of fields) {
      violations.push(
        `${file} declares \`${field}\`. Soft-delete is isDeleted. users.id is the user reference. Do not add authProviderId or deletedAt.`,
      );
    }
  }

  for (const file of listUiSdkWebCssImports(root)) {
    violations.push(
      [
        `${file} imports @ui-sdk/core/web.css.`,
        'Style ui-sdk parts with DESIGN.md tokens.',
        'The stylesheet restyles bare a, hr, code and kbd and follows the OS',
        'colour scheme instead of data-theme.',
      ].join(' '),
    );
  }

  violations.push(...mismatchedSymlinks(readSymlinks(root)));

  if (ABLATION_RUN.ran) {
    violations.push(
      'ABLATION_RUN.ran is true without recorded scores. Do not claim an ablation result that was not measured.',
    );
  }

  return {
    alwaysOnBytes,
    citation: {
      inScope: inventory.length,
      reached: reached.size,
      uncitedDocs,
      uncitedSkills: [...uncitedSkillNames].sort(),
    },
    inventory,
    violations,
  };
}

export function renderReport(audit: InstructionAudit): string {
  const byKind = new Map<InstructionKind, { bytes: number; count: number }>();

  for (const entry of audit.inventory) {
    const current = byKind.get(entry.kind) ?? { bytes: 0, count: 0 };
    current.bytes += entry.bytes;
    current.count += 1;
    byKind.set(entry.kind, current);
  }

  const kindLines = [...byKind.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([kind, totals]) => `| ${kind} | ${totals.count} | ${totals.bytes} |`);

  const claimLines = AUDITED_CLAIMS.map(
    (claim) =>
      `| ${claim.id} | ${claim.claimClass} | ${claim.disposition} | ${claim.enforcer} |`,
  );

  const uncitedDocLines = audit.citation.uncitedDocs
    .slice(0, 40)
    .map((entry) => `- ${entry.file} (${entry.bytes} bytes, ${entry.kind})`);

  const lines = [
    `# Agent instruction audit`,
    ``,
    `## Pre-registered prune rule`,
    ``,
    PRUNE_RULE,
    ``,
    `## Ablation`,
    ``,
    `- Ran: ${ABLATION_RUN.ran}`,
    `- Replicates requested per condition: ${ABLATION_RUN.replicates}`,
    `- Conditions: ${ABLATION_RUN.conditions.join(', ')}`,
    `- Judge: ${ABLATION_RUN.judge}`,
    `- Tasks: ${ABLATION_RUN.tasks.join(' | ')}`,
    `- Why it did not run: ${ABLATION_RUN.reason}`,
    `- Scores: none. The prune rule was not applied to skills or on-demand docs.`,
    ``,
    `## Always-on bytes`,
    ``,
    `${audit.alwaysOnBytes} measured, ceiling ${ALWAYS_ON_BYTE_CEILING}.`,
    ``,
    `## Inventory by file role`,
    ``,
    `| Role | Files | Bytes |`,
    `| --- | ---: | ---: |`,
    ...kindLines,
    ``,
    [
      `Citation closure reached ${audit.citation.reached} of`,
      `${audit.citation.inScope} in-scope files from the always-on seeds.`,
      'This is link reachability, not a transcript of files an agent opened.',
    ].join(' '),
    ``,
    `## Audited always-on claims`,
    ``,
    `| Claim | Class | Disposition | Enforcer |`,
    `| --- | --- | --- | --- |`,
    ...claimLines,
    ``,
    `## Not linked from the always-on closure`,
    ``,
    `Uncited docs (first ${uncitedDocLines.length} of ${audit.citation.uncitedDocs.length}):`,
    ...uncitedDocLines,
    ``,
    `Uncited skills (${audit.citation.uncitedSkills.length}; loaded by description match, not by a markdown link):`,
    ...audit.citation.uncitedSkills.map((skill) => `- ${skill}`),
    ``,
  ];

  if (audit.violations.length > 0) {
    lines.push(
      `## Violations`,
      ``,
      ...audit.violations.map((item) => `- ${item}`),
      ``,
    );
  }

  return lines.join('\n');
}

function isDirectRun(): boolean {
  if (import.meta.main === true) return true;

  return process.argv[1]?.endsWith('check-agent-instructions.ts');
}

if (isDirectRun()) {
  const audit = auditRepository(repositoryRoot());
  process.stdout.write(`${renderReport(audit)}\n`);

  if (audit.violations.length > 0) {
    process.stderr.write(`${audit.violations.join('\n')}\n`);
    process.exit(1);
  }
}
