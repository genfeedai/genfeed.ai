'use client';
import { EnvironmentService } from '@services/core/environment.service';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export default function GuestFeedback() {
  const t = useTranslations('common.draftFeedback');
  const [draft, setDraft] = useState<{
    description: string;
    platform?: string;
    token: string;
  }>();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [note, setNote] = useState('');
  async function request() {
    setBusy(true);
    setError(false);
    try {
      const token = draft?.token ?? window.location.hash.slice(1);
      const result = await fetch(
        `${EnvironmentService.apiEndpoint}/public/draft-feedback/${draft ? 'submit' : 'read'}`,
        {
          method: 'POST',
          credentials: 'omit',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            draft ? { token, feedback: note.trim() } : { token },
          ),
        },
      );
      if (!result.ok) throw new Error();
      const data = await result.json();
      if (draft && data.submitted) {
        setDone(true);
        setDraft(undefined);
        setNote('');
      } else if (!draft && typeof data.description === 'string') {
        setDraft({ ...data, token });
      } else throw new Error();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-xl space-y-5 px-6 py-16">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {done ? (
        <InlineMessage>{t('thanks')}</InlineMessage>
      ) : (
        <>
          <p className="text-muted-foreground">{t('notice')}</p>
          {draft && (
            <>
              <article>
                <strong>{draft.platform}</strong>
                <p className="whitespace-pre-wrap break-words">
                  {draft.description}
                </p>
              </article>
              <Textarea
                aria-label={t('note')}
                placeholder={t('note')}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </>
          )}
          {error && (
            <InlineMessage tone="error">{t('unavailable')}</InlineMessage>
          )}
          <Button
            disabled={busy || Boolean(draft && !note.trim())}
            onClick={request}
          >
            {t(draft ? 'submit' : 'open')}
          </Button>
        </>
      )}
    </main>
  );
}
