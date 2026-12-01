import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { useId } from 'react';
import type { PlatformSettingsGroupProps } from '@/features/admin/props/platform-settings.props';

/**
 * A titled stack of fields inside one platform settings tab. The title names
 * the region, so the fields inside keep short labels ("Mode", "Min
 * confidence") without losing their context. The page flows its groups into
 * columns, so a group stays whole and carries its own space below it.
 */
export default function PlatformSettingsGroup({
  children,
  description,
  title,
}: PlatformSettingsGroupProps) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className="flex break-inside-avoid flex-col gap-4 pb-8"
    >
      {title || description ? (
        <div className="flex flex-col gap-1">
          {title ? (
            <Heading id={titleId} size="sm">
              {title}
            </Heading>
          ) : null}
          {description ? (
            <Text as="p" color="muted" size="sm">
              {description}
            </Text>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
