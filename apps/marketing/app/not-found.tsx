import { metadata as metadataHelper } from '@helpers/media/metadata/metadata.helper';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import PageLayout from '@web-components/PageLayout';
import Link from 'next/link';

const { name, description, url, cards } = metadataHelper;

export const metadata = {
  description,
  metadataBase: new URL('https://cdn.genfeed.ai'),
  openGraph: {
    description,
    images: {
      alt: 'Genfeed.ai',
      height: 836,
      type: 'image/jpeg',
      url: cards.default,
      width: 1600,
    },
    siteName: name,
    title: `Page Not Found - ${name}`,
    type: 'website',
    url,
  },
  title: `Page Not Found - ${name}`,
};

const RECOVERY_LINKS = [
  {
    description:
      'Browse every public product, use case, integration, and article.',
    href: '/sitemap.xml',
    label: 'Sitemap',
  },
  {
    description: 'Read the compact machine-oriented index and discovery links.',
    href: '/llms.txt',
    label: 'LLM index',
  },
  {
    description: 'Open product, API, authentication, and MCP documentation.',
    href: 'https://docs.genfeed.ai',
    label: 'Documentation',
  },
] as const;

export default function NotFound() {
  return (
    <PageLayout
      compact
      title="Page not found"
      description="The requested Genfeed route does not exist. Use one of these canonical discovery paths to recover."
    >
      <section className="mx-auto w-full max-w-4xl px-6 pb-10">
        <GridFrame>
          <GridFrameRow as="ul" columns={3}>
            {RECOVERY_LINKS.map((link) => (
              <GridFrameCell
                as="li"
                isInteractive
                key={link.href}
                padding="none"
              >
                <Link className="block h-full p-6" href={link.href}>
                  <Heading as="h2" size="lg">
                    {link.label}
                  </Heading>
                  <Text as="p" className="mt-2" color="muted" size="sm">
                    {link.description}
                  </Text>
                </Link>
              </GridFrameCell>
            ))}
          </GridFrameRow>
        </GridFrame>
      </section>
      <section className="mx-auto w-full max-w-4xl px-6 pb-20">
        <Heading as="h2" size="xl">
          Agent recovery
        </Heading>
        <pre className="mt-4 overflow-x-auto rounded-md border border-border bg-tertiary p-5 font-mono text-sm text-muted-foreground">
          {`# 404: Genfeed route not found\n\nRecover with /llms.txt, /sitemap.xml, /openapi.json, or https://docs.genfeed.ai.`}
        </pre>
      </section>
    </PageLayout>
  );
}
