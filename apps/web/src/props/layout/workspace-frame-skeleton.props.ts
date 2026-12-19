export interface WorkspaceFrameSkeletonProps {
  /** Announced to assistive technology while the workspace loads. */
  label: string;
}

export type WorkspaceFrameProps = WorkspaceFrameSkeletonProps;

export interface WorkspacePagePendingProps {
  /**
   * Announced to assistive technology. Omit when the placeholder sits inside a
   * frame that already announces the load, so it is not read twice.
   */
  label?: string;
}
