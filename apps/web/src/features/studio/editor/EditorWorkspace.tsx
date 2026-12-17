'use client';

import CreativeAppWorkspace from '@ui/layout/creative-app-workspace/CreativeAppWorkspace';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import OrganizationModulePreferenceGate from '@/components/guards/organization-module/OrganizationModulePreferenceGate';
import { ANALYTICS_EVENTS, captureAnalyticsEvent } from '@/lib/analytics';
import EditorCreatePane from './EditorCreatePane';
import EditorProjectsList from './EditorProjectsList';

const EditorFinishVideo = dynamic(() => import('./EditorFinishVideo'));

/**
 * Editor with no project open: the prompt that starts one on the left, the
 * brand's projects on the right (once there is one). Opening a project keeps
 * the same split. `?avatar=` shows the finish step for that avatar video.
 */
export default function EditorWorkspace() {
  const t = useTranslations('pages.studioEditor');
  const avatarId = useSearchParams().get('avatar');
  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    captureAnalyticsEvent(ANALYTICS_EVENTS.STUDIO_EDITOR_OPENED, {
      surface: 'index',
    });
  }, []);
  if (avatarId) {
    return (
      <OrganizationModulePreferenceGate moduleId="editor">
        <EditorFinishVideo avatarId={avatarId} key={avatarId} />
      </OrganizationModulePreferenceGate>
    );
  }
  return (
    <CreativeAppWorkspace
      agent={<EditorCreatePane />}
      agentTitle={t('new')}
      outputLabel={t('allProjects')}
    >
      <EditorProjectsList />
    </CreativeAppWorkspace>
  );
}
