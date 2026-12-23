import { brandAvatarSrc } from '@data/brand-avatar';
import { creatorProfilePath } from '@genfeedai/contracts/constants';
import type { CreatorGalleryLayoutProps } from '@props/content/creator.props';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import ProfileSubscribe from '@web-components/profile/ProfileSubscribe';
import Link from 'next/link';

/**
 * The frame of a creator's posts or articles page: a breadcrumb back to the
 * profile, who it belongs to, and Subscribe. The page is the whole list of one
 * kind and nothing else: no paging and no switch to another kind, because the
 * profile is where the kinds meet.
 */
export default function CreatorGalleryLayout({
  brand,
  children,
  handle,
  kind,
  subtitle,
  title,
}: CreatorGalleryLayoutProps): React.ReactElement {
  const name = brand.label?.trim() || `@${handle}`;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-24 pt-12 sm:px-6">
      <nav
        aria-label="Breadcrumb"
        className="mb-6 flex items-center gap-1.5 text-sm text-foreground/60"
      >
        <Link
          className="hover:text-foreground"
          href={creatorProfilePath(handle)}
        >
          @{handle}
        </Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page" className="text-foreground/80">
          {kind}
        </span>
      </nav>
      <header className="mb-10 flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-3xl items-center gap-4">
          <BrandAvatar
            alt={`${name} logo`}
            name={name}
            size="xl"
            src={brandAvatarSrc(brand)}
          />
          <div>
            <h1 className="mb-1 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              {title}
            </h1>
            <p className="text-base text-foreground/70">{subtitle}</p>
          </div>
        </div>
        <ProfileSubscribe
          handle={handle}
          layout="compact"
          source="profile"
          sourceRef={brand.id}
        />
      </header>
      {children}
    </div>
  );
}
