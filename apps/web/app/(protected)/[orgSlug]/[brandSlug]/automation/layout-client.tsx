'use client';

import type { LayoutProps } from '@props/layout/layout.props';
import { usePathname } from 'next/navigation';
import { WorkflowRunContextPanel } from '@/features/workflows/workspace/WorkflowRunContextPanel';
import { resolveWorkflowSurfaceRoute } from '@/features/workflows/workspace/workflow-surface-routing';

export default function AutomationLayout({ children }: LayoutProps) {
  const pathname = usePathname();
  const { isGraphCanvas } = resolveWorkflowSurfaceRoute(
    pathname,
    new URLSearchParams(),
  );

  return (
    <>
      {/* The editor picks its own sidebar selection, and the sidebar holds one. */}
      {isGraphCanvas ? null : <WorkflowRunContextPanel />}
      {children}
    </>
  );
}
