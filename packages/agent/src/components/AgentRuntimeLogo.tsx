import type { AgentRuntimeOption } from '@genfeedai/agent/models/agent-runtime.model';
import type { IconType } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { GenfeedIcon } from '@genfeedai/helpers/ui/icons/brands/genfeed-icon';
import { AntigravityIcon } from '@genfeedai/helpers/ui/icons/brands/lazy-raster-brand-icons';
import {
  ClaudeIcon,
  OpenAiProviderIcon,
  OpenCodeIcon,
  OpenRouterIcon,
  ReplicateIcon,
} from '@genfeedai/helpers/ui/icons/brands/model-provider-icons';
import type { ReactElement } from 'react';

type RuntimeProvider = NonNullable<AgentRuntimeOption['provider']>;

const RUNTIME_ICONS: Record<RuntimeProvider, IconType> = {
  antigravity: AntigravityIcon,
  claude: ClaudeIcon,
  codex: OpenAiProviderIcon,
  genfeed: GenfeedIcon,
  opencode: OpenCodeIcon,
  openrouter: OpenRouterIcon,
  replicate: ReplicateIcon,
};

interface AgentRuntimeLogoProps {
  className?: string;
  provider: RuntimeProvider | undefined;
}

/** The official mark of what runs a conversation. The label beside it names it. */
export function AgentRuntimeLogo({
  className,
  provider = 'genfeed',
}: AgentRuntimeLogoProps): ReactElement {
  const Icon = RUNTIME_ICONS[provider];
  return (
    <Icon
      className={cn('size-4 shrink-0', className)}
      data-runtime-logo={provider}
    />
  );
}
