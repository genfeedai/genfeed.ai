'use client';

import SidebarToggleButton from '@/components/shell/topbar-leading/SidebarToggleButton';

type CollapsedSidebarToggleProps = {
  onClick: () => void;
};

/** A shell with neither a rail nor a top bar keeps a floating menu toggle. */
export default function CollapsedSidebarToggle({
  onClick,
}: CollapsedSidebarToggleProps) {
  return (
    <div
      className="fixed z-[60] hidden md:flex"
      style={{
        left: 'calc(var(--desktop-rail-width, 0px) + 0.75rem)',
        top: 'calc(var(--desktop-titlebar-height) + 0.5rem)',
      }}
    >
      <SidebarToggleButton isCollapsed onToggle={onClick} />
    </div>
  );
}
