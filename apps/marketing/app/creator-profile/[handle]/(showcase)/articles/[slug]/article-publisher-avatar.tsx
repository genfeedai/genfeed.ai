import { EnvironmentService } from '@services/core/environment.service';
import { Avatar } from '@ui/primitives/avatar';
import { BrandAvatar, type BrandAvatarSize } from '@ui/primitives/brand-avatar';
import Image from 'next/image';

/**
 * Who published an article. Genfeed's own articles show the vector mark, which
 * follows the theme and is in the served HTML; every other brand shows its logo.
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

  if (logoUrl || !isGenfeed) {
    return <BrandAvatar alt={alt} name={name} size={size} src={logoUrl} />;
  }

  return (
    <Avatar
      fallback={
        <Image
          alt={alt}
          className="size-1/2 object-contain dark:invert"
          height={32}
          src={EnvironmentService.logoURL}
          width={32}
        />
      }
      isFramed
      name={name}
      shape="square"
      size={size}
    />
  );
}
