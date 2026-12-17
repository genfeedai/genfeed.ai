import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const CATALOG_FILE_EXTENSION_PATTERN = /\.(md|json)$/;
const FRONTMATTER_BLOCK_PATTERN = /^---\r?\n[\s\S]*?\r?\n---/;
const FRONTMATTER_VERSION_PATTERN = /^\s+version:\s*["']?([^\s"']+)/m;
const GIT_SHA_PATTERN = /^[a-f0-9]{40}$/;

const CATALOG_COMPILER_VERSION = 'legacy-v1-char-caps';
export const SOURCE_REPOSITORY = 'https://github.com/genfeedai/skills';
export const UPSTREAM_SLUGS = [
  'ad-copy-creator',
  'ad-performance-analyzer',
  'blog-content-creator',
  'brand-os-architect',
  'cinematic-prompting',
  'competitor-analyzer',
  'content-atomizer',
  'content-geo-optimizer',
  'content-reviewer',
  'content-seo-optimizer',
  'content-strategist',
  'genfeed-brand-os',
  'image-prompt-engineer',
  'instagram-carousel',
  'instagram-post',
  'instagram-reel',
  'instagram-story',
  'instagram-warmup',
  'launch-copy-creator',
  'linkedin-article',
  'linkedin-carousel',
  'linkedin-post',
  'linkedin-warmup',
  'motion-video',
  'newsletter-creator',
  'prompt-generator',
  'tiktok-warmup',
  'video-brand-profile',
  'visual-brand-kit',
  'x-article',
  'x-post',
  'x-thread',
  'x-warmup',
  'youtube-content-creator',
  'youtube-warmup',
];
/**
 * Paths of an upstream package that run in the user's own client (a local
 * render script, a Remotion template) and are never loaded by the app. The
 * pinned package leaves them out, so the catalog keeps only the instruction
 * files and its extension rule still rejects any other code.
 * THIRD_PARTY_NOTICES covers adapted code in `templates` only, so it stays
 * with that code.
 */
const UPSTREAM_LOCAL_TOOLING_PATHS: Readonly<
  Record<string, readonly string[]>
> = {
  'motion-video': ['THIRD_PARTY_NOTICES', 'scripts', 'templates'],
};
export function isLocalToolingPath(slug: string, path: string): boolean {
  return (UPSTREAM_LOCAL_TOOLING_PATHS[slug] ?? []).some(
    (tooling) => path === tooling || path.startsWith(`${tooling}/`),
  );
}
const APPLICATION_PROCEDURES = new Set([
  'clip-editor',
  'brand-interview',
  'node-creator',
  'workflow-creator',
  'onboarding',
  'scope-validator',
  'openclaw-integration',
  'model-selector',
]);
const sha256 = (value: string | Buffer): string =>
  createHash('sha256').update(value).digest('hex');
export interface CatalogFile {
  path: string;
  sha256: string;
}
interface CatalogEntry {
  slug: string;
  ownership: 'upstream' | 'application';
  reason?: string;
  sourceRepository: string;
  sourceCommit?: string;
  sourcePath: string;
  declaredVersion: string;
  files: CatalogFile[];
  packageHash: string;
  instructionsHash: string;
  excludedReferences: { path: string; reason: string }[];
}
export interface CatalogLock {
  schemaVersion: 1;
  compilerVersion: string;
  sourceRepository: string;
  sourceCommit: string;
  sourceCommittedAt: string;
  /** `<module>/<slug>` of every skill the pinned source publishes. */
  sourceSkillPaths: string[];
  skills: CatalogEntry[];
}
export function assertSafePath(path: string): void {
  if (
    !path ||
    path
      .split('/')
      .some(
        (part) =>
          !part || part === '.' || part === '..' || part.startsWith('.'),
      ) ||
    path.includes('\\') ||
    [...path].some((character) => character.charCodeAt(0) < 32)
  )
    throw new Error(`Unsafe catalog path: ${path}`);
}
export function inventory(
  directory: string,
  upstream = false,
  skip: (path: string) => boolean = () => false,
): CatalogFile[] {
  const files: CatalogFile[] = [];
  const seen = new Set<string>();
  function walk(path: string): void {
    if (path && skip(path)) return;
    const absolute = path ? join(directory, path) : directory;
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink())
      throw new Error(`Catalog symlink rejected: ${absolute}`);
    if (path) {
      assertSafePath(path);
      const key = path.toLowerCase();
      if (seen.has(key)) throw new Error(`Duplicate catalog path: ${path}`);
      seen.add(key);
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(absolute).sort())
        walk(path ? `${path}/${name}` : name);
    } else if (stat.isFile()) {
      if (
        upstream &&
        (!CATALOG_FILE_EXTENSION_PATTERN.test(path) || stat.mode & 0o111)
      )
        throw new Error(`Unsupported upstream file: ${path}`);
      const contents = readFileSync(absolute);
      if (upstream) {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(contents);
        if (path.endsWith('.json')) JSON.parse(text);
      }
      files.push({ path, sha256: sha256(contents) });
    } else throw new Error(`Unsupported catalog entry: ${absolute}`);
  }
  walk('');
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
export function compileSkill(directory: string, files = inventory(directory)) {
  const content = readFileSync(join(directory, 'SKILL.md'), 'utf8');
  const body = content.replace(FRONTMATTER_BLOCK_PATTERN, '').trim();
  const sections: string[] = [];
  const excludedReferences: CatalogEntry['excludedReferences'] = [];
  let total = 0;
  let exhausted = false;
  // Match legacy readdir().sort(), including its stop-at-total-cap behavior.
  for (const path of files
    .map((file) => file.path)
    .filter((path) => path.startsWith('references/'))
    .sort()) {
    let reason: string | undefined;
    if (path.split('/').length !== 2) reason = 'nested reference path';
    else if (!path.endsWith('.md')) reason = 'unsupported reference type';
    else if (exhausted) reason = 'total character cap reached';
    else {
      const text = readFileSync(join(directory, path), 'utf8').trim();
      if (!text) reason = 'empty reference';
      else if (text.length > 8000) reason = 'per-file character cap (8000)';
      else if (total + text.length > 16000) {
        exhausted = true;
        reason = 'total character cap (16000)';
      } else {
        sections.push(`## Referenced: ${path.slice(11)}\n\n${text}`);
        total += text.length;
      }
    }
    if (reason) excludedReferences.push({ path, reason });
  }
  return {
    instructions: sections.length
      ? `${body}\n\n${sections.join('\n\n')}`
      : body,
    excludedReferences,
  };
}
const APPLICATION_MODULE = 'app';
export interface CatalogSkillDirectory {
  slug: string;
  module: string;
  /** `<module>/<slug>`, relative to the catalog directory. */
  path: string;
}
/**
 * Every skill folder of the catalog, laid out like the public skills
 * repository: `<module>/<slug>/SKILL.md`. Application procedures live in the
 * `app` module.
 */
export function catalogSkillDirectories(
  directory: string,
): CatalogSkillDirectory[] {
  const skills: CatalogSkillDirectory[] = [];
  const seen = new Set<string>();
  for (const module of readdirSync(directory).sort()) {
    const modulePath = join(directory, module);
    if (lstatSync(modulePath).isSymbolicLink())
      throw new Error(`Catalog symlink rejected: ${modulePath}`);
    if (!lstatSync(modulePath).isDirectory()) continue;
    assertSafePath(module);
    if (existsSync(join(modulePath, 'SKILL.md')))
      throw new Error(`Catalog skill outside a module: ${module}`);
    for (const slug of readdirSync(modulePath).sort()) {
      const path = join(modulePath, slug);
      if (lstatSync(path).isSymbolicLink())
        throw new Error(`Catalog symlink rejected: ${path}`);
      if (!lstatSync(path).isDirectory()) continue;
      assertSafePath(slug);
      if (seen.has(slug.toLowerCase()))
        throw new Error(`Duplicate slug: ${slug}`);
      seen.add(slug.toLowerCase());
      if (!existsSync(join(path, 'SKILL.md')))
        throw new Error(`Undeclared catalog directory: ${module}/${slug}`);
      skills.push({ slug, module, path: `${module}/${slug}` });
    }
  }
  return skills.sort((a, b) =>
    a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0,
  );
}
export function createCatalogLock(
  directory: string,
  sourceCommit: string,
  sourceCommittedAt: string,
  sourceSkillPaths: string[],
): CatalogLock {
  const sourcePathBySlug = new Map(
    sourceSkillPaths.map((path) => [basename(path), path]),
  );
  const sourceSkillSlugs = [...sourcePathBySlug.keys()];
  // App procedures must not also ship as separately edited public copies.
  const published = sourceSkillSlugs.filter((slug) =>
    APPLICATION_PROCEDURES.has(slug),
  );
  if (published.length)
    throw new Error(
      `Application procedures also published in ${SOURCE_REPOSITORY}: ${published.join(', ')}`,
    );
  const missing = UPSTREAM_SLUGS.filter(
    (slug) => !sourceSkillSlugs.includes(slug),
  );
  if (missing.length)
    throw new Error(`Pinned skills missing from source: ${missing.join(', ')}`);
  return {
    schemaVersion: 1,
    compilerVersion: CATALOG_COMPILER_VERSION,
    sourceRepository: SOURCE_REPOSITORY,
    sourceCommit,
    sourceCommittedAt,
    sourceSkillPaths,
    skills: catalogSkillDirectories(directory).map(({ slug, module, path }) => {
      const upstream = UPSTREAM_SLUGS.includes(slug);
      // Free content skills come only from the pinned public source; only app procedures are authored here.
      if (!upstream && !APPLICATION_PROCEDURES.has(slug))
        throw new Error(
          `Unowned catalog skill: ${slug}; pin it from ${SOURCE_REPOSITORY} or declare it an application procedure`,
        );
      // The folder mirrors the module the pinned source keeps the skill in;
      // application procedures sit in their own module.
      const expectedModule = upstream
        ? (sourcePathBySlug.get(slug) ?? '').split('/')[0]
        : APPLICATION_MODULE;
      if (module !== expectedModule)
        throw new Error(
          `Wrong catalog module for ${slug}: ${module}, expected ${expectedModule}`,
        );
      const dir = join(directory, path);
      const files = inventory(dir, upstream);
      const compiled = compileSkill(dir, files);
      const metadata = existsSync(join(dir, 'metadata.json'))
        ? JSON.parse(readFileSync(join(dir, 'metadata.json'), 'utf8'))
        : {};
      const version = readFileSync(join(dir, 'SKILL.md'), 'utf8').match(
        FRONTMATTER_VERSION_PATTERN,
      )?.[1];
      return {
        slug,
        ownership: upstream ? 'upstream' : 'application',
        ...(upstream
          ? { sourceCommit }
          : { reason: 'Application procedure retained' }),
        sourceRepository: upstream
          ? SOURCE_REPOSITORY
          : 'https://github.com/genfeedai/genfeed.ai',
        sourcePath: upstream
          ? (sourcePathBySlug.get(slug) ?? path)
          : `skills/${path}`,
        declaredVersion: metadata.version ?? version ?? '1.0.0',
        files,
        packageHash: sha256(
          JSON.stringify(files.map((file) => [file.path, file.sha256])),
        ),
        instructionsHash: sha256(compiled.instructions),
        excludedReferences: compiled.excludedReferences,
      };
    }),
  };
}
export function validateCatalogLock(directory: string): CatalogLock {
  const lock = JSON.parse(
    readFileSync(join(directory, 'catalog.lock.json'), 'utf8'),
  ) as CatalogLock;
  if (
    !GIT_SHA_PATTERN.test(lock.sourceCommit) ||
    !Number.isFinite(Date.parse(lock.sourceCommittedAt)) ||
    !Array.isArray(lock.sourceSkillPaths) ||
    lock.sourceSkillPaths.some(
      (path) => typeof path !== 'string' || path.split('/').length !== 2,
    )
  )
    throw new Error('Invalid catalog source pin');
  const expected = createCatalogLock(
    directory,
    lock.sourceCommit,
    lock.sourceCommittedAt,
    lock.sourceSkillPaths,
  );
  if (JSON.stringify(lock) !== JSON.stringify(expected))
    throw new Error(
      'Catalog lock integrity mismatch; run deliberate skills:sync update',
    );
  return lock;
}
