import type { CommunitySectionLayoutProps } from '@props/content/creator.props';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import CommunityNav from '@web-components/creator/CommunityNav';
import HomeFooter from '@web-components/home/_footer';

/** One community section page: its heading, the sub-nav, then its listing. */
export default function CommunitySectionLayout({
  active,
  actions,
  children,
  description,
  title,
}: CommunitySectionLayoutProps): React.ReactElement {
  return (
    <>
      <div className="mx-auto w-full max-w-7xl px-4 pb-24 pt-12 sm:px-6">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-3xl">
            <Heading as="h1" className="mb-3" size="section">
              {title}
            </Heading>
            <Text as="p" variant="lede">
              {description}
            </Text>
          </div>
          {actions}
        </header>
        <CommunityNav active={active} />
        {children}
      </div>
      <HomeFooter />
    </>
  );
}
