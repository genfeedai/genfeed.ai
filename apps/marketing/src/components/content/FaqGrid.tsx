import { cn } from '@helpers/formatting/cn/cn.util';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';

export interface FaqItem {
  question: string;
  answer: string;
}

export interface FaqGridProps {
  items: FaqItem[];
  className?: string;
}

/** FAQ cells in a two-column frame. */
export default function FaqGrid({ className, items }: FaqGridProps) {
  return (
    <GridFrame>
      <GridFrameRow className={cn('md:grid-cols-2', className)} columns={2}>
        {items.map((item) => (
          <GridFrameCell className="sm:p-10" isInteractive key={item.question}>
            <Heading as="h3" className="mb-3" size="lg">
              {item.question}
            </Heading>
            <Text as="p" className="leading-relaxed" color="muted" size="sm">
              {item.answer}
            </Text>
          </GridFrameCell>
        ))}
      </GridFrameRow>
    </GridFrame>
  );
}
