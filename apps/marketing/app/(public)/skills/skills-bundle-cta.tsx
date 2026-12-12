import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import {
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import { ArrowRight, Sparkles } from 'lucide-react';

import SkillsCheckoutButton from './skills-checkout-button';

type SkillsBundleCtaProps = {
  bundlePrice: number | string;
};

export default function SkillsBundleCta({
  bundlePrice,
}: SkillsBundleCtaProps): React.ReactElement {
  return (
    <WebSection bg="subtle" className="gsap-section">
      <NeuralGrid columns={1}>
        <NeuralGridItem align="center" className="bg-card" padding="lg">
          <div className="mx-auto flex max-w-2xl flex-col items-center gap-4 py-8">
            <Text variant="eyebrow" color="gray-800">
              All Pro skills included
            </Text>
            <Heading as="h2" size="display">
              Get Pro skills
            </Heading>
            <Text
              className="mb-4 text-6xl tabular-nums tracking-tight"
              weight="semibold"
            >
              ${bundlePrice}
            </Text>
            <SkillsCheckoutButton className="min-w-skill-col">
              <Sparkles className="size-4" />
              Buy Bundle
              <ArrowRight className="size-4" />
            </SkillsCheckoutButton>
          </div>
        </NeuralGridItem>
      </NeuralGrid>
    </WebSection>
  );
}
