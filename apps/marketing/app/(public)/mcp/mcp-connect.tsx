'use client';

import { MCP_PAGE_COPY as copy } from '@data/mcp-page-copy.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { McpConnectProps } from '@props/website/mcp-connect.props';
import CommandBlock from '@public/agent-clients/agent-client-command-block';
import { Button } from '@ui/primitives/button';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Text } from '@ui/typography/text';
import AgentLogoMark from '@web-components/content/AgentLogoMark';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

/** Pick an agent, get its steps. */
export default function McpConnect({
  families,
}: McpConnectProps): React.ReactElement {
  const [slug, setSlug] = useState(families[0].clients[0].slug);
  const family =
    families.find(({ clients }) =>
      clients.some((client) => client.slug === slug),
    ) ?? families[0];
  const client =
    family.clients.find((option) => option.slug === slug) ?? family.clients[0];
  const isExternal = client.destination?.startsWith('https://');

  return (
    <div className="flex flex-col gap-4">
      <Text as="p" size="sm" weight="semibold">
        {copy.pickerLabel}
      </Text>
      <OptionTileGroup
        ariaLabel={copy.pickerLabel}
        columns={4}
        onValueChange={(name) => {
          const next = families.find((option) => option.name === name);
          if (next) setSlug(next.clients[0].slug);
        }}
        value={family.name}
      >
        {families.map((option) => (
          <OptionTile
            icon={
              <span aria-hidden="true" className="size-5 shrink-0">
                <AgentLogoMark className="size-full" logo={option.logo} />
              </span>
            }
            key={option.name}
            size="sm"
            title={option.name}
            value={option.name}
          />
        ))}
      </OptionTileGroup>
      {family.clients.length > 1 ? (
        <SegmentedControl
          ariaLabel={`${family.name} app`}
          isFullWidth
          onValueChange={setSlug}
          options={family.clients.map((option) => ({
            label: option.name,
            value: option.slug,
          }))}
          value={client.slug}
        />
      ) : null}
      <ol
        aria-label={`Connect ${client.name}`}
        className="list-decimal space-y-3 pl-5 text-sm leading-6 text-foreground marker:text-muted-foreground"
        key={client.slug}
      >
        <li className="space-y-3 pl-1">
          <p>{client.instruction}</p>
          {client.block ? <CommandBlock {...client.block} /> : null}
        </li>
        <li className="pl-1">{copy.stepSignIn}</li>
        <li className="pl-1">
          {copy.stepCheck.replace('{agent}', client.name)}
        </li>
      </ol>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {client.destination ? (
          <Button
            asChild
            size={ButtonSize.PUBLIC}
            variant={ButtonVariant.SECONDARY}
          >
            <a
              href={client.destination}
              rel={isExternal ? 'noopener noreferrer' : undefined}
              target={isExternal ? '_blank' : undefined}
            >
              {client.destinationLabel}
              <ExternalLink aria-hidden className="size-4" />
            </a>
          </Button>
        ) : null}
        <Link
          className="w-fit text-sm font-semibold text-foreground underline underline-offset-4"
          href={`/${client.slug}`}
        >
          Full {client.name} setup
        </Link>
      </div>
    </div>
  );
}
