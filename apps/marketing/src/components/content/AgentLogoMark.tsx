import { cn } from '@genfeedai/helpers';
import Image from 'next/image';

/**
 * An agent's mark as a plain image.
 *
 * The OpenAI mark switches colour with the visitor's operating system theme,
 * not the page's, and the website is dark only, so on a light system it would
 * be black on black. It is forced to white here, once, for every page.
 */
export default function AgentLogoMark({
  className,
  logo,
}: {
  className?: string;
  logo: string;
}): React.ReactElement {
  return (
    <Image
      alt=""
      className={cn(
        'object-contain',
        logo.endsWith('/openai.svg') && 'brightness-0 invert',
        className,
      )}
      height={32}
      src={logo}
      unoptimized
      width={32}
    />
  );
}
