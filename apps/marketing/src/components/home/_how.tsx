import {
  AGENT_CLIENT_FAMILIES,
  getAgentClient,
} from '@data/agent-clients.data';
import { Badge } from '@ui/primitives/badge';
import { GridFrame } from '@ui/primitives/grid-frame';
import {
  Schematic,
  SchematicConnector,
  SchematicNode,
} from '@ui/primitives/schematic';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentClientLogo from '@web-components/content/AgentClientLogo';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import type { HomeCopy } from '@website-src/i18n/copy/home-types';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';

const CONNECT_FAMILIES = AGENT_CLIENT_FAMILIES.slice(0, 4);

const REVIEW_VARIANTS = ['outline', 'outline', 'info', 'success'] as const;

/** A flat mock row: a 1px rule above, label left, state right. */
const MOCK_ROW_CLASS =
  'flex items-center justify-between gap-3 border-t border-border py-2.5';

function ConnectMock({
  copy,
}: {
  copy: HomeCopy['how']['connectMock'];
}): React.ReactElement {
  return (
    <div className="flex flex-col">
      {CONNECT_FAMILIES.map((family, index) => (
        <div className={MOCK_ROW_CLASS} key={family.name}>
          <span className="flex items-center gap-3">
            <AgentClientLogo
              className="size-5"
              client={getAgentClient(family.slugs[0])}
            />
            <Text size="sm">{family.name}</Text>
          </span>
          <Badge casing="normal" variant={index === 0 ? 'success' : 'outline'}>
            {index === 0 ? copy.connected : copy.connect}
          </Badge>
        </div>
      ))}
    </div>
  );
}

function AskMock({
  copy,
}: {
  copy: HomeCopy['how']['askMock'];
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-md border border-border bg-tertiary px-3 py-2.5">
        <Text size="sm">{copy.prompt}</Text>
      </div>
      <Text color="muted" size="sm">
        {copy.answer}
      </Text>
      <span className="flex flex-wrap gap-1.5">
        {copy.badges.map((badge) => (
          <Badge casing="normal" key={badge} variant="outline">
            {badge}
          </Badge>
        ))}
      </span>
    </div>
  );
}

function ReviewMock({
  rows,
}: {
  rows: HomeCopy['how']['reviewRows'];
}): React.ReactElement {
  return (
    <div className="flex flex-col">
      {rows.map((row, index) => (
        <div className={MOCK_ROW_CLASS} key={row.label}>
          <Text size="sm">{row.label}</Text>
          <Badge casing="normal" variant={REVIEW_VARIANTS[index]}>
            {row.state}
          </Badge>
        </div>
      ))}
    </div>
  );
}

export default function HomeHow({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale).how;
  const stepMocks: readonly React.ReactElement[] = [
    <ConnectMock copy={copy.connectMock} key="connect" />,
    <AskMock copy={copy.askMock} key="ask" />,
    <ReviewMock key="review" rows={copy.reviewRows} />,
  ];
  const lastIndex = copy.steps.length - 1;

  return (
    <section className="gen-section-spacing border-b border-border" id="how">
      <div className="container mx-auto px-6">
        <div className="mb-10 flex max-w-3xl flex-col gap-4" data-reveal="up">
          <Text as="p" variant="eyebrow">
            {copy.eyebrow}
          </Text>
          <Heading as="h2" id="home-workflow-heading" size="section">
            {copy.title}
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            {copy.body}
          </Text>
        </div>

        <GridFrame>
          <Schematic padding="lg">
            <ol
              aria-labelledby="home-workflow-heading"
              className="grid grid-cols-1 gap-10 lg:grid-cols-3"
            >
              {copy.steps.map((item, index) => (
                <li className="relative" data-reveal="up" key={item.title}>
                  <SchematicNode className="flex h-full flex-col gap-5 p-6">
                    <div className="flex items-center gap-3">
                      <Badge shape="pill" variant="inverse">
                        {index + 1}
                      </Badge>
                      <Heading as="h3" size="xl">
                        {item.title}
                      </Heading>
                    </div>
                    <div aria-hidden="true" className="min-h-44">
                      {stepMocks[index]}
                    </div>
                    <Text as="p" color="muted" size="sm">
                      {item.description}
                    </Text>
                  </SchematicNode>
                  {/* The wire spans the gap to the next step: across on
                      desktop, down on mobile. It sits inside the item so the
                      list holds only steps. */}
                  {index < lastIndex ? (
                    <>
                      <SchematicConnector
                        className="absolute left-full top-1/2 hidden w-10 min-w-0 -translate-y-1/2 lg:block"
                        isActive
                      />
                      <SchematicConnector
                        className="absolute left-1/2 top-full h-10 min-h-0 -translate-x-1/2 lg:hidden"
                        isActive
                        orientation="vertical"
                      />
                    </>
                  ) : null}
                </li>
              ))}
            </ol>
          </Schematic>
        </GridFrame>
      </div>
    </section>
  );
}
