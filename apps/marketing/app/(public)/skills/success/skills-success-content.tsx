import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Code } from '@genfeedai/ui';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Button } from '@ui/primitives/button';
import { WindowFrame } from '@ui/primitives/window-frame';
import { CtaSection, WebSection } from '@web-components/content/NeuralGrid';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { Check, Terminal } from 'lucide-react';
import Link from 'next/link';

const INSTALL_COMMAND = 'npx @genfeedai/skills-pro install sk_rcpt_xxx';

export default function SkillsSuccessContent() {
  return (
    <MarketingEntrance cards={false}>
      <PageLayout
        compact
        title={<>Purchase complete</>}
        description="Check your email for your receipt ID, then install your skills."
      >
        <WebSection maxWidth="md" className="gsap-hero">
          <div className="text-center mb-12">
            <div className="inline-flex items-center gap-3 px-6 py-3 rounded-full bg-gray-100 border border-border mb-8">
              <Check className="size-4 text-success" />
              <span className="text-muted-foreground text-sm">
                Payment confirmed
              </span>
            </div>
          </div>

          <WindowFrame label="terminal">
            <div className="p-6 font-mono text-sm">
              <div className="flex items-center justify-between gap-4">
                <div className="flex gap-2 overflow-x-auto">
                  <span className="text-muted-foreground">$</span>
                  <span className="text-foreground">{INSTALL_COMMAND}</span>
                </div>
                <CopyButton
                  className="shrink-0 p-2 text-muted-foreground transition-colors"
                  label="Copy install command"
                  value={INSTALL_COMMAND}
                />
              </div>
            </div>
          </WindowFrame>

          <div className="mt-8 space-y-4 text-sm text-muted-foreground">
            <div className="flex items-start gap-3">
              <Terminal className="size-4 mt-0.5 shrink-0 text-muted-foreground" />
              <span>
                Replace{' '}
                <Code className="text-muted-foreground bg-gray-100">
                  sk_rcpt_xxx
                </Code>{' '}
                with the receipt ID from your confirmation email.
              </span>
            </div>
            <div className="flex items-start gap-3">
              <Terminal className="size-4 mt-0.5 shrink-0 text-muted-foreground" />
              <span>
                Skills are installed to{' '}
                <Code className="text-muted-foreground bg-gray-100">
                  skills/
                </Code>{' '}
                in your project directory.
              </span>
            </div>
          </div>
        </WebSection>

        <CtaSection
          bg="subtle"
          title="Ready to Go"
          description="Your agent will discover the new skills automatically on the next session."
        >
          <Button size={ButtonSize.PUBLIC} asChild>
            <Link href="/skills">Back to Skills</Link>
          </Button>
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.PUBLIC}
            asChild
          >
            <Link
              href="https://github.com/genfeedai/skills"
              target="_blank"
              rel="noopener noreferrer"
            >
              Free Skills on GitHub
            </Link>
          </Button>
        </CtaSection>
      </PageLayout>
    </MarketingEntrance>
  );
}
