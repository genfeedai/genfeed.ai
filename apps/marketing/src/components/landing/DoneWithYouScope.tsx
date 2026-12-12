import { BOOKING_HREF } from '@data/booking.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import {
  NeuralGrid,
  NeuralGridItem,
  WebSection,
} from '@web-components/content/NeuralGrid';
import {
  DONE_WITH_YOU_FOCUS_LINKS,
  DONE_WITH_YOU_SCOPE_OPTIONS,
} from '@web-components/landing/done-with-you-scope.data';
import SectionHeader from '@web-components/marketing/SectionHeader';
import { Check } from 'lucide-react';
import Link from 'next/link';

/*
  Everything a call can scope, on the page where the call is booked: the
  smaller engagements and the focused pages that used to hang off /services.
*/
export default function DoneWithYouScope(): React.ReactElement {
  return (
    <>
      <WebSection maxWidth="xl" className="gsap-section">
        <SectionHeader
          title="Smaller scopes"
          description="Not ready to hand it all over? The same call can scope a lighter engagement."
        />

        <NeuralGrid columns={2}>
          {DONE_WITH_YOU_SCOPE_OPTIONS.map((option) => (
            <NeuralGridItem
              key={option.label}
              padding="lg"
              title={option.label}
              description={option.description}
            >
              <ul className="mt-6 space-y-4">
                {option.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-3">
                    <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="text-sm text-muted-foreground">
                      {feature}
                    </span>
                  </li>
                ))}
              </ul>
              <ButtonTracked
                asChild
                className="mt-10 w-full"
                size={ButtonSize.PUBLIC}
                trackingData={{ action: 'book_call', scope: option.label }}
                trackingName="done_with_you_scope_click"
                variant={ButtonVariant.SECONDARY}
              >
                <Link href={BOOKING_HREF}>Book a call</Link>
              </ButtonTracked>
            </NeuralGridItem>
          ))}
        </NeuralGrid>
      </WebSection>

      <WebSection bg="bordered" maxWidth="md" className="gsap-section">
        <SectionHeader
          title="Pick your focus"
          description="Explore the channels and content workflows we can help you run."
        />
        <GridFrame>
          <GridFrameRow as="ul" columns={2}>
            {DONE_WITH_YOU_FOCUS_LINKS.map((item) => (
              <GridFrameCell
                as="li"
                isInteractive
                key={item.href}
                padding="none"
              >
                <Link
                  className="flex items-center justify-between p-4"
                  href={item.href}
                >
                  <Text variant="eyebrow" color="gray-800">
                    {item.label}
                  </Text>
                  <Text size="sm" weight="semibold">
                    →
                  </Text>
                </Link>
              </GridFrameCell>
            ))}
          </GridFrameRow>
        </GridFrame>
      </WebSection>
    </>
  );
}
