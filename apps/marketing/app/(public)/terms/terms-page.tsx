import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import CardIcon from '@ui/card/icon/CardIcon';
import { Button } from '@ui/primitives/button';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { Check, FileText, Gavel, Mail, Scale, Shield } from 'lucide-react';
import Link from 'next/link';

const termsOfService = [
  {
    content: [
      'These Terms of Service govern your use of Genfeed (genfeed.ai), our content platform for creating and publishing posts, images and video, including our website, apps and connected AI assistants.',
      'In these terms, “Genfeed”, “we”, “us” and “our” mean Decoders Labs Ltd, Malta, the company that operates Genfeed. “You” means the person or organization using Genfeed.',
    ],
    shortLabel: 'About',
    title: 'About Genfeed and these terms',
  },
  {
    content: [
      'By accessing or using Genfeed.ai, you acknowledge that you have read, understood, and agree to be bound by these Terms of Service. If you do not agree with any part of these terms, you may not use our services.',
      'We reserve the right to modify these terms at any time. Your continued use of Genfeed.ai after any changes indicates your acceptance of the modified terms.',
    ],
    shortLabel: 'Acceptance',
    title: 'Acceptance of Terms',
  },
  {
    listItems: [
      'You must provide accurate and complete information when creating a brand',
      'You are responsible for maintaining the confidentiality of your account credentials',
      'You are solely responsible for all activities that occur under your account',
      'You must notify us immediately of any unauthorized use of your account',
      'We reserve the right to terminate accounts that violate our terms',
    ],
    shortLabel: 'Responsibilities',
    title: 'User Brands and Responsibilities',
  },
  {
    content: [
      'Genfeed’s YouTube features use YouTube API Services. By using Genfeed’s YouTube features you agree to be bound by the YouTube Terms of Service.',
      'Genfeed does not download, extract or clip video from YouTube links. To work on a video, upload a file that you own or may use.',
    ],
    links: [
      {
        href: 'https://www.youtube.com/t/terms',
        label: 'YouTube Terms of Service',
      },
    ],
    shortLabel: 'YouTube',
    title: 'YouTube features',
  },
];

const legalInfo = [
  {
    content:
      'All content generated through our platform is subject to our intellectual property policies. Users retain rights to their created content as specified in our licensing terms.',
    icon: Scale,
    shortLabel: 'IP',
    title: 'Intellectual property',
  },
  {
    content:
      'Usage included in a subscription resets at each renewal and does not carry over. Credit purchases are final. Credits you buy separately are non-refundable but valid for 12 months from purchase date. If you experience technical issues preventing you from using the platform, contact support within 30 days for resolution. Personal films are the exception: write to support@genfeed.ai within 14 days of delivery, and we remake your film once, free; if you are still not happy, we refund it in full. Christmas films have a different window instead of the 14 days: write within 48 hours of delivery, or by 27 December if that is later.',
    icon: Gavel,
    shortLabel: 'Refunds',
    title: 'Refund policy',
  },
  {
    content:
      'Genfeed.ai is provided "as is" without warranties of any kind. We are not liable for any damages arising from the use of our services.',
    icon: Shield,
    shortLabel: 'Liability',
    title: 'Limitation of Liability',
  },
  {
    content:
      'These terms shall be governed by and construed in accordance with the laws of the jurisdiction in which Genfeed.ai operates, without regard to conflict of law principles.',
    icon: FileText,
    shortLabel: 'Law',
    title: 'Governing law',
  },
];

export default function TermsPage() {
  return (
    <MarketingEntrance cards={false}>
      <PageLayout
        compact
        title={<>Terms of Service</>}
        description="Legal terms for using Genfeed, including our refund policy."
      >
        <section className="py-16 md:py-32 gsap-hero">
          <div className="container mx-auto px-6">
            <div className="max-w-4xl mx-auto">
              <GridFrame>
                <GridFrameRow>
                  {termsOfService.map((term) => (
                    <GridFrameCell key={term.title} className="sm:p-12">
                      <Heading as="h2" className="mb-6" size="2xl">
                        {term.title}
                      </Heading>

                      {term.content ? (
                        <div className="space-y-4">
                          {term.content.map((paragraph) => (
                            <Text
                              as="p"
                              className="leading-relaxed"
                              color="muted"
                              key={`${term.shortLabel}-${paragraph}`}
                              size="sm"
                            >
                              {paragraph}
                            </Text>
                          ))}
                        </div>
                      ) : term.listItems ? (
                        <ul className="space-y-3">
                          {term.listItems.map((item) => (
                            <li key={item} className="flex items-start gap-3">
                              <Check className="size-4 text-muted-foreground mt-0.5 shrink-0" />
                              <Text color="muted" size="sm">
                                {item}
                              </Text>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {term.links?.map((link) => (
                        <a
                          className="mt-4 inline-block text-sm underline"
                          href={link.href}
                          key={link.href}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {link.label}
                        </a>
                      ))}
                    </GridFrameCell>
                  ))}
                </GridFrameRow>
              </GridFrame>
            </div>
          </div>
        </section>

        {/* Additional Legal Info */}
        <section className="py-16 md:py-32 bg-gray-100 gsap-section">
          <div className="container mx-auto px-6">
            <div className="text-center mb-16">
              <Heading as="h2" className="mb-6" size="section">
                Additional legal info
              </Heading>
              <Text as="p" className="max-w-xl mx-auto" color="muted">
                Important policies governing your use of Genfeed.
              </Text>
            </div>

            <div className="max-w-5xl mx-auto">
              <GridFrame>
                <GridFrameRow columns={4}>
                  {legalInfo.map((info) => {
                    const Icon = info.icon;
                    return (
                      <GridFrameCell
                        as="article"
                        className="group sm:p-10"
                        isInteractive
                        key={info.title}
                      >
                        <CardIcon
                          className="mb-4"
                          tone="neutral"
                          size="lg"
                          isBordered
                          icon={
                            <Icon className="size-5 text-muted-foreground transition-colors group-hover:text-foreground" />
                          }
                        />
                        <Heading as="h3" className="mb-3" size="lg">
                          {info.title}
                        </Heading>
                        <Text
                          as="p"
                          className="leading-relaxed"
                          color="muted"
                          size="sm"
                        >
                          {info.content}
                        </Text>
                      </GridFrameCell>
                    );
                  })}
                </GridFrameRow>
              </GridFrame>
            </div>
          </div>
        </section>

        {/* Contact CTA */}
        <section className="py-20 md:py-40 gsap-section">
          <div className="container mx-auto px-6">
            <div className="text-center max-w-3xl mx-auto">
              <CardIcon
                className="mx-auto mb-8"
                tone="neutral"
                size="lg"
                isBordered
                icon={<Mail className="size-5 text-muted-foreground" />}
              />
              <Heading as="h2" className="mb-10" size="section">
                Questions?
              </Heading>
              <Text
                as="p"
                className="mb-12"
                color="muted"
                size="xl"
                weight="medium"
              >
                If you have any questions about these terms, please contact our
                support team.
              </Text>
              <Button
                asChild
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.PUBLIC}
              >
                <Link href="mailto:legal@genfeed.ai">Contact Support</Link>
              </Button>
            </div>
          </div>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
