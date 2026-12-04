'use client';

import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { useSearchParams } from 'next/navigation';
import { type ComponentProps, useMemo } from 'react';
import {
  pickOperatorTaskContextSearchParams,
  withTaskContextHref,
} from '@/lib/navigation/operator-shell';
import AppProtectedLayoutSidebar from './AppProtectedLayoutSidebar';

type TaskContextProtectedSidebarProps = ComponentProps<
  typeof AppProtectedLayoutSidebar
>;

function applyTaskContext(
  items: MenuItemConfig[],
  taskContextSearchParams: URLSearchParams,
): MenuItemConfig[] {
  return items.map(
    (item): MenuItemConfig => ({
      ...item,
      href: withTaskContextHref(item.href, taskContextSearchParams),
    }),
  );
}

/**
 * Isolates the `useSearchParams()` subscription to the sidebar leaf so page
 * filter query-string changes never re-render the protected shell root or its
 * children. When no operator task-context query keys are present, the memoized
 * menu arrays pass straight through untouched.
 */
export default function TaskContextProtectedSidebar(
  props: TaskContextProtectedSidebarProps,
) {
  const searchParams = useSearchParams();
  const taskContextQueryString = pickOperatorTaskContextSearchParams(
    new URLSearchParams(searchParams?.toString() ?? ''),
  ).toString();

  const taskContextSearchParams = useMemo(
    () =>
      taskContextQueryString
        ? new URLSearchParams(taskContextQueryString)
        : null,
    [taskContextQueryString],
  );

  const scopedProps = useMemo(() => {
    if (!taskContextSearchParams) {
      return props;
    }

    return {
      ...props,
      adminMenuItems: applyTaskContext(
        props.adminMenuItems,
        taskContextSearchParams,
      ),
      analyticsMenuItems: applyTaskContext(
        props.analyticsMenuItems,
        taskContextSearchParams,
      ),
      automationMenuItems: applyTaskContext(
        props.automationMenuItems,
        taskContextSearchParams,
      ),
      connectorsMenuItems: props.connectorsMenuItems
        ? applyTaskContext(props.connectorsMenuItems, taskContextSearchParams)
        : undefined,
      discoveryMenuItems: applyTaskContext(
        props.discoveryMenuItems,
        taskContextSearchParams,
      ),
      libraryMenuItems: applyTaskContext(
        props.libraryMenuItems,
        taskContextSearchParams,
      ),
      menuItems: applyTaskContext(props.menuItems, taskContextSearchParams),
      orgMenuItems: applyTaskContext(
        props.orgMenuItems,
        taskContextSearchParams,
      ),
      publishingMenuItems: applyTaskContext(
        props.publishingMenuItems,
        taskContextSearchParams,
      ),
      secondaryMenuItems: applyTaskContext(
        props.secondaryMenuItems,
        taskContextSearchParams,
      ),
      settingsMenuItems: applyTaskContext(
        props.settingsMenuItems,
        taskContextSearchParams,
      ),
      studioMenuItems: applyTaskContext(
        props.studioMenuItems,
        taskContextSearchParams,
      ),
    };
  }, [props, taskContextSearchParams]);

  return <AppProtectedLayoutSidebar {...scopedProps} />;
}
