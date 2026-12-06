import type {
  DesktopEditingToolKey,
  IDesktopEditingTool,
  IDesktopEditingToolsReadiness,
} from '@genfeedai/contracts/desktop';
import type { Skill } from '@services/content/skills.service';

type SkillToolSource = {
  [Key in
    | 'defaultInstructions'
    | 'description'
    | 'systemPromptTemplate']?: Skill[Key] | undefined;
};

/**
 * Programs a skill names in its own instructions. A skill that writes the
 * program's name is a skill that runs it, so the name is the requirement.
 */
const TOOL_NAMES: ReadonlyArray<{
  key: DesktopEditingToolKey;
  pattern: RegExp;
}> = [
  { key: 'ffmpeg', pattern: /\bffmpeg\b/i },
  { key: 'ffprobe', pattern: /\bffprobe\b/i },
  { key: 'yt-dlp', pattern: /\byt-dlp\b/i },
  { key: 'bun', pattern: /\bbunx?\b/i },
  {
    key: 'browser',
    pattern:
      /\b(?:headless (?:browser|chrom\w*)|chromium|puppeteer|playwright)\b/i,
  },
  { key: 'speech-to-text', pattern: /\bwhisper(?:\.cpp|-cli)?\b/i },
];

/** The editing tools a skill's instructions name, in a stable order. */
export function findRequiredEditingTools(
  skill: SkillToolSource,
): DesktopEditingToolKey[] {
  const text = [
    skill.systemPromptTemplate,
    skill.defaultInstructions,
    skill.description,
  ]
    .filter(Boolean)
    .join('\n');
  return TOOL_NAMES.filter(({ pattern }) => pattern.test(text)).map(
    ({ key }) => key,
  );
}

/**
 * The needed tools this computer lacks or has too old. Empty means the skill
 * may start. A tool the check did not report is not blocking: the check never
 * guesses.
 */
export function findBlockingEditingTools(
  required: readonly DesktopEditingToolKey[],
  readiness: IDesktopEditingToolsReadiness,
): IDesktopEditingTool[] {
  return readiness.tools.filter(
    (tool) => required.includes(tool.key) && tool.status !== 'found',
  );
}
