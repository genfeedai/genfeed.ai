'use client';
import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import type { OverviewCard } from '@genfeedai/contracts/interfaces/ui/overview-card.interface';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Container from '@ui/layout/container/Container';
import Loading from '@ui/loading/default/Loading';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import {
  Calendar,
  ChartColumn,
  List,
  MessageCircleReply,
  MessageSquare,
  Plug,
  Plus,
  Radio,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import OverviewLayout from '@/components/overview/OverviewLayout';
import { useIsHrefAvailable } from '@/components/shell/use-available-rail-apps';
import type {
  PlatformConnectionHealth,
  PlatformHomeContentProps,
} from '@/features/platforms/props/platform-home.props';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';
import {
  buildPlatformHomeDestinations,
  filterConnectionsForPlatform,
  getPlatformConnectionHealth,
  pickPrimaryConnection,
} from './platform-home.helpers';

const HEALTH_BADGE_VARIANT: Record<
  PlatformConnectionHealth,
  'success' | 'warning' | 'info'
> = {
  attention: 'warning',
  connected: 'info',
  healthy: 'success',
  needsReconnect: 'warning',
};

export default function PlatformHomePage({
  platform,
}: PlatformHomeContentProps) {
  const translate = useTranslations('pages.platforms.home');
  const { href } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();
  const { brand, brandId, hasBrandId, isLoading, socialConnections } =
    useBrandDetail();
  const connectPlatform = usePlatformOAuthConnect({ brandId });
  const [isConnecting, setIsConnecting] = useState(false);
  const platformLabel = formatPlatformLabel(platform) ?? platform;
  const isHrefAvailable = useIsHrefAvailable();

  const connections = useMemo(
    () => filterConnectionsForPlatform(socialConnections, platform),
    [platform, socialConnections],
  );

  const destinations = useMemo(
    () => buildPlatformHomeDestinations(platform, brandId),
    [brandId, platform],
  );

  async function handleConnect() {
    setIsConnecting(true);
    try {
      await connectPlatform(platform);
    } catch (error) {
      logger.error('Platform home OAuth connect failed', error);
      toast.error(
        getJsonApiErrorMessage(
          error,
          translate('empty.connect', { platform: platformLabel }),
        ),
      );
      setIsConnecting(false);
    }
  }

  if (!hasBrandId || isLoading) {
    return <Loading isFullSize={false} />;
  }

  if (!brand) {
    return (
      <Container label={translate('title', { platform: platformLabel })}>
        <EmptyState surface="card" title={translate('brandMissing')} />
      </Container>
    );
  }

  // A lapsed or identity-less credential further down the list must not
  // shadow a genuinely connected one — see `pickPrimaryConnection`.
  const primaryConnection = pickPrimaryConnection(connections);
  if (!primaryConnection) {
    return (
      <Container label={translate('title', { platform: platformLabel })}>
        <EmptyState
          surface="card"
          title={translate('empty.title', { platform: platformLabel })}
          icon={Plug}
          actions={
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <Button
                isDisabled={isConnecting}
                onClick={() => void handleConnect()}
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
                withWrapper={false}
              >
                {translate('empty.connect', { platform: platformLabel })}
              </Button>
              <Button
                asChild
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.SM}
                withWrapper={false}
              >
                <Link href={settingsModalHref('brand/accounts')}>
                  {translate('empty.manage')}
                </Link>
              </Button>
            </div>
          }
        />
      </Container>
    );
  }

  const primaryHealth = getPlatformConnectionHealth(primaryConnection);
  const primaryAccount =
    primaryConnection.handle ||
    primaryConnection.name ||
    primaryConnection.label ||
    translate('connection.unnamedAccount');
  const connectionDescription =
    primaryHealth === 'needsReconnect'
      ? translate('connection.descriptionNeedsReconnect', {
          account: primaryAccount,
        })
      : primaryHealth === 'attention'
        ? translate('connection.descriptionAttention', {
            account: primaryAccount,
          })
        : primaryHealth === 'healthy'
          ? translate('connection.descriptionHealthy', {
              account: primaryAccount,
            })
          : translate('connection.descriptionConnected', {
              account: primaryAccount,
            });

  // A lapsed-but-identified credential still opens Connectors > Socials
  // (where Reconnect actually lives, keyed by credentialId) rather than
  // dead-ending — but the CTA itself should say so, not the generic
  // "Manage connection" that a healthy card shows.
  const connectionCta =
    primaryHealth === 'needsReconnect'
      ? translate('connection.ctaReconnect')
      : translate('connection.cta');

  const cards: OverviewCard[] = [
    {
      color: 'bg-categorical-emerald/10 text-categorical-emerald',
      cta: connectionCta,
      description: connectionDescription,
      href: settingsModalHref('brand/accounts'),
      icon: Plug,
      id: 'connection',
      label: translate('connection.label'),
    },
    {
      color: 'bg-categorical-violet/10 text-categorical-violet',
      cta: translate('create.cta'),
      href: href(destinations.create),
      icon: Plus,
      id: 'create',
      label: translate('create.label'),
    },
    {
      color: 'bg-categorical-amber/10 text-categorical-amber',
      cta: translate('queue.cta'),
      href: href(destinations.queue),
      icon: List,
      id: 'queue',
      label: translate('queue.label'),
    },
    {
      color: 'bg-categorical-blue/10 text-categorical-blue',
      cta: translate('calendar.cta'),
      href: href(destinations.calendar),
      icon: Calendar,
      id: 'calendar',
      label: translate('calendar.label'),
    },
    {
      color: 'bg-categorical-pink/10 text-categorical-pink',
      cta: translate('engage.cta'),
      href: href(destinations.messages),
      icon: MessageSquare,
      id: 'engage',
      label: translate('engage.label'),
    },
  ];

  if (destinations.replies) {
    cards.push({
      color: 'bg-categorical-orange/10 text-categorical-orange',
      cta: translate('replies.cta'),
      href: href(destinations.replies),
      icon: MessageCircleReply,
      id: 'replies',
      label: translate('replies.label'),
    });
  }

  if (destinations.live) {
    cards.push({
      color: 'bg-categorical-red/10 text-categorical-red',
      cta: translate('live.cta'),
      href: href(destinations.live),
      icon: Radio,
      id: 'live',
      label: translate('live.label'),
    });
  }

  cards.push({
    color: 'bg-categorical-blue/10 text-categorical-blue',
    cta: translate('winners.cta'),
    href: href(destinations.analytics),
    icon: ChartColumn,
    id: 'winners',
    label: translate('winners.label'),
  });

  return (
    <OverviewLayout
      label={translate('title', { platform: platformLabel })}
      actionsTitle={translate('actionsTitle')}
      // Create, Engage, Replies and Live open Agent, Messages or Automation.
      cards={cards.filter((card) => !card.href || isHrefAvailable(card.href))}
      header={
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <PlatformBadge platform={platform} />
            <p className="text-sm text-muted-foreground">
              {translate('accountsLabel')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {connections.map((connection) => {
              const health = getPlatformConnectionHealth(connection);
              const account =
                connection.handle ||
                connection.name ||
                connection.label ||
                translate('connection.unnamedAccount');

              return (
                <div
                  className="gen-glass flex items-center gap-2 rounded-lg px-3 py-2"
                  key={connection.credentialId}
                >
                  <span className="text-sm text-foreground">{account}</span>
                  <Badge variant={HEALTH_BADGE_VARIANT[health]}>
                    {health === 'needsReconnect'
                      ? translate('connection.healthNeedsReconnect')
                      : health === 'attention'
                        ? translate('connection.healthAttention')
                        : health === 'healthy'
                          ? translate('connection.healthHealthy')
                          : translate('connection.healthConnected')}
                  </Badge>
                </div>
              );
            })}
          </div>
        </div>
      }
    />
  );
}
