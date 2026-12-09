import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { GithubIcon } from '@genfeedai/helpers/ui/icons/brands';
import { Code } from '@genfeedai/ui';
import {
  FREE_SKILL_COUNT,
  SKILL_CATEGORIES,
  type SkillRegistry,
  type SkillRegistryEntry,
  TERMINAL_COMMANDS,
} from '@public/skills/_data';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import {
  CtaSection,
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { ArrowRight, Sparkles } from 'lucide-react';
import Link from 'next/link';
import InstallCommand from './install-command';
import SkillsBundleCta from './skills-bundle-cta';
import SkillsCheckoutButton, {
  SkillsCheckoutProvider,
} from './skills-checkout-button';
import SkillsHowItWorks from './skills-how-it-works';
import SkillsStatsBar from './skills-stats-bar';
import TerminalDemo from './terminal-demo';

/* Main Content */

interface SkillsContentProps {
  initialRegistry: SkillRegistry | null;
}

export default function SkillsContent({ initialRegistry }: SkillsContentProps) {
  const registry = initialRegistry;

  return (
    <MarketingEntrance>
      <PageLayout
        compact
        title={<>{FREE_SKILL_COUNT} Skills. One Command.</>}
        description="Content creation, SEO, advertising, GTM, image prompting, platform development, and analysis as Claude Code skills. Works standalone. Works better with Genfeed."
        heroActions={
          <div className="flex flex-col items-center gap-6">
            <InstallCommand />
            <div className="flex flex-wrap justify-center gap-4">
              <Button size={ButtonSize.PUBLIC} asChild>
                <Link
                  href="https://github.com/genfeedai/skills"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <GithubIcon className="size-4" />
                  View on GitHub
                  <ArrowRight className="size-4" />
                </Link>
              </Button>
              <Button
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.PUBLIC}
                asChild
              >
                <Link
                  href="https://skills.sh/genfeedai/skills"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  skills.sh
                </Link>
              </Button>
            </div>
          </div>
        }
      >
        <SkillsStatsBar />

        {SKILL_CATEGORIES.map((category, catIndex) => (
          <WebSection
            key={category.id}
            bg={catIndex % 2 === 0 ? 'subtle' : 'default'}
            className="gsap-section"
          >
            <div className="text-center mb-16">
              <div className="text-muted-foreground text-xs font-semibold uppercase tracking-label mb-6">
                {category.label}
              </div>
              <Heading as="h2" className="mb-6" size="section">
                {category.title}
              </Heading>
              <Text as="p" className="max-w-xl mx-auto" color="muted">
                {category.subtitle}
              </Text>
            </div>

            <NeuralGrid
              columns={
                category.skills.length >= 4
                  ? 3
                  : category.skills.length === 3
                    ? 3
                    : (category.skills.length as 1 | 2)
              }
              className="gsap-grid"
            >
              {category.skills.map((skill) => (
                <NeuralGridItem
                  key={skill.slug}
                  className="gsap-card"
                  icon={skill.icon}
                  title={skill.name}
                  description={skill.description}
                />
              ))}
            </NeuralGrid>

            <div className="text-center mt-8">
              <Code className="bg-transparent text-muted-foreground">
                bunx skills add genfeedai/skills --skill{' '}
                {category.skills[0]?.slug}
              </Code>
            </div>
          </WebSection>
        ))}

        {/* Premium Skills */}
        {registry && registry.skills.length > 0 && (
          <WebSection bg="bordered" className="gsap-section">
            <div className="text-center mb-16">
              <div className="text-muted-foreground text-xs font-semibold uppercase tracking-label mb-6">
                Premium
              </div>
              <Heading as="h2" className="mb-6" size="section">
                Pro Skills
              </Heading>
              <Text as="p" className="max-w-xl mx-auto" color="muted">
                Paid operating systems for source-to-brief, brand voice,
                production queues, performance loops, and platform warmup. All
                included in the bundle.
              </Text>
            </div>

            <NeuralGrid
              columns={
                registry.skills.length >= 4
                  ? 4
                  : (registry.skills.length as 1 | 2 | 3)
              }
              className="gsap-grid"
            >
              {registry.skills.map((skill: SkillRegistryEntry) => (
                <NeuralGridItem
                  key={skill.slug}
                  className="gsap-card"
                  padding="lg"
                  title={skill.name}
                  description={skill.description}
                />
              ))}
            </NeuralGrid>
          </WebSection>
        )}

        {/* Both buy buttons share one checkout, so a second click can't open a second session. */}
        <SkillsCheckoutProvider>
          {/* Bundle CTA */}
          {registry && registry.skills.length > 0 && (
            <SkillsBundleCta bundlePrice={registry.bundlePrice} />
          )}

          {/* How It Works */}
          <SkillsHowItWorks />

          {/* Terminal Demo */}
          <WebSection maxWidth="lg" className="gsap-section">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
              <div className="flex flex-col justify-center">
                <div className="text-muted-foreground text-xs font-semibold uppercase tracking-label mb-6">
                  Quick start
                </div>
                <Heading as="h2" className="mb-4" size="section">
                  One command
                </Heading>
                <Text
                  as="p"
                  className="leading-relaxed mb-6"
                  color="muted"
                  size="sm"
                >
                  Install all {FREE_SKILL_COUNT} free skills with a single
                  command. Your agent loads each skill and activates it at
                  exactly the right moment.
                </Text>
                <div className="space-y-3 text-sm text-muted-foreground">
                  <Text as="p">
                    <span className="text-muted-foreground font-medium">
                      Install all:
                    </span>{' '}
                    <Code className="text-muted-foreground bg-gray-100">
                      bunx skills add genfeedai/skills
                    </Code>
                  </Text>
                  <Text as="p">
                    <span className="text-muted-foreground font-medium">
                      Install one:
                    </span>{' '}
                    <Code className="text-muted-foreground bg-gray-100">
                      bunx skills add genfeedai/skills --skill x-post
                    </Code>
                  </Text>
                </div>
              </div>
              <div className="flex flex-col justify-center">
                <TerminalDemo lines={TERMINAL_COMMANDS} />
              </div>
            </div>
          </WebSection>

          {/* Final CTA */}
          <CtaSection
            bg="subtle"
            title="Start creating"
            description={`${FREE_SKILL_COUNT} free skills. Every platform. One install. Upgrade to Pro for warmup and deep operating systems.`}
          >
            {registry && registry.skills.length > 0 && (
              <SkillsCheckoutButton>
                <Sparkles className="size-4" />
                Get Pro Skills: ${registry.bundlePrice}
              </SkillsCheckoutButton>
            )}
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
                <GithubIcon className="size-4" />
                Free Skills on GitHub
              </Link>
            </Button>
          </CtaSection>
        </SkillsCheckoutProvider>
      </PageLayout>
    </MarketingEntrance>
  );
}
