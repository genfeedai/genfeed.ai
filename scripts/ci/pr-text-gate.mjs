#!/usr/bin/env node
/**
 * Block private or banned text from public pull request titles, bodies and
 * commit messages. Titles, bodies and commit messages are public the moment
 * they are pushed and stay in the git history and in search indexes after an
 * edit, so the check runs before the text is written (commit-msg hook) and
 * before it is merged (the PR Text Gate workflow).
 *
 *   node scripts/ci/pr-text-gate.mjs --pull-request     CI: PR title, body, commits
 *   node scripts/ci/pr-text-gate.mjs --commit-msg FILE  commit-msg hook
 *   node scripts/ci/pr-text-gate.mjs --staged           pre-commit: added lines
 *   node scripts/ci/pr-text-gate.mjs --hash             print the term hash of each stdin line
 *
 * What it rejects:
 *   - email addresses and phone numbers (generic project addresses excepted)
 *   - links into chat and support tools (Slack, Discord channels, helpdesks)
 *   - competitor names. The list is stored as sha256 hashes in
 *     pr-text-gate.terms.json so that the public repository does not name them.
 *     Add a name with `--hash`. Code spans and fenced code are ignored for
 *     this rule, so an identifier that shares a product's name is not a mention.
 *   - the private operator console, CRM, leads and done-for-you delivery
 *   - Co-Authored-By trailers that name an AI agent
 *
 * A finding names the rule and the line, never the matched text: the CI log is
 * public too. There is no allowlist to grow. Reword the text, or fix the rule
 * here when it is wrong.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TERMS = JSON.parse(
  readFileSync(path.join(HERE, 'pr-text-gate.terms.json'), 'utf8'),
);

const EMAIL =
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/gu;
const ALLOWED_EMAIL_DOMAINS = [
  'example.com',
  'example.net',
  'example.org',
  'genfeed.ai',
  'noreply.github.com',
  'github.com',
  'users.noreply.github.com',
];
const CANDIDATE_PHONE = /(?<![\w.])[+(]?\d[\d\s().-]{7,}\d(?![\w])/gu;
const CHAT_LINK =
  /\b(?:[\w-]+\.slack\.com|app\.slack\.com|slack\.com\/archives|discord(?:app)?\.com\/channels|[\w-]+\.zendesk\.com|[\w-]+\.freshdesk\.com|app\.intercom\.com|app\.crisp\.chat|secure\.helpscout\.net|[\w-]+\.helpscoutdocs\.com|app\.hubspot\.com|mail\.google\.com|outlook\.(?:office|live)\.com|web\.whatsapp\.com|wa\.me|t\.me)\b/iu;
const PRIVATE_TERMS = [
  [
    'private console',
    /\bconsole\.genfeed\.ai\b|\bgenfeedai\/console\b|\boperator console\b/iu,
  ],
  ['CRM', /\bCRM\b/u],
  [
    'leads',
    /\bleads?\s+(?:pipeline|list|warm-?up|gen(?:eration)?|import)\b|\bwarm-?up\s+(?:account|workspace)s?\b/iu,
  ],
  ['done-for-you delivery', /\bdone[- ]for[- ]you\b|\bDFY\b/iu],
  ['sales', /\bsales\s+(?:pipeline|funnel|call|outreach)\b/iu],
  [
    'customer detail',
    /\bcustomers?\s+(?:names?|lists?|logos?|accounts?|lora|delivery|margins?)\b/iu,
  ],
  [
    'managed fleet',
    /\bmanaged[- ]fleet\b|\bfleet\s+(?:instances?|control plane)\b/iu,
  ],
];
const AI_TRAILER =
  /^co-authored-by:.*\b(?:claude|anthropic|codex|openai|chatgpt|copilot|cursor|gemini|grok|devin|aider)\b/imu;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/u;
const GROUPED_NUMBER =
  /^(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s-])\d{3,4}[\s-]\d{3,4}(?:[\s-]\d{1,4})?$/u;
const DIFF_PREFIX = /^b\//u;
const CAPITALIZED = /^[A-Z]/u;
const CALL_OR_MEMBER = /^[.(]/u;
const TRAILER_LINE = /^(?:co-authored-by|signed-off-by|reviewed-by):/iu;

/**
 * The staged scan reads prose only. Code legitimately names provider products,
 * test fixtures carry placeholder addresses and the marketing site names the
 * competitors it compares against, so scanning every file would block
 * unrelated work. Competitor names are checked in PR text and commit messages,
 * where they can only be a mention.
 */
const STAGED_PROSE_FILE = /\.(?:md|mdx)$/u;

export function termHash(term) {
  return createHash('sha256')
    .update(term.toLowerCase().replace(/[^a-z0-9]/gu, ''))
    .digest('hex');
}

function stripCode(text) {
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gmu, (block) =>
      block.replace(/[^\n]/gu, ' '),
    )
    .replace(/`[^`\n]*`/gu, (span) => ' '.repeat(span.length));
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function isAllowedEmail(email) {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  return ALLOWED_EMAIL_DOMAINS.some(
    (allowed) => domain === allowed || domain.endsWith(`.${allowed}`),
  );
}

function isPhone(candidate) {
  const digits = candidate.replace(/\D/gu, '');
  if (digits.length < 9 || digits.length > 15) return false;
  if (candidate.startsWith('+')) return true;
  // Without a country code only the usual groupings count: spaces, dashes or
  // brackets. Dotted runs are versions and addresses, and dates are not numbers.
  if (ISO_DATE.test(candidate)) return false;
  return GROUPED_NUMBER.test(candidate);
}

function competitorFindings(text) {
  const findings = [];
  const prose = stripCode(text);
  const hashes = new Map(
    TERMS.competitors.map((entry) => [entry.sha256, entry]),
  );
  for (const line of prose.split('\n').entries()) {
    const [index, content] = line;
    const tokens = [...content.matchAll(/[A-Za-z0-9]+/gu)].map((m) => ({
      end: m.index + m[0].length,
      text: m[0],
    }));
    for (let start = 0; start < tokens.length; start += 1) {
      for (
        let size = 1;
        size <= 3 && start + size <= tokens.length;
        size += 1
      ) {
        const window = tokens.slice(start, start + size);
        const entry = hashes.get(
          termHash(window.map((token) => token.text).join('')),
        );
        if (!entry) continue;
        if (entry.capitalized) {
          const first = window[0].text;
          const after = content.slice(window.at(-1).end, window.at(-1).end + 2);
          if (!CAPITALIZED.test(first) || CALL_OR_MEMBER.test(after)) continue;
        }
        findings.push({ line: index + 1, rule: 'competitor name' });
      }
    }
  }
  return findings;
}

/** Findings for one block of text. Never includes the matched text. */
export function scanText(text, { competitors = true } = {}) {
  const findings = [];

  text.split('\n').forEach((content, index) => {
    // Git trailers carry a real address by design; the AI trailer rule below
    // is the one that applies to them.
    if (TRAILER_LINE.test(content.trim())) return;
    for (const match of content.matchAll(EMAIL)) {
      if (!isAllowedEmail(match[0]))
        findings.push({ line: index + 1, rule: 'email address' });
    }
  });
  for (const match of text.matchAll(CANDIDATE_PHONE)) {
    if (isPhone(match[0])) {
      findings.push({ line: lineOf(text, match.index), rule: 'phone number' });
    }
  }
  text.split('\n').forEach((content, index) => {
    if (CHAT_LINK.test(content)) {
      findings.push({ line: index + 1, rule: 'chat or support tool link' });
    }
    for (const [rule, pattern] of PRIVATE_TERMS) {
      if (pattern.test(content))
        findings.push({ line: index + 1, rule: `private term (${rule})` });
    }
  });
  for (const match of text.matchAll(new RegExp(AI_TRAILER.source, 'gimu'))) {
    findings.push({
      line: lineOf(text, match.index),
      rule: 'AI agent Co-Authored-By trailer',
    });
  }
  if (competitors) findings.push(...competitorFindings(text));

  return findings.sort(
    (a, b) => a.line - b.line || a.rule.localeCompare(b.rule),
  );
}

/** Scan the parts of a pull request; each part is `{ label, text }`. */
export function scanParts(parts) {
  return parts.flatMap(({ label, text }) =>
    scanText(text ?? '').map((finding) => ({ ...finding, label })),
  );
}

export function formatFinding(finding) {
  return `${finding.label}, line ${finding.line}: ${finding.rule}`;
}

function git(args) {
  const result = spawnSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout;
}

/** Added lines per file from a unified diff with no context. */
export function parseAddedLines(diff) {
  const files = [];
  let current = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      current = { added: [], file: line.slice(4).replace(DIFF_PREFIX, '') };
      files.push(current);
    } else if (current && line.startsWith('+') && !line.startsWith('+++')) {
      current.added.push(line.slice(1));
    }
  }
  return files.filter((file) => file.file !== '/dev/null');
}

export function scanStagedDiff(diff) {
  return parseAddedLines(diff)
    .filter(({ file }) => STAGED_PROSE_FILE.test(file))
    .flatMap(({ added, file }) =>
      scanText(added.join('\n'), { competitors: false }).map((finding) => ({
        ...finding,
        label: file,
      })),
    );
}

function report(findings) {
  for (const finding of findings) {
    console.error(`::error title=PR text gate::${formatFinding(finding)}`);
  }
  if (findings.length > 0) {
    console.error(
      `[pr-text-gate] ${findings.length} finding(s). Reword the text; the matched text is not printed because this log is public.`,
    );
  }
  return findings.length === 0 ? 0 : 1;
}

function pullRequestParts() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const pull = event.pull_request;
  const parts = [
    { label: 'PR title', text: pull.title },
    { label: 'PR body', text: pull.body ?? '' },
  ];
  const repository = process.env.GITHUB_REPOSITORY;
  const result = spawnSync(
    'gh',
    [
      'api',
      '--paginate',
      `repos/${repository}/pulls/${pull.number}/commits`,
      '--jq',
      '.[] | [.sha, .commit.message] | @json',
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0)
    throw new Error(`gh api commits failed: ${result.stderr}`);
  for (const row of result.stdout.split('\n').filter(Boolean)) {
    const [sha, message] = JSON.parse(row);
    parts.push({ label: `commit ${sha.slice(0, 7)}`, text: message });
  }
  return parts;
}

function main(argv) {
  const [mode, value] = argv;
  if (mode === '--hash') {
    for (const line of readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
      console.log(termHash(line));
    }
    return 0;
  }
  if (mode === '--pull-request') return report(scanParts(pullRequestParts()));
  if (mode === '--commit-msg') {
    const message = readFileSync(value, 'utf8')
      .split('\n')
      .filter((line) => !line.startsWith('#'))
      .join('\n');
    return report(scanParts([{ label: 'commit message', text: message }]));
  }
  if (mode === '--staged') {
    return report(
      scanStagedDiff(
        git([
          'diff',
          '--cached',
          '--unified=0',
          '--no-color',
          '--diff-filter=ACMR',
        ]),
      ),
    );
  }
  console.error(
    'Usage: pr-text-gate.mjs --pull-request | --commit-msg FILE | --staged | --hash',
  );
  return 2;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
