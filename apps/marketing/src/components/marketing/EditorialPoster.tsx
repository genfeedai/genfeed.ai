import { CardGap, CardPadding } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import type { ReactNode } from 'react';

const EMPTY_ARRAY: never[] = [];

export interface EditorialPosterItem {
  label: string;
  value: ReactNode;
}

export interface EditorialPosterProps {
  className?: string;
  detail?: ReactNode;
  eyebrow?: ReactNode;
  footer?: ReactNode;
  items?: EditorialPosterItem[];
  subtitle?: ReactNode;
  testId?: string;
  title: ReactNode;
}

export default function EditorialPoster({
  className,
  detail,
  eyebrow,
  footer,
  items = EMPTY_ARRAY,
  subtitle,
  testId,
  title,
}: EditorialPosterProps): React.ReactElement {
  return (
    <Card
      as="article"
      padding={CardPadding.XL}
      gap={CardGap.NONE}
      className={cn('relative overflow-hidden', className)}
      data-testid={testId}
    >
      <div className="relative flex min-h-[420px] flex-col justify-between gap-10">
        <div className="space-y-5">
          {eyebrow ? (
            <Text as="div" variant="eyebrow" color="gray-800">
              {eyebrow}
            </Text>
          ) : null}

          <div className="max-w-2xl space-y-4">
            <Heading as="h2" size="section">
              {title}
            </Heading>

            {subtitle ? (
              <Text
                as="p"
                className="max-w-xl leading-6"
                color="muted"
                size="sm"
                weight="medium"
              >
                {subtitle}
              </Text>
            ) : null}

            {detail ? (
              <Text as="p" className="max-w-xl" variant="lede">
                {detail}
              </Text>
            ) : null}
          </div>
        </div>

        <div className="space-y-5">
          {items.length > 0 ? (
            <div className="grid gap-3 border-t border-border pt-5 sm:grid-cols-2">
              {items.map((item) => (
                <div key={item.label} className="space-y-1">
                  <Text as="p" variant="eyebrow" color="gray-800">
                    {item.label}
                  </Text>
                  <Text
                    as="div"
                    className="sm:text-base"
                    size="sm"
                    weight="medium"
                  >
                    {item.value}
                  </Text>
                </div>
              ))}
            </div>
          ) : null}

          {footer ? (
            <Text
              as="div"
              className="flex items-center justify-between gap-3 border-t border-border pt-4"
              variant="eyebrow"
              color="gray-800"
            >
              {footer}
            </Text>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
