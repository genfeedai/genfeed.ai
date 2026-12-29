import { ButtonVariant } from '@genfeedai/contracts';
import {
  extractMakerFromKey,
  getBrandConfig,
} from '@genfeedai/contracts/constants';
import { modelCoverUrl } from '@genfeedai/helpers/media/model-cover/model-cover.helper';
import { getModelCategoryIcon } from '@genfeedai/helpers/ui/icons/model-category-icon';
import type { McpCardModel } from '@mcp/shared/interfaces/mcp-app.interface';
import type { GenerationSummaryProps } from '@mcp/shared/interfaces/mcp-preview.interface';
import { isFollowUpLocked } from '@mcp/ui/card-parts';
import { ReplyHint, useReplyMode } from '@mcp/ui/card-replies';
import { replyFor } from '@mcp/ui/card-tool-calls';
import { mediaUrl } from '@mcp/ui/card-urls';
import ModelLogo from '@ui/models/ModelLogo';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Check, Clock, Sparkles } from 'lucide-react';
import Image from 'next/image';
import { type ReactNode, useState } from 'react';

/** Facts the summary draws, kept in the data for clients that read text. */
export const GENERATION_FACT_LABELS: ReadonlySet<string> = new Set([
  'Aspect ratio',
  'Format',
  'Length',
  'Model',
  'Prompt enhancement',
]);

const FORMAT_LABELS: Readonly<Record<string, string>> = {
  avatar: 'Avatar video',
  image: 'Image',
  'image-edit': 'Image edit',
  music: 'Music',
  video: 'Video',
  voice: 'Voice',
};

const RATIO_PATTERN = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/;

/** Width over height of "16:9"; undefined for "auto" and the like. */
function ratioOf(value: string | undefined): number | undefined {
  const [, width, height] = RATIO_PATTERN.exec(value ?? '') ?? [];
  const ratio = Number(width) / Number(height);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : undefined;
}

/** The shape itself, at the size of an icon. */
function RatioGlyph({ ratio }: { ratio: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block rounded-[2px] border-[1.5px] border-current"
      style={
        ratio >= 1
          ? { height: 14 / ratio, width: 14 }
          : { height: 14, width: 14 * ratio }
      }
    />
  );
}

function Spec({ children, icon }: { children: ReactNode; icon: ReactNode }) {
  return (
    <li className="flex min-w-0">
      <Badge variant="outline" casing="normal" size="lg" icon={icon}>
        {children}
      </Badge>
    </li>
  );
}

function ModelChoices({
  bridge,
  choices,
  followUpState,
  isActionPending,
  isFormatShown,
  onAction,
}: { choices: McpCardModel[]; isFormatShown: boolean } & Pick<
  GenerationSummaryProps,
  'bridge' | 'followUpState' | 'isActionPending' | 'onAction'
>) {
  if (useReplyMode())
    return (
      <ReplyHint
        lead="To choose a model, reply in the chat:"
        replies={choices.map(({ label, prompt }) =>
          replyFor({ kind: 'follow_up', label: `Use ${label}`, prompt }),
        )}
      />
    );
  return (
    <ul className="grid max-h-80 grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-2 overflow-y-auto">
      {choices.map(({ key, label, prompt, type }) => {
        const action = {
          kind: 'follow_up' as const,
          label: `Use ${label}`.slice(0, 40),
          prompt,
        };
        const isPicked = followUpState?.prompt === prompt;
        return (
          <li key={key} className="min-w-0">
            <Button
              ariaLabel={`Use ${label}`}
              className="h-auto w-full min-w-0 justify-start"
              aria-pressed={isPicked}
              isDisabled={
                isActionPending || isFollowUpLocked(action, followUpState)
              }
              onClick={() => onAction(action)}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <ModelLogo
                maker={extractMakerFromKey(key)}
                src={mediaUrl(modelCoverUrl(key), bridge.origins)}
              />
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-sm font-medium">{label}</span>
                <MetaLine
                  as="span"
                  isTruncated
                  items={[
                    getBrandConfig(extractMakerFromKey(key)).label,
                    isFormatShown && (FORMAT_LABELS[type] ?? type),
                  ]}
                />
              </span>
              {isPicked ? (
                <Check aria-hidden="true" className="size-4" />
              ) : null}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A quoted generation: what the model makes, in the shape that was asked for,
 * beside the model and its settings. With no public output to show, the model's
 * cover holds the frame, or its maker's logo. With no model, the card is the
 * choice of one.
 */
export function GenerationSummary({
  bridge,
  followUpState,
  generation,
  isActionPending,
  item,
  onAction,
  renderMedia,
}: GenerationSummaryProps) {
  const { aspectRatio, choices, durationSeconds, format, model } = generation;
  const [failedIds, setFailedIds] = useState<readonly string[]>([]);
  const [failedCoverUrl, setFailedCoverUrl] = useState('');
  const [pickedId, setPickedId] = useState('');
  const samples = generation.samples.filter(
    (sample) =>
      !failedIds.includes(sample.id) && mediaUrl(sample.url, bridge.origins),
  );
  const shown = samples.find(({ id }) => id === pickedId) ?? samples[0];
  const ratio = ratioOf(aspectRatio);
  const frameRatio = ratio ?? (format === 'video' ? 16 / 9 : 1);
  const isVisual = ['avatar', 'image', 'image-edit', 'video'].includes(format);
  const coverUrl =
    model && isVisual && !shown
      ? mediaUrl(modelCoverUrl(model.key), bridge.origins)
      : undefined;
  const isCoverShown = Boolean(coverUrl) && coverUrl !== failedCoverUrl;
  const hasPicture = Boolean(shown) || isCoverShown;
  const maker = model && getBrandConfig(extractMakerFromKey(model.key));
  const FormatIcon = getModelCategoryIcon(format);
  const picker = choices.length ? (
    <ModelChoices
      bridge={bridge}
      choices={choices}
      followUpState={followUpState}
      isActionPending={isActionPending}
      isFormatShown={!format}
      onAction={onAction}
    />
  ) : null;
  const markFailed = (id: string) => {
    setFailedIds((ids) => [...ids, id]);
    bridge.resize();
  };
  return (
    <div className="flex flex-col gap-4">
      <div
        className={
          hasPicture
            ? 'flex flex-col gap-4 sm:flex-row sm:items-center'
            : 'flex items-center gap-4'
        }
      >
        {model && maker && isVisual ? (
          <div
            className={`relative shrink-0 overflow-hidden rounded-lg bg-foreground/5 outline-media ${hasPicture ? 'w-full' : 'w-1/3'}`}
            data-testid="generation-stage"
            style={{
              aspectRatio: frameRatio,
              // 13rem tall at most, a wide frame 20rem across; the logo alone
              // needs half of that to show the shape.
              maxWidth: `${Math.min(20, 13 * frameRatio) / (hasPicture ? 1 : 2)}rem`,
            }}
          >
            {shown ? (
              <>
                {renderMedia(
                  {
                    ...item,
                    kind: shown.kind,
                    thumbnailUrl: shown.thumbnailUrl,
                    title: `Example made with ${model.label}`,
                    url: shown.url,
                  },
                  { isFill: true, onError: () => markFailed(shown.id) },
                )}
                <Badge
                  variant="secondary"
                  className="pointer-events-none absolute top-2 left-2"
                >
                  Example
                </Badge>
              </>
            ) : coverUrl && isCoverShown ? (
              <Image
                alt=""
                className="object-cover"
                fill
                onError={() => {
                  setFailedCoverUrl(coverUrl);
                  bridge.resize();
                }}
                src={coverUrl}
              />
            ) : (
              <span className="absolute inset-0 flex items-center justify-center">
                <ModelLogo maker={extractMakerFromKey(model.key)} size="lg" />
              </span>
            )}
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {model && (hasPicture || !isVisual) ? (
              <ModelLogo maker={extractMakerFromKey(model.key)} size="lg" />
            ) : null}
            <div className="min-w-0 leading-tight">
              <Heading as="h2" size="sm" className="break-words">
                {model?.label ?? 'Choose a model'}
              </Heading>
              {maker ? (
                <MetaLine
                  as="p"
                  items={[
                    maker.label,
                    generation.isAutoPick && 'Picked by Auto',
                  ]}
                />
              ) : null}
            </div>
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {format ? (
              <Spec icon={<FormatIcon aria-hidden="true" />}>
                {FORMAT_LABELS[format] ?? format}
              </Spec>
            ) : null}
            {durationSeconds ? (
              <Spec icon={<Clock aria-hidden="true" />}>
                {`${durationSeconds}s`}
              </Spec>
            ) : null}
            {aspectRatio ? (
              <Spec icon={ratio ? <RatioGlyph ratio={ratio} /> : undefined}>
                {aspectRatio}
              </Spec>
            ) : null}
            {generation.isEnhanced === undefined ? null : (
              <Spec icon={<Sparkles aria-hidden="true" />}>
                {`Prompt enhancement ${generation.isEnhanced ? 'on' : 'off'}`}
              </Spec>
            )}
          </ul>
          {isVisual && samples.length > 1 ? (
            <OptionTileGroup
              ariaLabel="Examples"
              onValueChange={setPickedId}
              value={shown?.id}
            >
              {samples.map((sample, index) => {
                const poster = mediaUrl(
                  sample.thumbnailUrl ??
                    (sample.kind === 'image' ? sample.url : undefined),
                  bridge.origins,
                );
                return poster ? (
                  <OptionTile
                    key={sample.id}
                    ariaLabel={`Show example ${index + 1}`}
                    className="relative size-12"
                    size="none"
                    value={sample.id}
                  >
                    <Image
                      alt=""
                      className="object-cover"
                      fill
                      onError={() => markFailed(sample.id)}
                      src={poster}
                    />
                  </OptionTile>
                ) : null;
              })}
            </OptionTileGroup>
          ) : null}
        </div>
      </div>
      {picker && model ? (
        <Collapsible onOpenChange={bridge.resize}>
          <CollapsibleTrigger>Change model</CollapsibleTrigger>
          <CollapsibleContent className="pt-2">{picker}</CollapsibleContent>
        </Collapsible>
      ) : (
        picker
      )}
    </div>
  );
}
