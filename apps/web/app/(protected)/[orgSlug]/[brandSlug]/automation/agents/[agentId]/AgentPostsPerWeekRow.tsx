import { resolveAgentPostsPerDay } from '@genfeedai/contracts/constants';
import { useDraft } from '@hooks/utils/use-draft/use-draft';
import { Input } from '@ui/primitives/input';
import SettingsRow from '@ui/settings/SettingsRow';
import { useTranslations } from 'next-intl';
import type { AgentPostsPerWeekRowProps } from '@/features/automation/props/agent-limits-section.props';

const MAX_POSTS_PER_WEEK = 100;

/** The weekly post limit, saved when the member leaves the field or presses Enter. */
export default function AgentPostsPerWeekRow({
  hasOwnCadence,
  isSaving,
  onSave,
  postsPerWeek,
}: AgentPostsPerWeekRowProps) {
  const translate = useTranslations('pages.automation.agentDetail.limits');
  const saved = postsPerWeek === undefined ? '' : String(postsPerWeek);
  const [draft, setDraft, resetDraft] = useDraft(saved, saved);
  const count = Number(draft);
  const isChanged = draft !== saved;
  const isValid =
    draft !== '' &&
    Number.isInteger(count) &&
    count >= 1 &&
    count <= MAX_POSTS_PER_WEEK;

  async function commit(): Promise<void> {
    if (!isChanged || !isValid) return;
    const isSaved = await onSave({ postsPerWeek: count });
    // A refused change leaves the saved number in force, so show that one.
    if (!isSaved) resetDraft();
  }

  return (
    <SettingsRow
      description={
        hasOwnCadence || postsPerWeek === undefined
          ? translate('postsPerWeekHelp')
          : translate('postsPerWeekPace', {
              count: resolveAgentPostsPerDay(isValid ? count : postsPerWeek),
            })
      }
      error={isChanged && !isValid ? translate('postsPerWeekInvalid') : null}
      htmlFor="agent-posts-per-week"
      label={translate('postsPerWeek')}
    >
      <Input
        disabled={isSaving}
        id="agent-posts-per-week"
        max={MAX_POSTS_PER_WEEK}
        min={1}
        onBlur={() => void commit()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        type="number"
        value={draft}
      />
    </SettingsRow>
  );
}
