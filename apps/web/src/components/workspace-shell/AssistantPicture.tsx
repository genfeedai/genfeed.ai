import { useThemeLogo } from '@genfeedai/hooks/ui/use-theme-logo/use-theme-logo';
import { Avatar } from '@ui/primitives/avatar';
import Image from 'next/image';

/** The assistant's picture: the app's own mark, sized like a thread's picture. */
export default function AssistantPicture() {
  const logoUrl = useThemeLogo();

  return (
    <Avatar
      aria-hidden="true"
      fallback={
        // Empty until the client knows the theme.
        logoUrl ? (
          <Image
            alt=""
            className="size-8 object-contain dark:invert"
            height={32}
            src={logoUrl}
            width={32}
          />
        ) : null
      }
      shape="square"
      size="xl"
    />
  );
}
