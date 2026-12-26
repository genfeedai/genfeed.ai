import { LlmStructuredOutputError } from '@api/services/integrations/llm/llm-structured-output.error';
import {
  buildStructuredResponseFormat,
  runStructuredCompletion,
  toStructuredJsonSchema,
} from '@api/services/integrations/llm/structured-output.util';
import {
  CLIPPER_HIGHLIGHT_DETECTION_SCHEMA_NAME,
  clipperHighlightDetectionSchema,
  createLenientClipperHighlightDetectionSchema,
  type HighlightResult,
} from '@genfeedai/contracts/api-types/contracts';

export type { HighlightResult } from '@genfeedai/contracts/api-types/contracts';

/**
 * Clip Highlight Detector
 *
 * Shared highlight-detection action for clip analysis and generation workflows.
 * Owns the highlight prompt, OpenRouter call, schema validation and explicit
 * deterministic fallback behavior so workflow callers cannot drift.
 */

import { OPENROUTER_FIRST_PARTY_PROVIDER_POLICY } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

/** System prompt for highlight detection. */
const HIGHLIGHT_SYSTEM_PROMPT = `You are a viral content analyst. Given a video transcript with timestamps, identify the best short-form clips for TikTok, Reels, and YouTube Shorts.

The highlights field contains clips with these fields:
- start_time: number (seconds from start)
- end_time: number (seconds from start)
- title: string (catchy hook, under 60 characters)
- summary: string (why this clip is compelling, 1-2 sentences)
- virality_score: number (1-100, how likely to go viral)
- tags: string[] (relevant hashtag topics)
- clip_type: string (one of: hook, story, tutorial, reaction, quote, controversial, educational)

Prioritize:
- Strong opening hooks that grab attention in the first 3 seconds
- Complete narrative arcs with beginning, middle, and end
- Emotional peaks (laughter, surprise, anger, inspiration)
- Controversial or surprising statements that provoke engagement
- Educational "aha" moments with clear takeaways
- Quotable one-liners or memorable phrases

Rules:
- Each clip must be a self-contained segment that makes sense without context
- Clips should not overlap
- Prefer clips with strong opening hooks
- Clip durations must be between 15 and 90 seconds.`;

/** Transcript segment produced by transcription (whisper). */
export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface ClipperHighlightBrandContext {
  audience?: string;
  brandName?: string;
  doNotSoundLike?: string[];
  shotRules?: string[];
  tone?: string;
  topics?: string[];
}

export interface ClipperHighlightDetectionOptions {
  brandContext?: ClipperHighlightBrandContext;
  fallback?: 'deterministic';
  model?: string;
}

function buildBrandContextPromptBlock(
  brandContext: ClipperHighlightBrandContext | undefined,
): string {
  if (!brandContext) {
    return '';
  }
  const lines: string[] = [];
  if (brandContext.brandName) {
    lines.push(`Channel / Brand: ${brandContext.brandName}`);
  }
  if (brandContext.audience) {
    lines.push(`Target audience: ${brandContext.audience}`);
  }
  if (brandContext.tone) {
    lines.push(`Voice & tone: ${brandContext.tone}`);
  }
  if (brandContext.topics && brandContext.topics.length > 0) {
    lines.push(`Priority topics: ${brandContext.topics.join(', ')}`);
  }
  if (brandContext.doNotSoundLike && brandContext.doNotSoundLike.length > 0) {
    lines.push(
      `Avoid angles / styles: ${brandContext.doNotSoundLike.join('; ')}`,
    );
  }
  if (brandContext.shotRules && brandContext.shotRules.length > 0) {
    lines.push(`Editorial shot rules: ${brandContext.shotRules.join('; ')}`);
  }
  if (lines.length === 0) {
    return '';
  }
  return `\nChannel context (use it to rank the clips and word their titles; never leave out a clip because its subject is outside this channel). Prefer clips whose first line does not open on a dangling "and/but/because/so":\n${lines.map((line) => `- ${line}`).join('\n')}\n`;
}

@Traced()
@Injectable()
export class ClipperHighlightDetector {
  private readonly logContext = 'ClipperHighlightDetector';
  private readonly openRouterUrl =
    'https://openrouter.ai/api/v1/chat/completions';

  constructor(
    private readonly logger: LoggerService,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Detect viral highlights from transcript text using OpenRouter LLM.
   */
  async detectHighlights(
    // Full transcript text is passed for parity with the transcription output
    // and future use; only the timestamped segments drive the prompt today.
    _transcriptText: string,
    segments: TranscriptSegment[],
    maxClips: number,
    options: ClipperHighlightDetectionOptions = {},
  ): Promise<HighlightResult[]> {
    try {
      const brandBlock = buildBrandContextPromptBlock(options.brandContext);
      let highlights = await this.requestHighlights(
        segments,
        maxClips,
        brandBlock,
        options.model,
      );
      if (highlights.length === 0 && brandBlock) {
        // The channel may only rank clips. When it left none, ask without it.
        this.logger.warn(`${this.logContext} found no highlights for brand`, {
          code: 'clip_highlight_empty_for_brand',
          segmentCount: segments.length,
        });
        highlights = await this.requestHighlights(
          segments,
          maxClips,
          '',
          options.model,
        );
      }
      if (highlights.length > 0) {
        return highlights;
      }
      const isFallback = options.fallback === 'deterministic';
      this.logger.warn(
        `${this.logContext} ${isFallback ? 'using deterministic fallback' : 'found no highlights'}`,
        {
          code: 'clip_highlight_empty_result',
          segmentCount: segments.length,
        },
      );
      return isFallback
        ? this.buildDeterministicFallback(segments, maxClips)
        : [];
    } catch (error) {
      if (options.fallback !== 'deterministic') {
        throw error;
      }
      this.logger.warn(`${this.logContext} using deterministic fallback`, {
        code:
          error instanceof LlmStructuredOutputError
            ? 'clip_highlight_invalid_output'
            : 'clip_highlight_provider_unavailable',
      });
      return this.buildDeterministicFallback(segments, maxClips);
    }
  }

  private async requestHighlights(
    segments: TranscriptSegment[],
    maxClips: number,
    brandBlock: string,
    model: string | undefined,
  ): Promise<HighlightResult[]> {
    const formattedTranscript = segments
      .map((seg) => {
        const mins = Math.floor(seg.start / 60);
        const secs = Math.floor(seg.start % 60);
        const endMins = Math.floor(seg.end / 60);
        const endSecs = Math.floor(seg.end % 60);
        return `[${mins}:${String(secs).padStart(2, '0')} - ${endMins}:${String(endSecs).padStart(2, '0')}] ${seg.text}`;
      })
      .join('\n');

    const userPrompt = `Analyze this transcript and find the ${maxClips} best clips between 15-90 seconds long.${brandBlock}

Transcript with timestamps:
${formattedTranscript}

Select clips with the highest virality scores for the highlights field.`;

    const openRouterApiKey = this.configService.get('OPENROUTER_API_KEY') || '';

    const messages = [
      { content: HIGHLIGHT_SYSTEM_PROMPT, role: 'system' },
      { content: userPrompt, role: 'user' },
    ];
    const result = await runStructuredCompletion({
      schema: createLenientClipperHighlightDetectionSchema((dropped) =>
        this.logger.warn(`${this.logContext} dropped invalid highlights`, {
          code: 'clip_highlight_items_dropped',
          dropped,
          droppedCount: dropped.length,
        }),
      ),
      schemaName: CLIPPER_HIGHLIGHT_DETECTION_SCHEMA_NAME,
      attempt: async (repair) => {
        const response = await firstValueFrom(
          this.httpService.post(
            this.openRouterUrl,
            {
              max_tokens: 4096,
              messages: repair
                ? [
                    ...messages,
                    { role: 'assistant', content: repair.previousRaw },
                    { role: 'user', content: repair.instruction },
                  ]
                : messages,
              model: model ?? LLM_DEFAULTS.highlighted,
              provider: OPENROUTER_FIRST_PARTY_PROVIDER_POLICY,
              response_format: buildStructuredResponseFormat(
                CLIPPER_HIGHLIGHT_DETECTION_SCHEMA_NAME,
                toStructuredJsonSchema(clipperHighlightDetectionSchema),
              ),
              stream: false,
              temperature: 0.3,
            },
            {
              headers: {
                Authorization: `Bearer ${openRouterApiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://genfeed.ai',
                'X-Title': 'Genfeed AI Clip Factory',
              },
              timeout: 60_000,
            },
          ),
        );
        return response.data?.choices?.[0]?.message?.content ?? '';
      },
    });
    return result.highlights
      .sort((a, b) => b.virality_score - a.virality_score)
      .slice(0, maxClips);
  }

  private buildDeterministicFallback(
    segments: TranscriptSegment[],
    maxClips: number,
  ): HighlightResult[] {
    const valid = segments.filter(
      (segment) =>
        Number.isFinite(segment.start) &&
        Number.isFinite(segment.end) &&
        segment.start >= 0 &&
        segment.end > segment.start &&
        segment.text.trim().length > 0,
    );
    const highlights: HighlightResult[] = [];
    let cursor = 0;

    while (cursor < valid.length && highlights.length < maxClips) {
      const start = valid[cursor].start;
      let endIndex = cursor;
      while (
        endIndex + 1 < valid.length &&
        valid[endIndex].end - start < 30 &&
        valid[endIndex + 1].end - start <= 90
      ) {
        endIndex += 1;
      }
      const end = valid[endIndex].end;
      if (end - start >= 15 && end - start <= 90) {
        const text = valid
          .slice(cursor, endIndex + 1)
          .map((segment) => segment.text.trim())
          .join(' ');
        highlights.push({
          clip_type: 'educational',
          end_time: end,
          start_time: start,
          summary: text.slice(0, 180),
          tags: [],
          title: text.slice(0, 57) || `Key moment ${highlights.length + 1}`,
          virality_score: Math.max(50, 70 - highlights.length * 5),
        });
      }
      cursor = Math.max(cursor + 1, endIndex + 1);
    }

    return highlights;
  }
}
