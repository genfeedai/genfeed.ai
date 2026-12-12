'use client';

import { ButtonVariant, DesktopOs } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { NeuralGridItem } from '@web-components/content/NeuralGrid';
import { Apple } from 'lucide-react';
import { useSyncExternalStore } from 'react';

const MAC_USER_AGENT = /Macintosh|Mac OS X/i;
const WINDOWS_USER_AGENT = /Windows/i;
/** Checked before the macOS pattern: iOS Safari sends "like Mac OS X". */
const MOBILE_USER_AGENT = /Android|CrOS|iPad|iPhone|iPod/i;

export interface ClientNavigatorLike {
  userAgent?: string;
  userAgentData?: { platform?: string };
}

const noopSubscribe = () => () => undefined;

/**
 * Client-side progressive OS detection so `/desktop` stays statically cached
 * without reading request headers. Mirrors the platform-hint-first precedence
 * and falls back to `DesktopOs.OTHER` on unknown or mobile platforms.
 */
export function detectClientDesktopOs(
  nav: ClientNavigatorLike | undefined = typeof navigator !== 'undefined'
    ? (navigator as ClientNavigatorLike)
    : undefined,
): DesktopOs {
  if (!nav) {
    return DesktopOs.OTHER;
  }

  const platformHint = nav.userAgentData?.platform?.trim().toLowerCase();

  if (platformHint) {
    if (platformHint === 'macos') {
      return DesktopOs.MAC_OS;
    }

    if (platformHint === 'windows') {
      return DesktopOs.WINDOWS;
    }

    return DesktopOs.OTHER;
  }

  const userAgent = nav.userAgent ?? '';

  if (MOBILE_USER_AGENT.test(userAgent)) {
    return DesktopOs.OTHER;
  }

  if (MAC_USER_AGENT.test(userAgent)) {
    return DesktopOs.MAC_OS;
  }

  if (WINDOWS_USER_AGENT.test(userAgent)) {
    return DesktopOs.WINDOWS;
  }

  return DesktopOs.OTHER;
}

interface DesktopMacDownloadCardProps {
  /** Optional override for tests; omitted in production so the route stays static. */
  detectedOs?: DesktopOs;
  downloadUrl: string;
  fileSize: string | null;
  requirement: string;
}

export default function DesktopMacDownloadCard({
  detectedOs,
  downloadUrl,
  fileSize,
  requirement,
}: DesktopMacDownloadCardProps) {
  const clientOs = useSyncExternalStore(
    noopSubscribe,
    () => detectClientDesktopOs(),
    () => DesktopOs.OTHER,
  );
  const activeOs = detectedOs ?? clientOs;

  return (
    <NeuralGridItem
      icon={Apple}
      title="macOS"
      padding="lg"
      className={cn(activeOs === DesktopOs.MAC_OS && 'bg-card')}
    >
      <Text as="p" className="mt-2" color="muted" size="sm">
        {requirement}
      </Text>

      <div className="mt-6">
        <Button asChild variant={ButtonVariant.SECONDARY}>
          {/* Direct release-asset link: one hop, real filename. */}
          <a href={downloadUrl}>
            <MetaLine
              isInline
              items={['Download .dmg', fileSize ? fileSize : null]}
            />
          </a>
        </Button>
      </div>

      {/*
        The cask is pushed to the tap by the same release job that
        publishes the disk image, so it only exists once a build does.
      */}
      <Text as="p" className="mt-4" color="muted" size="xs">
        Prefer Homebrew?{' '}
        <span className="font-mono text-foreground">
          brew install --cask genfeedai/tap/genfeed
        </span>
      </Text>
    </NeuralGridItem>
  );
}
