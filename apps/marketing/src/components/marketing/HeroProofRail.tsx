import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Text } from '@ui/typography/text';
import type { ReactNode } from 'react';

export interface HeroProofRailItem {
  label: string;
  value: ReactNode;
}

export interface HeroProofRailProps {
  className?: string;
  items: HeroProofRailItem[];
  title?: ReactNode;
}

export default function HeroProofRail({
  className,
  items,
  title = 'Proof',
}: HeroProofRailProps): React.ReactElement {
  return (
    <aside
      className={cn(
        'border-t border-border pt-5 sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0',
        className,
      )}
    >
      <Text as="p" variant="eyebrow" color="gray-800">
        {title}
      </Text>
      <div className="mt-4 space-y-4">
        {items.map((item) => (
          <div key={item.label} className="space-y-1">
            <Text as="p" color="muted" variant="eyebrow">
              {item.label}
            </Text>
            <Text as="div" className="leading-relaxed" size="sm">
              {item.value}
            </Text>
          </div>
        ))}
      </div>
    </aside>
  );
}
