import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useThemeLogo } from '@genfeedai/hooks/ui/use-theme-logo/use-theme-logo';
import Image from 'next/image';

/** The assistant's icon in the sidebar: the app's own mark. */
export default function AssistantIcon({ className }: { className?: string }) {
  const logoUrl = useThemeLogo();

  // Holds its place until the client knows the theme.
  return logoUrl ? (
    <Image
      alt=""
      aria-hidden="true"
      className={cn('object-contain dark:invert', className)}
      height={16}
      src={logoUrl}
      width={16}
    />
  ) : (
    <span aria-hidden="true" className={className} />
  );
}
