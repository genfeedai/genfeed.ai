import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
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
      'All purchases are final. Credits are non-refundable but valid for 12 months from purchase date. If you experience technical issues preventing you from using the platform, contact support within 30 days for resolution.',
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
        description="Legal terms for using Genfeed. All purchases final. No refunds."
      >
        <section className="py-16 md:py-32 gsap-hero">
          <div className="container mx-auto px-6">
            <div className="max-w-4xl mx-auto">
              <div className="grid gap-px bg-foreground/10">
                {termsOfService.map((term) => (
                  <div
                    key={term.title}
                    className="bg-background p-6 sm:p-12 group hover:bg-foreground/5 transition-colors"
                  >
                    <h2 className="text-2xl font-semibold mb-6">
                      {term.title}
                    </h2>

                    {term.content ? (
                      <div className="space-y-4">
                        {term.content.map((paragraph) => (
                          <p
                            key={`${term.shortLabel}-${paragraph}`}
                            className="text-foreground/60 text-sm leading-relaxed"
                          >
                            {paragraph}
                          </p>
                        ))}
                      </div>
                    ) : term.listItems ? (
                      <ul className="space-y-3">
                        {term.listItems.map((item) => (
                          <li key={item} className="flex items-start gap-3">
                            <Check className="size-4 text-foreground/70 mt-0.5 shrink-0" />
                            <span className="text-foreground/60 text-sm">
                              {item}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Additional Legal Info */}
        <section className="py-16 md:py-32 bg-foreground/5 gsap-section">
          <div className="container mx-auto px-6">
            <div className="text-center mb-16">
              <h2 className="text-5xl font-semibold mb-6">
                Additional legal info
              </h2>
              <p className="text-foreground/70 max-w-xl mx-auto">
                Important policies governing your use of Genfeed.
              </p>
            </div>

            <div className="max-w-5xl mx-auto">
              <div className="grid grid-cols-1 gap-px bg-foreground/10 md:grid-cols-2 lg:grid-cols-4">
                {legalInfo.map((info) => {
                  const Icon = info.icon;
                  return (
                    <div
                      key={info.title}
                      className="bg-background p-6 sm:p-10 group hover:bg-foreground/5 transition-colors"
                    >
                      <Icon className="size-8 text-foreground/70 mb-4 group-hover:text-foreground transition-colors" />
                      <h3 className="text-lg font-semibold mb-3">
                        {info.title}
                      </h3>
                      <p className="text-foreground/70 text-sm leading-relaxed">
                        {info.content}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Contact CTA */}
        <section className="py-20 md:py-40 gsap-section">
          <div className="container mx-auto px-6">
            <div className="text-center max-w-3xl mx-auto">
              <Mail className="size-12 mx-auto text-foreground/60 mb-8" />
              <h2 className="text-5xl font-semibold mb-10">Questions?</h2>
              <p className="text-foreground/70 text-xl mb-12 font-medium">
                If you have any questions about these terms, please contact our
                support team.
              </p>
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
