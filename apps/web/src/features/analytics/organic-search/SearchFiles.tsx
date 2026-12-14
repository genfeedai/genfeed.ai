'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { ServicesService } from '@services/external/services.service';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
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
      {status ? <p role="status">{t(status)}</p> : null}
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
          {failed ? <p role="alert">{t('invalidCsv')}</p> : null}
          {report ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left tabular-nums">
                <caption>
                  {t('topRows', {
                    count: Math.min(report.rows.length, 30),
                    total: report.rows.length,
                  })}
                </caption>
                <thead>
                  <tr>
                    {[report.label, ...report.metrics].map((key) => (
                      <th key={key} className="p-2 capitalize">
                        {key}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.slice(0, 30).map((row) => (
                    <tr key={row.sourceRow} className="border-t border-border">
                      <td className="break-all p-2">{row.label}</td>
                      {report.metrics.map((name, j) => (
                        <td key={name} className="p-2">
                          {row.values[j]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
