import { HOW_IT_WORKS } from '@public/skills/_data';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import {
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';

export default function SkillsHowItWorks(): React.ReactElement {
  return (
    <WebSection maxWidth="lg" bg="bordered" className="gsap-section">
      <div className="text-center mb-16">
        <Text as="div" className="mb-6" variant="eyebrow" color="gray-800">
          How it works
        </Text>
        <Heading as="h2" className="mb-6" size="section">
          Install, learn, create
        </Heading>
        <Text as="p" className="mx-auto max-w-xl" variant="lede">
          Skills are knowledge packages your agent absorbs, not plugins you
          configure.
        </Text>
      </div>

      <NeuralGrid columns={4} className="gsap-grid">
        {HOW_IT_WORKS.map((step) => (
          <NeuralGridItem
            key={step.number}
            className="gsap-card"
            icon={step.icon}
            title={step.title}
            description={step.description}
          />
        ))}
      </NeuralGrid>
    </WebSection>
  );
}
