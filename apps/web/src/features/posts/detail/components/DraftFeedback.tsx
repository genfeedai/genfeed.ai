'use client';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { PostsService } from '@genfeedai/services/content/posts.service';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

export default function DraftFeedback({
  postId,
  canIssue,
  getPostsService,
}: {
  postId: string;
  canIssue: boolean;
  getPostsService: () => Promise<PostsService>;
}) {
  const locale = useLocale();
  const t = useTranslations('common.draftFeedback');
  const [rows, setRows] = useState<
    Awaited<ReturnType<PostsService['listFeedback']>>
  >([]);
  const [hasMore, setHasMore] = useState(false);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [hours, setHours] = useState(24);
  async function refresh(action?: 'create' | 'revoke' | 'more', id?: string) {
    setBusy(true);
    setError(false);
    try {
      const service = await getPostsService();
      if (action === 'create') {
        const { token } = await service.requestFeedback(postId, hours);
        setLink(
          `${window.location.origin}${APP_ROUTES.DRAFT_FEEDBACK}#${token}`,
        );
      }
      if (action === 'revoke' && id) {
        await service.revokeFeedback(postId, id);
        setLink('');
      }
      const page = await service.listFeedback(
        postId,
        action === 'more' ? rows.at(-1)?.id : undefined,
      );
      setHasMore(page.length === 50);
      setRows(action === 'more' ? [...rows, ...page] : page);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="my-4 space-y-3 rounded-xl border border-border p-4 text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open) void refresh();
        else setLink('');
      }}
    >
      <summary className="cursor-pointer font-medium">{t('title')}</summary>
      {canIssue && (
        <>
          <p>{t('help')}</p>
          <div className="flex items-center gap-3">
            <select
              aria-label={t('expiry')}
              className="rounded-md border border-border bg-background p-2"
              value={hours}
              onChange={(e) => setHours(Number(e.target.value))}
            >
              {[24, 72, 168].map((h) => (
                <option key={h} value={h}>
                  {t('days', { count: h / 24 })}
                </option>
              ))}
            </select>
            <Button
              type="button"
              disabled={busy}
              onClick={() => refresh('create')}
            >
              {t('create')}
            </Button>
          </div>
          {link && (
            <Input
              aria-label={t('link')}
              isReadOnly
              value={link}
              onFocus={(e) => e.target.select()}
            />
          )}
        </>
      )}
      {error && <InlineMessage tone="error">{t('error')}</InlineMessage>}
      {rows.map((row) => (
        <div key={row.id} className="space-y-2 border-t border-border pt-3">
          <p className="text-muted-foreground">
            {t('version', {
              date: new Date(row.draftUpdatedAt).toLocaleString(locale),
            })}
          </p>
          {row.feedback ? (
            <p className="whitespace-pre-wrap break-words">{row.feedback}</p>
          ) : row.revokedAt ? (
            <p>{t('revoked')}</p>
          ) : (
            <div className="flex items-center justify-between">
              <span>
                {t('until', {
                  date: new Date(row.expiresAt).toLocaleString(locale),
                })}
              </span>
              <Button
                type="button"
                disabled={busy}
                onClick={() => refresh('revoke', row.id)}
              >
                {t('revoke')}
              </Button>
            </div>
          )}
        </div>
      ))}
      {hasMore && (
        <Button type="button" disabled={busy} onClick={() => refresh('more')}>
          {t('older')}
        </Button>
      )}
    </details>
  );
}
