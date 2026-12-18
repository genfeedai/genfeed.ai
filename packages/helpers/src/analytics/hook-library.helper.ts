import type {
  IViralHookAnalysis,
  IViralHookVideo,
} from '@genfeedai/contracts/interfaces';

const PATTERNS = [
  [
    'avoidance',
    /\b(mistakes?|avoid|stop|never|erreurs?|évitez|fehler|errores?|evita)\b/i,
  ],
  [
    'practical',
    /\b(how to|here.s how|step by step|comment|anleitung|so geht|cómo)\b/i,
  ],
  [
    'curiosity',
    /[?？]|\b(secret|why|nobody|geheimnis|warum|secreto|pourquoi)\b/i,
  ],
  ['urgency', /\b(today|before|last chance|maintenant|heute|hoy|ahora)\b/i],
  ['specificity', /\d/],
] as const;

type Lever = (typeof PATTERNS)[number][0] | 'other';

function leverFor(text: string): Lever {
  return PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
}

export function buildHookLibrary(
  hooks: IViralHookAnalysis['hookEffectiveness'],
  videos: IViralHookVideo[],
) {
  const sources = new Map<string, { text: string; sourcePostIds: string[] }>();
  for (const { id, hook } of videos) {
    const text = hook.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    const previous = sources.get(key);
    if (previous) {
      previous.text = text;
      previous.sourcePostIds.push(id);
    } else sources.set(key, { text, sourcePostIds: [id] });
  }
  return hooks
    .filter(({ hook }) => hook.trim())
    .map((item) => ({
      ...item,
      lever: leverFor(item.hook),
      ...(sources.get(item.hook.trim().toLowerCase()) ?? {
        text: item.hook,
        sourcePostIds: [],
      }),
    }));
}
