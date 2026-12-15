'use client';

import { ButtonVariant, CardPadding } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePrefetchOnIntent } from '@hooks/navigation/use-prefetch-on-intent/use-prefetch-on-intent';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { StatusDot } from '@ui/primitives/status-dot';
import { Switch } from '@ui/primitives/switch';
import { ArrowLeft, Settings } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';

interface ConfigItem {
  label: string;
  value: string;
}

interface BotToggleProps {
  /**
   * Bot display name
   */
  title: string;
  /**
   * Bot description shown below the title
   */
  description: string;
  /**
   * Icon component to display
   */
  icon: ReactNode;
  /**
   * Background color class for icon container (e.g., 'bg-[#9146FF]/20')
   */
  iconBgColor: string;
  /**
   * Path to the workflow editor for this bot
   */
  editorPath: string;
  /**
   * Status message when bot is enabled
   */
  enabledMessage?: string;
  /**
   * Status message when bot is disabled
   */
  disabledMessage?: string;
  /**
   * Configuration items to display
   */
  configItems: ConfigItem[];
}

/**
 * Reusable bot toggle component
 * Consolidates TwitchChatBot, YouTubeChatBot, and TwitterReplyBot
 */
export default function BotToggle({
  title,
  description,
  icon,
  iconBgColor,
  editorPath,
  enabledMessage = 'Bot is active and responding to messages',
  disabledMessage = 'Bot is currently disabled',
  configItems,
}: BotToggleProps): React.JSX.Element {
  const translate = useTranslations('common.automation.workflows.bot');
  const { push } = useRouter();
  const getIntentProps = usePrefetchOnIntent();
  const { href } = useOrgUrl();
  const [isEnabled, setIsEnabled] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  async function handleToggle(): Promise<void> {
    setIsLoading(true);
    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 500));
    setIsEnabled(!isEnabled);
    setIsLoading(false);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link
          href={href(APP_ROUTES.AUTOMATION.OVERVIEW)}
          aria-label={translate('backToAutomation')}
          className="p-2 hover:bg-muted transition-colors"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <div className="flex items-center gap-3">
          <div className={cn('p-3', iconBgColor)}>{icon}</div>
          <div>
            <h2 className="text-2xl font-semibold">{title}</h2>
            <p className="text-muted-foreground">{description}</p>
          </div>
        </div>
      </div>

      <Card padding={CardPadding.XL}>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Bot Status</h2>
            <p className="text-sm text-muted-foreground">
              {isEnabled ? enabledMessage : disabledMessage}
            </p>
          </div>

          <Switch
            checked={isEnabled}
            isDisabled={isLoading}
            onCheckedChange={handleToggle}
            size="md"
          />
        </div>

        {/* ui-guard-allow:notice-tone-box -- bot status panel tinted by on/off state, not a notice */}
        <div
          className={cn('mt-4 p-4', isEnabled ? 'bg-success/10' : 'bg-muted')}
        >
          <div className="flex items-center gap-2">
            <StatusDot tone={isEnabled ? 'success' : 'muted'} />
            <InlineMessage
              as="span"
              role="none"
              tone={isEnabled ? 'success' : 'muted'}
            >
              {isEnabled ? 'Online' : 'Offline'}
            </InlineMessage>
          </div>
        </div>
      </Card>

      <Card padding={CardPadding.XL}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Configuration</h2>
          <Link
            href={href(editorPath)}
            className="flex items-center gap-2 text-sm text-primary hover:underline"
          >
            <Settings className="size-4" />
            Advanced Settings
          </Link>
        </div>

        <div className="space-y-4">
          {configItems.map((item, index) => (
            <div
              key={item.label}
              className={cn(
                'flex items-center justify-between py-2',
                index < configItems.length - 1 && 'border-b border-border',
              )}
            >
              <span className="text-sm">{item.label}</span>
              <span className="text-sm text-muted-foreground">
                {item.value}
              </span>
            </div>
          ))}
        </div>
      </Card>

      <div className="flex justify-end">
        <Button
          variant={ButtonVariant.SECONDARY}
          onClick={() => push(href(editorPath))}
          {...getIntentProps(href(editorPath))}
        >
          View Workflow
        </Button>
      </div>
    </div>
  );
}
