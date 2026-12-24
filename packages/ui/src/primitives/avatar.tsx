'use client';

import { cn, getInitials } from '@genfeedai/helpers';
import * as AvatarPrimitive from '@radix-ui/react-avatar';
import type { VariantProps } from 'class-variance-authority';
import type {
  ComponentPropsWithRef,
  ImgHTMLAttributes,
  ReactNode,
} from 'react';
import {
  avatarBadgeFrameVariants,
  avatarBadgeVariants,
  avatarVariants,
} from './avatar.variants';

export interface AvatarProps
  extends ComponentPropsWithRef<typeof AvatarPrimitive.Root>,
    VariantProps<typeof avatarVariants> {
  /** Picture URL. When it is missing or fails to load, the fallback shows. */
  src?: string | null;
  /** Who or what this is. Initials come from it when there is no picture. */
  name?: string | null;
  /** Alt text for the picture. Leave empty when the name is written beside it. */
  alt?: string;
  /** Replaces the initials, for an icon or a platform logo. */
  fallback?: ReactNode;
  /** Small mark on the bottom-right corner, such as a platform badge. */
  badge?: ReactNode;
  /** Drawn over the picture and clipped to the frame, such as edit actions. */
  children?: ReactNode;
  /**
   * Draws the hairline border on the frame instead of on the picture, so a
   * picture and its initials fallback wear the same border. `BrandAvatar`
   * sets it; people and account avatars leave it off.
   */
  isFramed?: boolean;
  referrerPolicy?: ImgHTMLAttributes<HTMLImageElement>['referrerPolicy'];
  onLoadingStatusChange?: (
    status: 'idle' | 'loading' | 'loaded' | 'error',
  ) => void;
}

const FALLBACK_CLASS_NAME = 'flex size-full items-center justify-center';

function Avatar({
  alt = '',
  badge,
  children,
  className,
  fallback,
  isFramed = false,
  name,
  onLoadingStatusChange,
  ref,
  referrerPolicy,
  shape,
  size,
  src,
  ...props
}: AvatarProps) {
  const fallbackContent = fallback ?? getInitials(name);
  const avatar = (
    <AvatarPrimitive.Root
      ref={ref}
      className={cn(
        avatarVariants({ shape, size }),
        isFramed && 'outline-media',
        !badge && className,
      )}
      data-shape={shape ?? 'circle'}
      data-size={size ?? 'lg'}
      {...props}
    >
      {src ? (
        <>
          <AvatarPrimitive.Image
            alt={alt}
            className={cn(
              'aspect-square size-full object-cover',
              !isFramed && 'outline-media',
            )}
            onLoadingStatusChange={onLoadingStatusChange}
            referrerPolicy={referrerPolicy}
            src={src}
          />
          <AvatarPrimitive.Fallback className={FALLBACK_CLASS_NAME}>
            {fallbackContent}
          </AvatarPrimitive.Fallback>
        </>
      ) : (
        // Not the primitive: it remembers a picture that loaded before and
        // would stay hidden after that picture is gone.
        <span className={FALLBACK_CLASS_NAME}>{fallbackContent}</span>
      )}
      {children}
    </AvatarPrimitive.Root>
  );

  if (!badge) {
    return avatar;
  }

  return (
    <span className={cn(avatarBadgeFrameVariants({ shape, size }), className)}>
      {avatar}
      <span className={avatarBadgeVariants({ size })} data-slot="avatar-badge">
        {badge}
      </span>
    </span>
  );
}
Avatar.displayName = AvatarPrimitive.Root.displayName;

export { Avatar };
