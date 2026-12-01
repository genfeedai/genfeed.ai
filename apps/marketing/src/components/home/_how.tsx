import {
  AGENT_CLIENT_FAMILIES,
  getAgentClient,
} from '@data/agent-clients.data';
import { CardGap, CardPadding, CardVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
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

function ConnectMock({
  copy,
}: {
  copy: HomeCopy['how']['connectMock'];
}): React.ReactElement {
  return (
    <ul className="flex flex-col gap-2">
      {CONNECT_FAMILIES.map((family, index) => (
        <Card
          as="li"
          key={family.name}
          bodyClassName="flex-row items-center justify-between"
          padding={CardPadding.SM}
        >
          <span className="flex items-center gap-3">
            <AgentClientLogo
              className="size-5"
              client={getAgentClient(family.slugs[0])}
            />
            <Text className="text-sm text-foreground">{family.name}</Text>
          </span>
          {index === 0 ? (
            <Badge casing="normal" variant="success">
              {copy.connected}
            </Badge>
          ) : (
            <Badge casing="normal" variant="outline">
              {copy.connect}
            </Badge>
          )}
        </Card>
      ))}
    </ul>
  );
}

function AskMock({
  copy,
}: {
  copy: HomeCopy['how']['askMock'];
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-3">
      <Text className="ml-auto block max-w-[85%] rounded-md bg-foreground/10 px-3 py-2 text-sm text-foreground">
        {copy.prompt}
      </Text>
      <Card className="max-w-[92%]" gap={CardGap.SM} padding={CardPadding.SM}>
        <Text className="text-sm text-foreground/80">{copy.answer}</Text>
        <span className="flex flex-wrap gap-1.5">
          {copy.badges.map((badge) => (
            <Badge casing="normal" key={badge} variant="outline">
              {badge}
            </Badge>
          ))}
        </span>
      </Card>
    </div>
  );
}

function ReviewMock({
  rows,
}: {
  rows: HomeCopy['how']['reviewRows'];
}): React.ReactElement {
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row, index) => (
        <Card
          as="li"
          key={row.label}
          bodyClassName="flex-row items-center justify-between"
          padding={CardPadding.SM}
        >
          <Text className="text-sm text-foreground">{row.label}</Text>
          <Badge casing="normal" variant={REVIEW_VARIANTS[index]}>
            {row.state}
          </Badge>
        </Card>
      ))}
    </ul>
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

  return (
    <section
      id="how"
      className="gen-section-spacing border-b border-foreground/5"
    >
      <div className="container mx-auto px-6">
        <div className="flex flex-col mb-10 max-w-3xl gap-4" data-reveal="up">
          <Text className="text-xs font-semibold uppercase tracking-label text-foreground/80">
            {copy.eyebrow}
          </Text>
          <Heading
            id="home-workflow-heading"
            as="h2"
            className="text-4xl font-semibold leading-tight tracking-[-0.02em] sm:text-5xl"
          >
            {copy.title}
          </Heading>
          <Text className="max-w-2xl text-base leading-7 gen-text-muted">
            {copy.body}
          </Text>
        </div>

        <ol
          aria-labelledby="home-workflow-heading"
          className="grid grid-cols-1 gap-4 lg:grid-cols-3"
        >
          {copy.steps.map((item, index) => (
            <li key={item.title} data-reveal="up">
              <Card className="h-full" padding={CardPadding.SM}>
                <div className="flex h-full flex-col gap-5 p-3">
                  <div className="flex items-center gap-3">
                    <Badge shape="pill" variant="inverse">
                      {index + 1}
                    </Badge>
                    <Heading
                      as="h3"
                      className="text-xl font-semibold text-foreground"
                    >
                      {item.title}
                    </Heading>
                  </div>
                  <Card variant={CardVariant.INSET}>
                    <div aria-hidden="true" className="min-h-44">
                      {stepMocks[index]}
                    </div>
                  </Card>
                  <Text className="text-sm leading-6 text-foreground/80">
                    {item.description}
                  </Text>
                </div>
              </Card>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
