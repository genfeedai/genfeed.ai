/**
 * The grid every public reading page sits on, an article or a post: one
 * reading column, with the chapters and the sign-up card parked in a rail on
 * its left on wide screens. One component, so a post and an article cannot
 * drift apart.
 *
 * `header` (breadcrumb, title, byline, cover) and `children` (body and footer)
 * share the reading column's edges. The rail spans both and starts level with
 * the title, so its sticky content stays beside the body while it scrolls.
 */
export default function ContentPageLayout({
  aside,
  children,
  header,
}: {
  /** The rail beside the reading column; hidden below the `lg` breakpoint. */
  aside: React.ReactNode;
  children: React.ReactNode;
  header: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-h-screen flex-col px-4 pb-16 pt-10">
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-x-16 lg:grid-cols-[13rem_minmax(0,44rem)] lg:justify-center">
        <div className="min-w-0 lg:col-start-2">{header}</div>
        <div className="min-w-0 space-y-12 lg:col-start-2">{children}</div>
        <aside className="hidden lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:block">
          {/* Public topbar is h-20; top-24 keeps a 1rem gap, matching heading scroll-mt-24. */}
          <div className="space-y-8 lg:sticky lg:top-24 lg:mt-[3.25rem] lg:self-start">
            {aside}
          </div>
        </aside>
      </div>
    </div>
  );
}
