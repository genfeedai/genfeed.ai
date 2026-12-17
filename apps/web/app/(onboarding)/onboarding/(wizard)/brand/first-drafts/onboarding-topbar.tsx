'use client';

import { STARTER_CREDITS } from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import {
  SHELL_CHROME_FOCUS_CLASS,
  TOPBAR_CONTROL_GAP_CLASS,
  TOPBAR_ICON_BUTTON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import {
  ArrowLeft,
  Bell,
  LayoutGrid,
  PanelRight,
  Search,
  Settings,
  SkipForward,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { OnboardingTopbarProps } from '@/features/onboarding/props/first-drafts.props';
import { OnboardingAccountMenu } from './onboarding-rail';

const TOPBAR_BUTTON_CLASS = `${TOPBAR_ICON_BUTTON_CLASS} ${SHELL_CHROME_FOCUS_CLASS}`;

/**
 * The app's own 48px top bar during onboarding: organization and brand
 * switchers on the leading edge (with the brand gear icon wired to inline
 * Brand Kit editing once the brand exists), a quiet "Agent" title in the
 * center (no stepper, no Genfeed logo), and the credits status + shell icon
 * toggles on the trailing edge. Skip stays hidden until payment lands.
 */
export default function OnboardingTopbar({
  brandLogoUrl,
  brandName,
  canEditBrand,
  hasBrandKit,
  hasTrial,
  isContinuing,
  isPaid,
  isStartingCheckout,
  onBack,
  onOpenBrandEdit,
  onOpenSkip,
  organizationLabel,
}: OnboardingTopbarProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const displayBrand = hasBrandKit ? brandName : t('conversation.newBrand');
  const creditsLabel = isPaid
    ? t('conversation.creditsCount', {
        count: STARTER_CREDITS.toLocaleString('en-US'),
      })
    : t('conversation.creditsZero');

  return (
    <header
      className="grid h-12 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2 md:gap-3"
      data-testid="onboarding-topbar"
    >
      <div className="flex min-w-0 items-center gap-1 md:gap-1.5">
        <Button
          ariaLabel={t('conversation.searchLabel')}
          className={cn(TOPBAR_BUTTON_CLASS, 'hidden md:inline-flex')}
          isDisabled
          size={ButtonSize.ICON}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <Search aria-hidden="true" className="size-4" />
        </Button>

        {organizationLabel ? (
          <div className="hidden h-8 min-w-0 max-w-44 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-foreground sm:flex">
            <BrandAvatar
              alt={organizationLabel}
              name={organizationLabel}
              size="xs"
            />
            <span className="truncate">{organizationLabel}</span>
          </div>
        ) : null}

        <div
          className="flex h-8 min-w-0 max-w-48 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-foreground"
          data-testid="onboarding-topbar-brand"
        >
          <BrandAvatar
            alt={displayBrand}
            name={displayBrand}
            size="xs"
            src={hasBrandKit ? brandLogoUrl : undefined}
          />
          <span className="truncate">{displayBrand}</span>
        </div>

        <Button
          ariaLabel={t('conversation.editBrandKit')}
          className={cn('size-7 shrink-0', SHELL_CHROME_FOCUS_CLASS)}
          data-testid="onboarding-brand-gear"
          isDisabled={!canEditBrand}
          onClick={onOpenBrandEdit}
          size={ButtonSize.ICON}
          tooltip={t('conversation.editBrandKit')}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <Settings aria-hidden="true" className="size-3.5" />
        </Button>
      </div>

      <div className="flex min-w-0 items-center justify-center">
        <span className="truncate text-sm font-medium text-foreground">
          {t('conversation.agentTitle')}
        </span>
      </div>

      <div
        aria-label={t('actions.navigation')}
        className={cn(
          'flex min-w-0 shrink-0 items-center justify-end',
          TOPBAR_CONTROL_GAP_CLASS,
        )}
        role="toolbar"
      >
        {hasTrial ? (
          <span
            className={cn(
              'hidden h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium tabular-nums sm:inline-flex',
              isPaid
                ? 'border-border-strong bg-background text-foreground'
                : 'border-border bg-card text-muted-foreground',
            )}
            data-testid="onboarding-credits-pill"
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                isPaid ? 'bg-success' : 'bg-warning',
              )}
            />
            {creditsLabel}
          </span>
        ) : null}

        {onBack ? (
          <Button
            ariaLabel={t('actions.back')}
            className={TOPBAR_BUTTON_CLASS}
            data-testid="onboarding-back"
            isDisabled={isStartingCheckout}
            onClick={onBack}
            size={ButtonSize.ICON}
            tooltip={t('actions.back')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
          </Button>
        ) : null}

        {isPaid ? (
          <Button
            ariaLabel={t('actions.skip')}
            className={TOPBAR_BUTTON_CLASS}
            data-testid="onboarding-skip"
            isDisabled={isContinuing}
            onClick={onOpenSkip}
            size={ButtonSize.ICON}
            tooltip={t('actions.skip')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <SkipForward aria-hidden="true" className="size-4" />
          </Button>
        ) : null}

        <Button
          ariaLabel={t('conversation.appsLabel')}
          className={cn(TOPBAR_BUTTON_CLASS, 'hidden md:inline-flex')}
          isDisabled
          size={ButtonSize.ICON}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <LayoutGrid aria-hidden="true" className="size-4" />
        </Button>

        <Button
          ariaLabel={t('conversation.notificationsLabel')}
          className={cn(TOPBAR_BUTTON_CLASS, 'hidden md:inline-flex')}
          isDisabled
          size={ButtonSize.ICON}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <Bell aria-hidden="true" className="size-4" />
        </Button>

        <Button
          ariaLabel={t('conversation.panelLabel')}
          className={cn(TOPBAR_BUTTON_CLASS, 'hidden md:inline-flex')}
          isDisabled
          size={ButtonSize.ICON}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <PanelRight aria-hidden="true" className="size-4" />
        </Button>

        <span className="ml-1 md:hidden">
          <OnboardingAccountMenu />
        </span>
      </div>
    </header>
  );
}
