import {
  BRIEF_EDIT_LABEL,
  BRIEF_GENERATE_ONE_LABEL,
  BRIEF_GENERATE_VERSIONS_LABEL,
  buildBriefEditPrompt,
  buildBriefGenerateOnePrompt,
  buildBriefGenerateVersionsPrompt,
  buildVersionsMorePrompt,
  VERSIONS_MORE_LABEL,
} from '@genfeedai/contracts/constants/brief-versions.constant';
import type {
  AgentUiAction,
  AgentUiActionCta,
} from '@genfeedai/contracts/interfaces';

export interface CardMedia {
  /** Media that may still be in the making. Read by id until it is ready. */
  assetId?: string;
  kind: 'audio' | 'image' | 'video';
  label?: string;
  url?: string;
}

export interface CardContent {
  /** False when the card has more than the app shows. */
  isComplete: boolean;
  media: CardMedia[];
  /** Buttons that send a message to the agent. */
  prompts: { label: string; prompt: string }[];
  rows: { detail?: string; id: string; title: string }[];
  texts: string[];
  title: string;
}

function urls(kind: CardMedia['kind'], list: string[] | undefined) {
  return (list ?? []).map((url): CardMedia => ({ kind, url }));
}

function promptsOf(ctas: (AgentUiActionCta | undefined)[] | undefined) {
  return (ctas ?? []).flatMap((cta) =>
    cta?.action === 'send_prompt' && typeof cta.payload?.prompt === 'string'
      ? [{ label: cta.label, prompt: cta.payload.prompt }]
      : [],
  );
}

const seconds = (count: number | undefined) =>
  count === undefined ? undefined : `${count}s`;

const joined = (parts: (string | undefined)[]) =>
  parts.filter(Boolean).join(' · ') || undefined;

/** What a reply card says and shows. Approvals have their own cards. */
export function readCard(card: AgentUiAction): CardContent {
  const content: CardContent = {
    isComplete: true,
    media: [],
    prompts: promptsOf(card.ctas),
    rows: [],
    texts: card.description ? [card.description] : [],
    title: card.title ?? '',
  };

  switch (card.type) {
    case 'content_preview_card': {
      content.texts = card.tweets?.length
        ? card.tweets
        : [card.textContent ?? card.description ?? ''].filter(Boolean);
      content.media = [
        ...urls('image', card.images),
        ...urls('video', card.videos),
        ...urls('audio', card.audio),
      ];
      if (content.media.length === 0 && card.assetId && card.assetKind) {
        content.media = [
          {
            assetId: card.assetId,
            kind:
              card.assetKind === 'image' || card.assetKind === 'video'
                ? card.assetKind
                : 'audio',
          },
        ];
      }
      return content;
    }
    case 'image_transform_card':
      return { ...content, media: urls('image', card.images) };
    case 'completion_summary_card':
      return {
        ...content,
        media: (card.outputVariants ?? []).flatMap((variant): CardMedia[] =>
          variant.kind !== 'text' && variant.url
            ? [{ kind: variant.kind, label: variant.title, url: variant.url }]
            : [],
        ),
        prompts: promptsOf([
          card.primaryCta,
          ...(card.secondaryCtas ?? []),
          ...(card.ctas ?? []),
        ]),
        rows: (card.items ?? []).map(({ details, id, title }) => ({
          detail: joined(details ?? []),
          id,
          title,
        })),
        texts: [
          card.summaryText,
          ...(card.outcomeBullets ?? []).map((bullet) => `• ${bullet}`),
          ...(card.outputVariants ?? []).flatMap((variant) =>
            variant.kind === 'text' && variant.textContent
              ? [variant.textContent]
              : [],
          ),
        ].filter(Boolean),
      };
    case 'brief_card':
      return {
        ...content,
        prompts: [
          {
            label: BRIEF_GENERATE_VERSIONS_LABEL,
            prompt: buildBriefGenerateVersionsPrompt(
              card.briefId,
              card.versionCount,
            ),
          },
          {
            label: BRIEF_GENERATE_ONE_LABEL,
            prompt: buildBriefGenerateOnePrompt(card.briefId),
          },
          {
            label: BRIEF_EDIT_LABEL,
            prompt: buildBriefEditPrompt(card.briefId),
          },
        ].filter(({ prompt }) => prompt),
        rows: card.scenes.map((scene, index) => ({
          detail: joined([scene.description, seconds(scene.durationSeconds)]),
          id: scene.id,
          title: `${index + 1}. ${scene.title}`,
        })),
        texts: [
          joined([
            card.format === 'video' ? 'Video' : 'Image',
            seconds(card.lengthSeconds),
            card.aspect,
          ]) ?? '',
        ],
        title: card.hook,
      };
    case 'versions_card': {
      const more = buildVersionsMorePrompt(card.briefId, card.rounds + 1);
      return {
        ...content,
        media: card.versions
          .filter(({ status }) => status !== 'failed')
          .map(({ assetId, assetKind, label, url }) => ({
            kind: assetKind,
            label,
            ...(url ? { url } : { assetId }),
          })),
        prompts: more ? [{ label: VERSIONS_MORE_LABEL, prompt: more }] : [],
        rows: card.versions
          .filter(({ status }) => status === 'failed')
          .map(({ id, label, reason }) => ({
            detail: reason ?? 'This could not be made.',
            id,
            title: label,
          })),
      };
    }
    case 'next_steps_card':
      return {
        ...content,
        prompts: card.nextSteps.flatMap(({ ctas }) => promptsOf(ctas)),
        rows: card.nextSteps.map(({ description, id, title }) => ({
          detail: description,
          id,
          title,
        })),
      };
    default:
      return { ...content, isComplete: false };
  }
}
