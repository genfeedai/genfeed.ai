import {
  getAgentClientManualBlocks,
  getAgentClientMcpBlocks,
} from '@data/agent-clients.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { AgentClientVisualProps } from '@props/agent-client.props';
import CommandBlock from '@public/agent-clients/agent-client-command-block';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@ui/primitives/accordion';
import { Button } from '@ui/primitives/button';
import { getAgentClientsCopy } from '@website-src/i18n/copy/agent-clients';
import { DEFAULT_MARKETING_LOCALE } from '@website-src/i18n/locale-codes';
import { Check, ExternalLink } from 'lucide-react';

export default function AgentClientSetup({
  client,
  locale = DEFAULT_MARKETING_LOCALE,
}: AgentClientVisualProps): React.ReactElement {
  const { installation } = client;
  const { commands, setup } = getAgentClientsCopy(locale);
  return (
    <section
      className="container mx-auto scroll-mt-28 px-6 py-12 sm:py-20"
      id="connect"
    >
      <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
        <div>
          <p className="mb-4 text-xs font-semibold uppercase tracking-label text-foreground/70">
            01 / {installation.method}
          </p>
          <h2 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            {setup.headingBefore}
            <br />
            {setup.headingAfter}
          </h2>
          <p className="mt-5 max-w-md text-base leading-7 text-foreground/80">
            {client.connectInstruction}
          </p>
          {installation.destination ? (
            <Button
              asChild
              className="mt-6"
              size={ButtonSize.PUBLIC}
              variant={ButtonVariant.SECONDARY}
            >
              <a
                href={installation.destination}
                rel={
                  installation.destination.startsWith('https://')
                    ? 'noopener noreferrer'
                    : undefined
                }
                target={
                  installation.destination.startsWith('https://')
                    ? '_blank'
                    : undefined
                }
              >
                {installation.destinationLabel}
                <ExternalLink aria-hidden className="ml-2 size-4" />
              </a>
            </Button>
          ) : null}
        </div>
        <div className="min-w-0 space-y-5">
          {installation.command ? (
            <CommandBlock
              copyAriaLabel={commands.copyLabel(installation.method)}
              copyText={commands.copy}
              label={installation.method}
              value={installation.command}
            />
          ) : null}
          {client.chatPrompt ? (
            <CommandBlock
              copyAriaLabel={commands.copyLabel(setup.pasteInto(client.name))}
              copyText={commands.copy}
              label={setup.pasteInto(client.name)}
              value={client.chatPrompt}
            />
          ) : null}
          {client.skillsCommand ? (
            <>
              <p className="text-sm leading-6 text-foreground/80">
                {setup.skillsOnlyCopy}
              </p>
              <CommandBlock
                copyAriaLabel={commands.copyLabel(setup.skillsOnlyLabel)}
                copyText={commands.copy}
                label={setup.skillsOnlyLabel}
                value={client.skillsCommand}
              />
            </>
          ) : null}
          {client.setupPrompt ? (
            <>
              <p className="text-sm leading-6 text-foreground/80">
                {setup.setupPromptIntro(client.name)}
              </p>
              <CommandBlock
                copyAriaLabel={commands.copyLabel(setup.setupPromptLabel)}
                copyText={commands.copy}
                label={setup.setupPromptLabel}
                value={client.setupPrompt}
              />
            </>
          ) : null}
          <CommandBlock
            copyAriaLabel={commands.copyLabel(setup.connectorUrl)}
            copyText={commands.copy}
            label={setup.connectorUrl}
            value={client.connectUrl}
          />
          <div className="flex items-start gap-3 text-sm leading-6 text-foreground/80">
            <Check aria-hidden className="mt-1 size-4 shrink-0" />
            <p>{setup.signInNote(client.name)}</p>
          </div>
          {client.oauth.primaryCommand || client.manualKey ? (
            <Accordion collapsible type="single">
              <AccordionItem value="manual">
                <AccordionTrigger>
                  {client.slug === 'hermes'
                    ? setup.cliSetup
                    : setup.manualConfiguration}
                </AccordionTrigger>
                <AccordionContent className="space-y-4">
                  {client.slug === 'hermes' ? (
                    <p className="text-sm leading-6 text-foreground/80">
                      {client.oauth.authorizationInstruction}
                    </p>
                  ) : null}
                  {getAgentClientMcpBlocks(client, locale).map((block) => (
                    <CommandBlock
                      copyAriaLabel={commands.copyLabel(block.label)}
                      copyText={commands.copy}
                      key={block.label}
                      {...block}
                    />
                  ))}
                </AccordionContent>
              </AccordionItem>
              {client.manualKey ? (
                <AccordionItem value="key">
                  <AccordionTrigger>{setup.manualKeyHeading}</AccordionTrigger>
                  <AccordionContent className="space-y-4">
                    <p className="leading-6 text-foreground/80">
                      {client.manualKey.authorizationInstruction}
                    </p>
                    {getAgentClientManualBlocks(client, locale).map((block) => (
                      <CommandBlock
                        copyAriaLabel={commands.copyLabel(block.label)}
                        copyText={commands.copy}
                        key={block.label}
                        {...block}
                      />
                    ))}
                  </AccordionContent>
                </AccordionItem>
              ) : null}
            </Accordion>
          ) : null}
        </div>
      </div>
    </section>
  );
}
