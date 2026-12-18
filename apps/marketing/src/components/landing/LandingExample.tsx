import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Text } from '@ui/typography/text';
import { WebSection } from '@web-components/content/NeuralGrid';
import type { ServiceLandingExample } from '@web-components/landing/service-landings.data';
import SectionHeader from '@web-components/marketing/SectionHeader';

export interface LandingExampleProps {
  example: ServiceLandingExample;
}

/** One source at the top, and the drafts it could become underneath. */
export default function LandingExample({
  example,
}: LandingExampleProps): React.ReactElement {
  return (
    <WebSection bg="bordered" maxWidth="xl" className="gsap-section">
      <SectionHeader title={example.title} description={example.description} />

      <GridFrame>
        <GridFrameRow>
          <GridFrameCell className="bg-gray-100" padding="lg">
            <Text as="p" className="mb-3" variant="eyebrow" color="gray-800">
              <a
                className="underline underline-offset-4"
                href={example.source.href}
                rel="noopener noreferrer"
                target="_blank"
              >
                {example.source.label}
              </a>
            </Text>
            <Text as="p" variant="lede">
              {example.source.text}
            </Text>
          </GridFrameCell>
        </GridFrameRow>
        <GridFrameRow className="md:grid-cols-3">
          {example.drafts.map((draft) => (
            <GridFrameCell key={draft.format} padding="lg">
              <Text as="h3" className="mb-4" weight="semibold">
                {draft.format}
              </Text>
              <div className="space-y-3 text-sm text-muted-foreground">
                {draft.body.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            </GridFrameCell>
          ))}
        </GridFrameRow>
      </GridFrame>
    </WebSection>
  );
}
