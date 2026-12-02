'use client';

type PageHeaderProps = {
  onPrimaryElement: (element: HTMLElement | null) => void;
  onTitleElement: (element: HTMLElement | null) => void;
  onToolsElement: (element: HTMLElement | null) => void;
};

/**
 * The top of every page, from `md` up: the page's title with its main button
 * to the right, then one row for its search, Filters, views, date range and
 * Refresh. The page fills it through `SectionTopbar` (see
 * `page-header-slot.context`); it paints nothing for a page without a title.
 * When the page narrows (the side panel opens) the controls row stacks: the
 * search takes the full width and the controls sit under it.
 */
export default function PageHeader({
  onPrimaryElement,
  onTitleElement,
  onToolsElement,
}: PageHeaderProps) {
  return (
    <div
      className="@container sticky top-0 z-20 hidden shrink-0 bg-background px-5 pb-1 pt-5 sm:px-6 md:has-[[data-testid=page-header-title]]:block"
      data-testid="page-header"
    >
      <div className="flex min-h-9 items-center justify-between gap-4">
        <div className="min-w-0" ref={onTitleElement} />
        <div
          className="flex shrink-0 items-center gap-2"
          data-testid="page-header-primary"
          ref={onPrimaryElement}
        />
      </div>
      <div
        className="mt-3 flex items-center justify-between gap-x-3 gap-y-2 empty:mt-0 @max-[640px]:flex-col @max-[640px]:items-stretch"
        data-testid="page-header-tools"
        ref={onToolsElement}
      />
    </div>
  );
}
