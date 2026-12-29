import { EnvironmentService } from '@services/core/environment.service';
import { Avatar } from '@ui/primitives/avatar';
import { BrandAvatar, type BrandAvatarSize } from '@ui/primitives/brand-avatar';
import Image from 'next/image';

/**
 * Who published an article. Genfeed's own articles always show the vector mark,
 * which follows the theme; every other brand shows the logo it uploaded.
 */
export default function ArticlePublisherAvatar({
  isGenfeed,
  logoUrl,
  name,
  size,
}: {
  isGenfeed: boolean;
  logoUrl?: string | null;
  name: string;
  size: BrandAvatarSize;
}): React.ReactElement {
  const alt = `${name} logo`;

  if (!isGenfeed) {
    return <BrandAvatar alt={alt} name={name} size={size} src={logoUrl} />;
  }

  return (
    <Avatar
      fallback={
        <span className="flex size-full items-center justify-center bg-background">
          <Image
            alt={alt}
            className="size-3/5 object-contain dark:invert"
            height={32}
            src={EnvironmentService.logoURL}
            width={32}
          />
        </span>
      }
      isFramed
      name={name}
      shape="square"
      size={size}
    />
  );
}
