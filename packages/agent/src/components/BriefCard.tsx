import { BriefStylePicker } from '@genfeedai/agent/components/BriefStylePicker';
import { AGENT_CONVERSATION_SURFACE_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  buildBriefEditPrompt,
  buildBriefGenerateOnePrompt,
  buildBriefGenerateVersionsPrompt,
} from '@genfeedai/contracts/constants';
import type { AgentBriefStyleOption } from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

interface BriefCardProps {
  action: AgentUiActionOf<'brief_card'>;
  onUiAction?: AgentUiActionHandler;
}

type BriefChoice = 'versions' | 'one' | 'edit';

/**
 * The brief shown before anything generates: hook, scenes with timing, length,
 * format, reference and the rules the brand kit sets. Nothing is generated
 * until a generate button is pressed. Each button sends a prompt naming the
 * brief by id; the card quotes no price. One press answers the card.
 */
export function BriefCard({
  action,
  onUiAction,
}: BriefCardProps): ReactElement {
  const translate = useTranslations('agent.briefCard');
  const [choice, setChoice] = useState<BriefChoice | null>(null);
  const [look, setLook] = useState<AgentBriefStyleOption>();
  const style = look && {
    assetId: look.media.ingredientId,
    kind: look.media.kind,
    terms: look.terms,
  };

  const send = (next: BriefChoice, prompt: string): void => {
    if (!prompt) return;
    setChoice(next);
    void onUiAction?.('send_prompt', { prompt });
  };

  const meta = [
    translate(action.format === 'video' ? 'formatVideo' : 'formatImage'),
    action.lengthSeconds === undefined
      ? undefined
      : translate('seconds', { count: action.lengthSeconds }),
    action.aspect,
  ].filter(Boolean);
  const isLocked = !onUiAction || choice !== null;

  return (
    <div
      className={cn(
        AGENT_CONVERSATION_SURFACE_CLASS,
        'mt-1.5 w-full min-w-0 max-w-full overflow-hidden text-left',
      )}
      data-testid="brief-card"
    >
      <div className="space-y-1 px-3 py-2.5">
        <Text as="p" variant="eyebrow">
          {translate('title')}
        </Text>
        <h3 className="text-sm font-medium text-foreground">{action.hook}</h3>
        <MetaLine as="p" items={meta} />
      </div>

      <section
        aria-label={translate('scenes')}
        className="border-t border-border/50 px-3 py-2.5"
      >
        {action.scenes.some((scene) => scene.fromReference) ? (
          <p
            className="mb-1.5 text-2xs text-muted-foreground"
            data-testid="brief-scenes-from-reference"
          >
            {translate('scenesFromReference')}
          </p>
        ) : null}
        <ol className="space-y-1.5" data-testid="brief-scenes">
          {action.scenes.map((scene, index) => (
            <li className="flex gap-2.5 text-xs" key={scene.id}>
              <span className="w-4 shrink-0 tabular-nums text-muted-foreground">
                {index + 1}
              </span>
              <MetaLine
                isInline
                className="min-w-0 flex-1"
                items={[
                  <span className="font-medium text-foreground" key="title">
                    {scene.title}
                  </span>,
                  scene.description ? (
                    <span className="text-muted-foreground" key="description">
                      {scene.description}
                    </span>
                  ) : null,
                ]}
              />
              {scene.startSeconds !== undefined &&
              scene.endSeconds !== undefined ? (
                <span
                  className="shrink-0 tabular-nums text-muted-foreground"
                  data-testid="brief-scene-span"
                >
                  {translate('sceneSpan', {
                    end: scene.endSeconds,
                    start: scene.startSeconds,
                  })}
                </span>
              ) : scene.durationSeconds !== undefined ? (
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {translate('seconds', { count: scene.durationSeconds })}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </section>

      <dl className="space-y-2 border-t border-border/50 px-3 py-2.5 text-xs">
        {action.reference ? (
          <div className="flex gap-2" data-testid="brief-reference">
            <dt className="w-20 shrink-0 text-muted-foreground">
              {translate('reference')}
            </dt>
            <dd className="min-w-0 text-foreground">
              <MetaLine
                isInline
                items={[
                  action.reference.title ?? action.reference.id,
                  <span className="text-muted-foreground" key="source">
                    {translate(
                      action.reference.source === 'own'
                        ? 'ownPost'
                        : 'outlierPost',
                    )}
                  </span>,
                ]}
              />
            </dd>
          </div>
        ) : null}
        {action.style ? (
          <div className="flex gap-2" data-testid="brief-style">
            <dt className="w-20 shrink-0 text-muted-foreground">
              {translate('style')}
            </dt>
            <dd className="min-w-0 text-foreground">{action.style}</dd>
          </div>
        ) : null}
        <div className="flex gap-2" data-testid="brief-kit">
          <dt className="w-20 shrink-0 text-muted-foreground">
            {translate('brandKit')}
          </dt>
          <dd className="min-w-0 text-foreground">
            {action.kitRevision === undefined
              ? translate('noKit')
              : translate('kitRevision', { revision: action.kitRevision })}
            {action.brandRules.length > 0 ? (
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {action.brandRules.map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            ) : null}
          </dd>
        </div>
      </dl>

      {action.styleOptions?.length ? (
        <BriefStylePicker
          isDisabled={isLocked}
          onSelect={setLook}
          options={action.styleOptions}
          selectedId={look?.media.ingredientId}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-border/50 px-3 py-2.5">
        <Button
          isDisabled={isLocked}
          label={translate('generateVersions', { count: action.versionCount })}
          onClick={() =>
            send(
              'versions',
              buildBriefGenerateVersionsPrompt(
                action.briefId,
                action.versionCount,
                { style },
              ),
            )
          }
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
        />
        <Button
          isDisabled={isLocked}
          label={translate('generateOne')}
          onClick={() =>
            send('one', buildBriefGenerateOnePrompt(action.briefId, { style }))
          }
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
        <Button
          isDisabled={isLocked}
          label={translate('editBrief')}
          onClick={() =>
            send('edit', buildBriefEditPrompt(action.briefId, style))
          }
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
        {choice ? (
          <span
            className="text-xs text-muted-foreground"
            data-testid="brief-sent"
          >
            {translate(choice === 'edit' ? 'sentEdit' : 'sentGenerate')}
          </span>
        ) : null}
      </div>
    </div>
  );
}
