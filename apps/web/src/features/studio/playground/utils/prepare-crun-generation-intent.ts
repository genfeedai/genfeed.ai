import type { PrepareCrunGenerationIntentProps } from '@/features/studio/props/studio-playground.props';

/** One deterministic editor projection shared by quote preview and submission. */
export function prepareCrunGenerationIntent({
  document,
  existingReferenceIds,
  modelLimit,
  prompt,
  resolvePromptCommands,
  resolveCharacterMentions,
}: PrepareCrunGenerationIntentProps) {
  const { content, skillSlugs } = resolvePromptCommands(prompt);
  const prepared = resolveCharacterMentions({
    document,
    existingReferenceIds,
    ...(modelLimit ? { modelLimit } : {}),
    text: content,
  });
  return { ...prepared, skillSlugs };
}
