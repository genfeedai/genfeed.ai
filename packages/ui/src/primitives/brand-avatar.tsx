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
 * Initials on a soft tint of the name's hue. The text takes a darker shade in
 * light mode and a lighter one in dark mode, so it reads on both.
 */
function TintedInitials({ name }: { name?: string | null }) {
  const hue = hueOf(name ?? '');

  return (
    <span
      className="flex size-full items-center justify-center text-(--avatar-ink-light) dark:text-(--avatar-ink-dark)"
      style={
        {
          '--avatar-ink-dark': `hsl(${hue} 80% 70%)`,
          '--avatar-ink-light': `hsl(${hue} 65% 32%)`,
          backgroundColor: `hsl(${hue} 60% 45% / 0.22)`,
        } as React.CSSProperties
      }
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
      fallback={<TintedInitials name={name} />}
      isFramed
      name={name}
      shape="square"
      size={size}
    />
  );
}
BrandAvatar.displayName = 'BrandAvatar';

export { BrandAvatar };
