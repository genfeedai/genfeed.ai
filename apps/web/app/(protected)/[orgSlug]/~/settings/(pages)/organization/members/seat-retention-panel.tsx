'use client';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type {
  SeatRetentionChoiceProps,
  SeatRetentionPanelProps,
} from '@/features/settings/props/members-list.props';

export default function SeatRetentionPanel({
  organizationId,
  getService,
}: SeatRetentionPanelProps) {
  const query = useQuery({
    queryKey: ['seat-retention', organizationId],
    queryFn: async () => (await getService()).getSeatRetention(),
    retry: false,
  });
  if (!query.data) return null;
  return (
    <Choice
      key={query.data.effectiveAt}
      plan={query.data}
      getService={getService}
      reload={query.refetch}
    />
  );
}
function Choice({ plan, getService, reload }: SeatRetentionChoiceProps) {
  const t = useTranslations('common.seatRetention');
  const locale = useLocale();
  const [ids, setIds] = useState(
    plan.memberIds.filter((id) => plan.members.some((m) => m.id === id)),
  );
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  );
  const valid =
    ids.length === 0 ||
    plan.members.some((m) => m.role.key === 'owner' && ids.includes(m.id));
  async function save() {
    setState('saving');
    try {
      const result = await (await getService()).saveSeatRetention({
        effectiveAt: plan.effectiveAt,
        memberIds: ids,
      });
      if (!result) throw new Error();
      setState('saved');
    } catch {
      setState('error');
    }
    await reload();
  }
  return (
    <fieldset
      disabled={state === 'saving'}
      className="space-y-3 rounded-xl border border-border p-4 text-sm"
    >
      <legend className="px-1 font-medium">{t('title')}</legend>
      <p>
        {t('help', {
          count: plan.limit,
          date: new Date(plan.effectiveAt).toLocaleString(locale),
        })}
      </p>
      <div className="max-h-60 space-y-2 overflow-auto">
        {plan.members.map((m) => (
          <Checkbox
            key={m.id}
            label={`${m.user.name || m.user.handle} (@${m.user.handle})${m.role.key === 'owner' ? ` ${t('owner')}` : ''}`}
            isChecked={ids.includes(m.id)}
            isDisabled={
              state === 'saving' ||
              (!ids.includes(m.id) && ids.length >= plan.limit)
            }
            onCheckedChange={(checked) => {
              setIds(
                checked === true
                  ? [...ids, m.id]
                  : ids.filter((id) => id !== m.id),
              );
              setState('idle');
            }}
          />
        ))}
      </div>
      <Button
        type="button"
        disabled={!valid || ids.length > plan.limit || state === 'saving'}
        onClick={save}
      >
        {t('save')}
      </Button>
      {state === 'error' && (
        <InlineMessage tone="error">{t('error')}</InlineMessage>
      )}
      {state === 'saved' && <InlineMessage>{t('saved')}</InlineMessage>}
    </fieldset>
  );
}
