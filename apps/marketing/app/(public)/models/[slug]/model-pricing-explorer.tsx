import { creditRateLines, creditRateRange } from '@data/model-credit-rates';
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import { Badge } from '@ui/primitives/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@ui/primitives/table';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { groupOffersByProvider } from './model-provider-groups';

const WORD_SEPARATOR_PATTERN = /[-_]/;

function providerLabel(provider: string): string {
  if (provider === 'fal') return 'fal.ai';
  if (provider === 'beatapi') return 'BeatAPI';
  if (provider === 'fliq') return 'Fliq';
  if (provider === 'replicate') return 'Replicate';
  return provider
    .split(WORD_SEPARATOR_PATTERN)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

interface ModelPricingExplorerProps {
  model: PublicModelDetail;
}

/** What a customer pays per setting, and who serves the model. */
export default function ModelPricingExplorer({
  model,
}: ModelPricingExplorerProps) {
  const lines = creditRateLines(model.creditRates);
  const range = creditRateRange(lines);
  const providers = groupOffersByProvider(model.providers);
  const activeProviders = providers.filter((group) =>
    group.offers.some((offer) => offer.isActive),
  );

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-gray-100 p-4">
          <Text as="div" variant="eyebrow">
            From
          </Text>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {range ? `${range.lowest.credits}/${range.lowest.unit}` : '-'}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {range ? range.lowest.setting : 'Shown in Studio'}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-gray-100 p-4">
          <Text as="div" variant="eyebrow">
            Up to
          </Text>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {range ? `${range.highest.credits}/${range.highest.unit}` : '-'}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {range ? range.highest.setting : 'Shown in Studio'}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-gray-100 p-4">
          <Text as="div" variant="eyebrow">
            Live providers
          </Text>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">
            {activeProviders.length}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            <MetaLine
              isInline
              items={(activeProviders.length > 0
                ? activeProviders.map((group) => group.provider)
                : [model.provider]
              ).map(providerLabel)}
            />
          </div>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Heading as="h2" size="md">
            Price in credits
          </Heading>
          <span className="text-xs text-muted-foreground">
            Studio shows the exact price before you generate
          </span>
        </div>

        {lines.length > 0 ? (
          <>
            <div className="overflow-hidden rounded-lg border border-border">
              <Table aria-label="Price in credits" size="md">
                <TableHeader>
                  <TableRow>
                    <TableHead>Setting</TableHead>
                    <TableHead>Price</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((line) => (
                    <TableRow key={line.key}>
                      <TableCell>
                        <span className="font-medium">{line.setting}</span>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {line.credits}/{line.unit}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Text as="p" variant="meta">
              Prices are for the output. Reference media can add to them.
            </Text>
          </>
        ) : (
          <Text as="p" variant="meta">
            This model has no fixed price per setting to list here.
          </Text>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Heading as="h2" size="md">
            Providers serving this model
          </Heading>
          <span className="text-xs text-muted-foreground">
            Automatic failover
          </span>
        </div>

        <div className="overflow-hidden rounded-lg border border-border">
          <Table aria-label="Providers" size="md">
            <TableHeader>
              <TableRow>
                <TableHead>Provider</TableHead>
                <TableHead>Endpoint</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {providers.map((group) => (
                <TableRow key={group.provider}>
                  <TableCell>
                    <span className="font-medium">
                      {providerLabel(group.provider)}
                    </span>
                  </TableCell>
                  <TableCell tone="muted">
                    <ul className="space-y-1">
                      {group.offers.map((offer) => (
                        <li className="font-mono" key={offer.id}>
                          {offer.endpoint}
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell>
                    {activeProviders.includes(group) ? (
                      <Badge variant="secondary">Active</Badge>
                    ) : (
                      <Badge variant="outline">Inactive</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}
