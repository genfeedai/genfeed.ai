import { getApprovedTestimonials } from '@data/testimonials.data';
import { Text } from '@ui/typography/text';
import {
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import SectionHeader from '@web-components/marketing/SectionHeader';

interface ProofTestimonialsProps {
  className?: string;
  context?: 'landing' | 'pricing';
}

const TESTIMONIAL_COPY = {
  landing: {
    description: 'Every quote is tied to the number behind it.',
    title: 'What customers say',
  },
  pricing: {
    description: 'Every quote is tied to the number behind it.',
    title: 'What teams get out of it',
  },
} as const;

/**
 * Renders nothing until a customer approves a quote for public use. Never render
 * placeholder slots: an empty proof rail advertises the absence of customers,
 * and inventing quotes to fill it is not an option.
 */
export default function ProofTestimonials({
  className,
  context = 'landing',
}: ProofTestimonialsProps): React.ReactElement | null {
  const approvedTestimonials = getApprovedTestimonials();

  if (approvedTestimonials.length === 0) {
    return null;
  }

  const copy = TESTIMONIAL_COPY[context];

  return (
    <WebSection
      bg={context === 'pricing' ? 'bordered' : 'default'}
      className={className}
      maxWidth="xl"
      py="md"
    >
      <SectionHeader
        className="mb-4"
        description={copy.description}
        title={copy.title}
      />

      <NeuralGrid columns={3}>
        {approvedTestimonials.map((testimonial) => (
          <NeuralGridItem
            key={testimonial.id}
            className="flex flex-col gap-5"
            padding="lg"
          >
            <Text as="p" color="muted" size="sm" weight="semibold">
              {testimonial.metricLabel}
            </Text>
            <Text as="p" className="leading-8" size="lg" weight="medium">
              &ldquo;{testimonial.quote}&rdquo;
            </Text>
            <div className="mt-auto border-t border-border pt-5">
              <Text as="div" size="sm" weight="semibold">
                {testimonial.attribution}
              </Text>
              <Text as="div" className="mt-1" color="muted" size="sm">
                {testimonial.role}
              </Text>
              <Text
                as="div"
                className="mt-4 uppercase tracking-label text-success"
                size="xs"
                weight="semibold"
              >
                {testimonial.metricValue}
              </Text>
            </div>
          </NeuralGridItem>
        ))}
      </NeuralGrid>
    </WebSection>
  );
}
