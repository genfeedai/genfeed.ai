import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import type { ReactNode } from 'react';

export interface SectionHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Small uppercase label above the title. */
  eyebrow?: ReactNode;
  extra?: ReactNode;
  className?: string;
}

export default function SectionHeader({
  className,
  description,
  eyebrow,
  extra,
  title,
}: SectionHeaderProps) {
  return (
    <div className={cn('mb-16 text-center', className)}>
      {eyebrow ? (
        <Text as="p" className="mb-4" variant="eyebrow" color="gray-800">
          {eyebrow}
        </Text>
      ) : null}
      <Heading as="h2" className="mb-6" size="section">
        {title}
      </Heading>
      {description ? (
        <Text as="p" className="mx-auto max-w-2xl" variant="lede">
          {description}
        </Text>
      ) : null}
      {extra ? <div className="mt-4">{extra}</div> : null}
    </div>
  );
}
