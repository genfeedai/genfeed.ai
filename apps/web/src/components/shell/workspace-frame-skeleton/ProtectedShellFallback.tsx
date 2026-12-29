'use client';

import { useTranslations } from 'next-intl';
import WorkspaceFrame from '@/components/shell/workspace-frame-skeleton/WorkspaceFrame';

/**
 * What the protected layout prerenders while the pathname is unknown: the app
 * frame with placeholders. Without it the shell is blank until JavaScript runs.
 */
export default function ProtectedShellFallback() {
  const translate = useTranslations('pages.organizationRouting.pending');

  return <WorkspaceFrame label={translate('loading')} />;
}
