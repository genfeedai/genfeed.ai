'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { ServicesService } from '@services/external/services.service';
import AppTable from '@ui/display/table/Table';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { readCitations } from './search-files';

export function SearchArchive({
  brandId,
  siteUrl,
}: {
  brandId: string;
  siteUrl: string;
}) {
  const t = useTranslations('common.organicSearch');
  const client = useAuthedService(
    (token) => new ServicesService('google-search-console', token),
  );
  const [status, setStatus] = useState<
    'loading' | 'failed' | 'noArchive' | null
  >(null);
  async function download() {
    setStatus('loading');
    try {
      const api = await client();
      const { archive } = await api.searchReport({
        brandId,
        siteUrl,
        days: 28,
        archive: true,
      });
      if (!archive?.length) {
        setStatus('noArchive');
        return;
      }
      const { downloadArchive } = await import('./search-files');
      downloadArchive(archive);
      setStatus(null);
    } catch {
      setStatus('failed');
    }
  }
  return (
    <div>
      <Button
        variant={ButtonVariant.SECONDARY}
        label={t('archive')}
        isDisabled={status === 'loading'}
        onClick={() => void download()}
      />
      {status ? (
        <InlineMessage tone={status === 'failed' ? 'error' : 'muted'}>
          {t(status)}
        </InlineMessage>
      ) : null}
    </div>
  );
}

export function CitationReport() {
  const t = useTranslations('common.organicSearch');
  const [report, setReport] = useState<ReturnType<typeof readCitations>>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  async function load(file: File) {
    setBusy(true);
    setFailed(false);
    setReport(undefined);
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('Large CSV');
      const { readCitations } = await import('./search-files');
      setReport(readCitations(await file.text()));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Collapsible>
      <CollapsibleTrigger>{t('citations')}</CollapsibleTrigger>
      <CollapsibleContent>
        <div className="ph-no-capture ph-mask space-y-3 py-3">
          <p>{t('importHint')}</p>
          <Input
            type="file"
            accept=".csv,text/csv"
            aria-label={t('citations')}
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void load(file);
            }}
          />
          {failed ? (
            <InlineMessage tone="error">{t('invalidCsv')}</InlineMessage>
          ) : null}
          {report ? (
            <div className="overflow-x-auto">
              <InlineMessage tone="muted">
                {t('topRows', {
                  count: Math.min(report.rows.length, 30),
                  total: report.rows.length,
                })}
              </InlineMessage>
              <AppTable<(typeof report.rows)[number]>
                ariaLabel={t('citations')}
                density="compact"
                getRowKey={(row) => String(row.sourceRow)}
                items={report.rows.slice(0, 30)}
                columns={[
                  {
                    key: 'label',
                    header: report.label,
                    className: 'break-all',
                    render: (row) => row.label,
                  },
                  ...report.metrics.map((name, index) => ({
                    key: name,
                    header: name,
                    className: 'text-right tabular-nums',
                    render: (row: (typeof report.rows)[number]) =>
                      row.values[index],
                    sortValue: (row: (typeof report.rows)[number]) =>
                      row.values[index],
                  })),
                ]}
              />
            </div>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
