'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ButtonRefreshProps } from '@genfeedai/props/ui/forms/button.props';
import { Button } from '@ui/primitives/button';
import {
  SHELL_ICON_BUTTON_CLASS,
  SHELL_ICON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import { RefreshCw } from 'lucide-react';

// The `genfeed-loader-` prefix opts the spokes out of the product motion
// policy (packages/styles/motion-policy.css); any other class name has its
// animation collapsed to 0.01ms and the spinner reads as frozen.
const SPOKE_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];
const SPINNER_STYLES = `
  .genfeed-loader-refresh-spoke {
    animation: genfeed-loader-refresh-fade 1s linear infinite;
  }

  @keyframes genfeed-loader-refresh-fade {
    0%, 100% { opacity: 1; }
    80% { opacity: 0.2; }
  }

  @media (prefers-reduced-motion: reduce) {
    .genfeed-loader-refresh-spoke { animation: none; opacity: 0.65; }
  }
`;

/** The refresh glyph's busy state, for a refresh control that is not a ButtonRefresh (a table row action). */
export function RefreshSpinner() {
  return (
    <>
      {/* Hoisted to <head>: an in-place <style> breaks hydration (#6601). */}
      <style href="genfeed-refresh-spinner" precedence="genfeed-component">
        {SPINNER_STYLES}
      </style>
      <svg
        aria-hidden="true"
        className={SHELL_ICON_CLASS}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2"
        viewBox="0 0 24 24"
      >
        {SPOKE_ANGLES.map((angle, index) => (
          <line
            key={angle}
            className="genfeed-loader-refresh-spoke"
            style={{ animationDelay: `${index * 0.125 - 1}s` }}
            transform={`rotate(${angle} 12 12)`}
            x1="12"
            x2="12"
            y1="2"
            y2="6"
          />
        ))}
      </svg>
    </>
  );
}

export default function ButtonRefresh({
  onClick,
  isRefreshing = false,
  isDisabled = false,
  label = 'Refresh',
  className = '',
  variant = ButtonVariant.GHOST,
}: ButtonRefreshProps) {
  return (
    <Button
      onClick={onClick}
      variant={variant}
      size={ButtonSize.ICON}
      ariaLabel={label}
      aria-busy={isRefreshing}
      className={cn(SHELL_ICON_BUTTON_CLASS, className)}
      isDisabled={isDisabled}
      tooltip={label}
      withWrapper={false}
      icon={
        isRefreshing ? (
          <RefreshSpinner />
        ) : (
          <RefreshCw className={SHELL_ICON_CLASS} aria-hidden="true" />
        )
      }
    />
  );
}
