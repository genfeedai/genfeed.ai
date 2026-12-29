import { useThemeLogo } from '@genfeedai/hooks/ui/use-theme-logo/use-theme-logo';
import { Avatar } from '@ui/primitives/avatar';
import Image from 'next/image';

/** The assistant's picture: the app's own mark, sized like a thread's picture. */
export default function AssistantPicture({
  isCompact = false,
}: {
  isCompact?: boolean;
}) {
  const logoUrl = useThemeLogo();

  return (
    <Avatar
      aria-hidden="true"
      fallback={
        // Empty until the client knows the theme.
        logoUrl ? (
          <Image
            alt=""
            className={
              isCompact
                ? 'size-4 object-contain dark:invert'
                : 'size-8 object-contain dark:invert'
            }
            height={32}
            src={logoUrl}
            width={32}
          />
        ) : null
      }
      shape="square"
      size={isCompact ? 'sm' : 'xl'}
    />
  );
}
