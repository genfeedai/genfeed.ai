import {
  BRIEF_GENERATE_ONE_LABEL,
  BRIEF_GENERATE_VERSIONS_LABEL,
  type BriefGenerationOverrides,
  buildBriefGenerateOnePrompt,
  buildBriefGenerateVersionsPrompt,
} from '@genfeedai/contracts/constants';
import type {
  McpCardAction,
  McpCardComposer,
  McpCardComposerChoice,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type { FollowUpState } from '@mcp/shared/interfaces/mcp-preview.interface';
import { ReplyHint, useReplyMode } from '@mcp/ui/card-replies';
import CreativeAppPromptBar from '@ui/layout/creative-app-prompt-bar/CreativeAppPromptBar';
import PromptBarCompactSelect from '@ui/prompt-bars/components/toolbar/PromptBarCompactSelect';
import PromptBarSendButton from '@ui/prompt-bars/components/toolbar/PromptBarSendButton';
import PromptBarToolbar from '@ui/prompt-bars/components/toolbar/PromptBarToolbar';
import { useState } from 'react';

/** What the dropdown says when the person changed nothing: the router or the brief decides. */
const AUTO = 'auto';
const ASPECTS = ['9:16', '16:9', '1:1', '4:5'];
const LENGTHS = [5, 10, 15, 30];

function choices(
  values: readonly string[],
  current: string | undefined,
  autoLabel: string,
  label: (value: string) => string = (value) => value,
): McpCardComposerChoice[] {
  const all =
    current && !values.includes(current) ? [current, ...values] : values;
  return [
    ...(current ? [] : [{ label: autoLabel, value: AUTO }]),
    ...all.map((value) => ({ label: label(value), value })),
  ];
}

function versionChoices(count: number): McpCardComposerChoice[] {
  return [...new Set([1, 3, count])]
    .sort((a, b) => a - b)
    .map((value) => ({
      label: value === 1 ? '1 version' : `${value} versions`,
      value: String(value),
    }));
}

/**
 * The brief as the web app's prompt bar. A chip only stages a value; the arrow
 * is the one submit, and it sends the same request the brief buttons send, with
 * only what was changed. Where a card cannot send, the bar has no arrow and
 * says what to reply, with the same changes in it.
 */
export function BriefComposer({
  composer,
  followUpState,
  isActionPending,
  onAction,
}: {
  composer: McpCardComposer;
  followUpState?: FollowUpState;
  isActionPending: boolean;
  onAction(action: McpCardAction): void;
}) {
  const isReplyMode = useReplyMode();
  const [model, setModel] = useState(AUTO);
  const [aspect, setAspect] = useState(composer.aspect ?? AUTO);
  const [length, setLength] = useState(
    composer.lengthSeconds === undefined
      ? AUTO
      : String(composer.lengthSeconds),
  );
  const [versions, setVersions] = useState(String(composer.versionCount));
  const count = Number(versions);
  const overrides: BriefGenerationOverrides = {
    ...(aspect !== AUTO && aspect !== composer.aspect ? { aspect } : {}),
    ...(composer.format === 'video' &&
    length !== AUTO &&
    Number(length) !== composer.lengthSeconds
      ? { lengthSeconds: Number(length) }
      : {}),
    ...(model === AUTO ? {} : { model }),
  };
  const prompt =
    count === 1
      ? buildBriefGenerateOnePrompt(composer.briefId, overrides)
      : buildBriefGenerateVersionsPrompt(composer.briefId, count, overrides);
  const label =
    count === 1
      ? BRIEF_GENERATE_ONE_LABEL
      : `${BRIEF_GENERATE_VERSIONS_LABEL} (${count})`;
  const modelLabel = composer.models.find(
    ({ value }) => value === model,
  )?.label;
  const reply = [
    `Yes, make ${count === 1 ? 'one version' : `${count} versions`} with Genfeed`,
    overrides.aspect ? `in ${overrides.aspect}` : '',
    overrides.lengthSeconds ? `${overrides.lengthSeconds} seconds long` : '',
    modelLabel ? `using ${modelLabel}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const isLocked = Boolean(followUpState && followUpState.status !== 'failed');
  return (
    <CreativeAppPromptBar
      ariaLabel="Brief"
      beforeBody={
        <p className="px-3.5 pt-3 text-xs text-muted-foreground">
          {composer.context}
        </p>
      }
    >
      <p className="min-h-12 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
        {composer.prompt}
      </p>
      <PromptBarToolbar
        leading={
          <>
            {composer.models.length ? (
              <PromptBarCompactSelect
                ariaLabel="Model"
                icon="model"
                isDisabled={isLocked}
                onChange={setModel}
                options={[
                  { label: 'Auto model', value: AUTO },
                  ...composer.models,
                ]}
                value={model}
              />
            ) : null}
            <PromptBarCompactSelect
              ariaLabel="Aspect ratio"
              icon="aspectRatio"
              isDisabled={isLocked}
              onChange={setAspect}
              options={choices(ASPECTS, composer.aspect, 'Auto ratio')}
              value={aspect}
            />
            {composer.format === 'video' ? (
              <PromptBarCompactSelect
                ariaLabel="Length"
                icon="duration"
                isDisabled={isLocked}
                onChange={setLength}
                options={choices(
                  LENGTHS.map(String),
                  composer.lengthSeconds === undefined
                    ? undefined
                    : String(composer.lengthSeconds),
                  'Auto length',
                  (value) => `${value}s`,
                )}
                value={length}
              />
            ) : null}
            <PromptBarCompactSelect
              ariaLabel="Versions"
              icon="count"
              isDisabled={isLocked}
              onChange={setVersions}
              options={versionChoices(composer.versionCount)}
              value={versions}
            />
          </>
        }
        trailing={
          isReplyMode ? null : (
            <PromptBarSendButton
              ariaLabel={label}
              isDisabled={isActionPending || isLocked || !prompt}
              onClick={() => onAction({ kind: 'follow_up', label, prompt })}
              tooltip={label}
            />
          )
        }
      />
      {isReplyMode ? (
        <div className="px-3.5 pb-3">
          <ReplyHint lead="To make it, reply in the chat:" replies={[reply]} />
        </div>
      ) : null}
    </CreativeAppPromptBar>
  );
}
