'use client';

import { getInitials } from '@genfeedai/helpers';
import { Avatar, type AvatarProps } from './avatar';

export type BrandAvatarSize = Exclude<NonNullable<AvatarProps['size']>, 'fill'>;

export interface BrandAvatarProps
  extends Omit<AvatarProps, 'fallback' | 'isFramed' | 'shape' | 'size'> {
  size?: BrandAvatarSize;
}

const HUE_STEPS = 360;
const HASH_MULTIPLIER = 31;

/** One hue per name, so the same brand always gets the same tile. */
function hueOf(name: string): number {
  let hue = 0;
  for (const character of name) {
    hue = (hue * HASH_MULTIPLIER + character.charCodeAt(0)) % HUE_STEPS;
  }
  return hue;
}

/**
 * Initials on a soft tint of the name's hue. The text mixes the hue into the
 * theme's foreground, so it is darker in light mode and lighter in dark mode
 * without a per-theme override.
 */
function NameTile({ name }: { name?: string | null }) {
  const hue = hueOf(name ?? '');

  return (
    <span
      className="flex size-full items-center justify-center"
      style={{
        backgroundColor: `hsl(${hue} 60% 45% / 0.22)`,
        color: `color-mix(in oklab, hsl(${hue} 75% 50%) 60%, var(--color-foreground))`,
      }}
    >
      {getInitials(name)}
    </span>
  );
}

/**
 * A brand's logo tile. One frame everywhere a brand is shown (switchers,
 * lists, the brand profile, the public profile): square corners from the size
 * scale, and the same hairline border whether the tile shows the logo or the
 * initials fallback. Without a logo the tile shows the initials on a tint of
 * the name's hue, so rows of logo-less brands and organizations stay apart.
 * Call sites pick `size`; they never restyle the frame.
 */
function BrandAvatar({ name, size = 'lg', ...props }: BrandAvatarProps) {
  return (
    <Avatar
      {...props}
      fallback={<NameTile name={name} />}
      isFramed
      name={name}
      shape="square"
      size={size}
    />
  );
}
BrandAvatar.displayName = 'BrandAvatar';

export { BrandAvatar };
