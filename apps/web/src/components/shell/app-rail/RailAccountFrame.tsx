'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@ui/primitives/tooltip';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { type LucideIcon, Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

interface RailLinkProps {
  icon: LucideIcon;
  isActive?: boolean;
  /** Onboarding: the link shows but does nothing until onboarding is done. */
  isDisabled?: boolean;
  label: string;
  onClick?: () => void;
  testId: string;
}

/** One icon button in the rail's bottom group, with its label as the tooltip. */
function RailLink({
  icon: Icon,
  isActive = false,
  isDisabled = false,
  label,
  onClick,
  testId,
}: RailLinkProps) {
  const className = cn(
    'inline-flex size-8 shrink-0 items-center justify-center rounded-lg',
    'hover:bg-foreground/5 hover:text-foreground',
    SHELL_CHROME_FOCUS_CLASS,
    isActive ? 'bg-foreground/5 text-foreground' : 'text-foreground/50',
    // Onboarding: the link shows but does nothing until onboarding is done.
    isDisabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
  );
  const icon = <Icon aria-hidden="true" className="size-4" />;
  const translate = useTranslations('common.appRail');

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ariaLabel={label}
          aria-disabled={isDisabled || undefined}
          aria-pressed={isDisabled ? undefined : isActive}
          className={className}
          data-testid={testId}
          onClick={isDisabled ? undefined : onClick}
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={10}>
        {isDisabled ? translate('onboardingLockedLink', { label }) : label}
      </TooltipContent>
    </Tooltip>
  );
}

interface RailAccountFrameProps {
  /** After Settings. */
  end?: ReactNode;
  /** Onboarding: Settings shows but does nothing. */
  isDisabled?: boolean;
  isSettingsOpen?: boolean;
  onOpenSettings: () => void;
}

/**
 * Where the account sits at the foot of the rail, under Settings. What it shows
 * comes in through props, so it is the same signed out.
 */
export default function RailAccountFrame({
  end,
  isDisabled = false,
  isSettingsOpen = false,
  onOpenSettings,
}: RailAccountFrameProps) {
  const translate = useTranslations('common.appRail');

  return (
    <div
      className="flex flex-col items-center gap-1"
      data-testid="app-rail-account"
    >
      <RailLink
        isDisabled={isDisabled}
        icon={Settings}
        isActive={isSettingsOpen}
        label={translate('settings')}
        onClick={onOpenSettings}
        testId="app-rail-settings"
      />
      {end}
    </div>
  );
}
