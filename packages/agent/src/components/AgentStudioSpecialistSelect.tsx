'use client';

import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { useDesktopStudioGlobal } from '@genfeedai/agent/stores/desktop-studio.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import type {
  ContentSpecialistRole,
  IDesktopContentSpecialistDefinition,
} from '@genfeedai/contracts/desktop';
import {
  OptionSelect,
  type OptionSelectOption,
} from '@ui/primitives/option-select';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';

interface AgentStudioSpecialistSelectProps {
  /** Controlled specialists list for tests. */
  specialists?: IDesktopContentSpecialistDefinition[];
}

const VALID_SPECIALIST_ROLES = new Set<string>([
  'brand_architect',
  'discovery_hooks',
  'local_video_finisher',
  'long_form_seo',
  'orchestrator',
  'social_copywriter',
  'video_storyboard',
  'visual_thumbnail',
]);

function isContentSpecialistRole(
  value: string,
): value is ContentSpecialistRole {
  return VALID_SPECIALIST_ROLES.has(value);
}

/**
 * Compact selector for steering the next local Desktop turn with one of the
 * registered content specialists (Thumbnails, Storyboard, Video, Copy, etc.).
 * Desktop-only; renders nothing when the local studio bridge is absent.
 */
export function AgentStudioSpecialistSelect({
  specialists: controlledSpecialists,
}: AgentStudioSpecialistSelectProps): ReactElement | null {
  const translate = useTranslations('agent.studioSpecialists');
  const studioGlobal = useDesktopStudioGlobal();
  const selectedRole = useAgentChatStore((s) => s.selectedSpecialistRole);
  const setSelectedRole = useAgentChatStore((s) => s.setSelectedSpecialistRole);

  const specialists = controlledSpecialists ?? studioGlobal.specialists;
  const hasStudio = Boolean(
    controlledSpecialists || getGenfeedDesktopBridge()?.studio,
  );

  const options = useMemo<OptionSelectOption[]>(
    () => [
      { label: translate('autoLead'), value: '' },
      ...specialists.map((specialist) => ({
        isLiteral: true,
        label: specialist.name,
        value: specialist.role,
      })),
    ],
    [specialists, translate],
  );

  if (!hasStudio || specialists.length === 0) {
    return null;
  }

  return (
    <OptionSelect
      ariaLabel={translate('selectAria')}
      className="h-7 max-w-[175px] text-xs"
      onValueChange={(value) => {
        if (!value) {
          setSelectedRole(null);
          return;
        }
        if (isContentSpecialistRole(value)) {
          setSelectedRole(value);
        }
      }}
      options={options}
      testId="studio-specialist-select"
      value={selectedRole ?? ''}
    />
  );
}
