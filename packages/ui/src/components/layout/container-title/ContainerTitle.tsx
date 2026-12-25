'use client';

import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import type { ContainerTitleProps } from '@genfeedai/props/layout/container-title.props';
import CardIcon from '@ui/card/icon/CardIcon';

export default function ContainerTitle({
  title,
  icon,
  titleVisibility = 'visible',
}: ContainerTitleProps) {
  const { hasCanonicalBreadcrumb } = useSidebarNavigation();
  if (titleVisibility === 'sr-only' || hasCanonicalBreadcrumb) {
    return <h1 className="sr-only">{title}</h1>;
  }

  const titleContent = (
    <h1 className="text-base font-semibold tracking-normal text-foreground">
      {title}
    </h1>
  );

  if (!icon) {
    return <div>{titleContent}</div>;
  }

  return (
    <div className="flex items-center gap-2">
      <CardIcon
        icon={icon}
        className="text-foreground/60"
        iconClassName="size-3.5"
      />
      <div className="min-w-0">{titleContent}</div>
    </div>
  );
}
