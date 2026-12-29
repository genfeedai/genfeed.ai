import { Text } from '@ui/typography/text';
import { useId } from 'react';
import type { AdMultiplierSectionProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

export default function AdMultiplierSection({
  children,
  title,
}: AdMultiplierSectionProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <Text as="h3" className="text-sm font-medium" id={titleId}>
        {title}
      </Text>
      {children}
    </section>
  );
}
