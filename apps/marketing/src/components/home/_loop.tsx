import { Badge } from '@ui/primitives/badge';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import HomeAppScreenFigure from './_app-screen';
import { localizeAppScreens } from './_assets';

/** Rail geometry for the loop strip, in viewBox units. */
const LOOP_WIDTH = 800;
const LOOP_HEIGHT = 56;
const LOOP_RAIL_Y = 18;
const LOOP_NODE_X = [100, 300, 500, 700] as const;
const LOOP_FIRST_X = LOOP_NODE_X[0];
const LOOP_LAST_X = LOOP_NODE_X[LOOP_NODE_X.length - 1];

/**
 * The four steps on one rail, with the dashed return from the last back to
 * the first: what analytics learns feeds the next trend scan. Static, so
 * reduced motion needs nothing extra.
 */
function LoopSchematic(): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      className="h-auto w-full max-h-14"
      fill="none"
      focusable="false"
      viewBox={`0 0 ${LOOP_WIDTH} ${LOOP_HEIGHT}`}
    >
      <line
        className="stroke-foreground"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
        x1={LOOP_FIRST_X}
        x2={LOOP_LAST_X}
        y1={LOOP_RAIL_Y}
        y2={LOOP_RAIL_Y}
      />
      <path
        className="stroke-border-strong"
        d={`M${LOOP_LAST_X} ${LOOP_RAIL_Y + 6} C ${LOOP_LAST_X} 54, ${LOOP_FIRST_X} 54, ${LOOP_FIRST_X} ${LOOP_RAIL_Y + 8}`}
        strokeDasharray="4 4"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      <path
        className="stroke-border-strong"
        d={`M${LOOP_FIRST_X - 4} ${LOOP_RAIL_Y + 14} L${LOOP_FIRST_X} ${LOOP_RAIL_Y + 8} L${LOOP_FIRST_X + 4} ${LOOP_RAIL_Y + 14}`}
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      {LOOP_NODE_X.map((x) => (
        <circle
          className="fill-background stroke-foreground"
          cx={x}
          cy={LOOP_RAIL_Y}
          key={x}
          r={5}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <circle
        className="fill-success"
        cx={LOOP_FIRST_X}
        cy={LOOP_RAIL_Y}
        r={2}
      />
    </svg>
  );
}

/** A tiny monochrome mark per step, drawn in the same 1px line as the rail. */
function StepMark({ index }: { index: number }): React.ReactElement | null {
  const shared = {
    className: 'h-6 w-12 stroke-foreground',
    fill: 'none',
    focusable: false,
    strokeWidth: 1,
    vectorEffect: 'non-scaling-stroke',
    viewBox: '0 0 48 24',
  } as const;

  switch (index) {
    case 0:
      // Trends: a rising trace.
      return (
        <svg aria-hidden="true" {...shared}>
          <polyline points="1,21 10,17 19,19 28,10 37,12 47,3" />
        </svg>
      );
    case 1:
      // Create: one brief, three ratios.
      return (
        <svg aria-hidden="true" {...shared}>
          <rect height={22} rx={1.5} width={12} x={1.5} y={1} />
          <rect height={14} rx={1.5} width={14} x={17.5} y={5} />
          <rect height={10} rx={1.5} width={11} x={35.5} y={7} />
        </svg>
      );
    case 2:
      // Publish: out of the box, onto the channel.
      return (
        <svg aria-hidden="true" {...shared}>
          <rect height={12} rx={1.5} width={14} x={1.5} y={10.5} />
          <path d="M12 14 L44 3 M36 3 H44 V11" />
        </svg>
      );
    case 3:
      // Analytics: bars read back from the channel.
      return (
        <svg aria-hidden="true" {...shared}>
          <rect height={8} width={8} x={4.5} y={14.5} />
          <rect height={14} width={8} x={20.5} y={8.5} />
          <rect height={20} width={8} x={36.5} y={2.5} />
        </svg>
      );
    default:
      return null;
  }
}

/**
 * The half of the product a generator does not have: what happens before the
 * brief and after the file.
 */
export default function HomeLoop({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);

  const screens = localizeAppScreens(copy.screens);

  return (
    <section id="loop" className="gen-section-spacing border-b border-border">
      <div className="container mx-auto px-6">
        <div className="mb-10 flex max-w-3xl flex-col gap-4" data-reveal="up">
          <Text as="p" variant="eyebrow">
            {copy.loop.eyebrow}
          </Text>
          <Heading as="h2" id="home-loop-heading" size="section">
            {copy.loop.title}
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            {copy.loop.body}
          </Text>
        </div>

        <GridFrame>
          <div
            aria-hidden="true"
            className="border-b border-border bg-gray-100 px-6 py-4"
          >
            <LoopSchematic />
          </div>
          <GridFrameRow aria-labelledby="home-loop-heading" as="ol" columns={4}>
            {copy.loop.steps.map((step, index) => (
              <GridFrameCell
                as="li"
                className="flex flex-col gap-3"
                data-reveal="up"
                isInteractive
                key={step.title}
                padding="lg"
              >
                <div className="flex items-center justify-between gap-3">
                  <Badge isMono variant="outline">
                    0{index + 1}
                  </Badge>
                  <StepMark index={index} />
                </div>
                <Heading as="h3" size="xl">
                  {step.title}
                </Heading>
                <Text as="p" className="leading-6" color="muted" size="sm">
                  {step.description}
                </Text>
              </GridFrameCell>
            ))}
          </GridFrameRow>
        </GridFrame>

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <HomeAppScreenFigure screen={screens.postDraft} />
          <HomeAppScreenFigure screen={screens.postScheduled} />
        </div>
      </div>
    </section>
  );
}
