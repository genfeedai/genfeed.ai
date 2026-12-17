'use client';
import type {
  MembersService,
  SeatRetention,
} from '@services/organization/members.service';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

type Props = {
  organizationId: string;
  getService: () => Promise<MembersService>;
};
export default function SeatRetentionPanel({
  organizationId,
  getService,
}: Props) {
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
function Choice({
  plan,
  getService,
  reload,
}: {
  plan: SeatRetention;
  getService: Props['getService'];
  reload: () => Promise<unknown>;
}) {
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
      className="space-y-3 rounded-xl border p-4 text-sm"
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
          <label key={m.id} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={ids.includes(m.id)}
              disabled={!ids.includes(m.id) && ids.length >= plan.limit}
              onChange={(e) => {
                setIds(
                  e.target.checked
                    ? [...ids, m.id]
                    : ids.filter((id) => id !== m.id),
                );
                setState('idle');
              }}
            />
            {m.user.name || m.user.handle} (@{m.user.handle}){' '}
            {m.role.key === 'owner' && t('owner')}
          </label>
        ))}
      </div>
      <Button
        type="button"
        disabled={!valid || ids.length > plan.limit || state === 'saving'}
        onClick={save}
      >
        {t('save')}
      </Button>
      {state === 'error' && <p role="alert">{t('error')}</p>}
      {state === 'saved' && <p role="status">{t('saved')}</p>}
    </fieldset>
  );
}
