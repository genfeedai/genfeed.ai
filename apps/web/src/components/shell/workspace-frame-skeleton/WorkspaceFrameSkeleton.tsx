import WorkspaceFrame from '@/components/shell/workspace-frame-skeleton/WorkspaceFrame';
import type { WorkspaceFrameSkeletonProps } from '@/props/layout/workspace-frame-skeleton.props';

/**
 * The protected app frame before the workspace is confirmed. Every route has
 * the same top bar and sidebar, so it reads nothing about the route or the
 * tenant and can paint with the first HTML. The page area stays empty: the
 * page brings its own blocks, and a second layout here would be replaced a
 * moment later.
 */
export default function WorkspaceFrameSkeleton({
  label,
}: WorkspaceFrameSkeletonProps) {
  return <WorkspaceFrame label={label} />;
}
