import { hasEmptyBand } from '@api/events/event-film-band.util';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

const RULES = `You check the pictures of an illustrated film for continuity.
The first picture is the reference: it shows the main characters and the drawing style of the whole film. The second is a new picture of the same film.
Compare two things.
1. People. Match every main character who is visible in the second picture, even partly or from behind, to one in the reference. Compare skin tone, hair colour, hair texture and length, age and build.
2. Style. Compare how faces, hands and skin are drawn: the size and shape of the eyes, the simplification of the features, the texture of the skin and the kind of shading.
Answer isMatch false when a visible main character is clearly a different person than in the reference, such as another skin tone or another kind of hair. Also answer false when the picture is clearly drawn in another style, such as lifelike people with real proportions and skin in a film of cartoon characters.
These are not differences: warm, dim or coloured light, an expression, a pose, a face turned away or outside the frame, other clothes, props, another place, or strangers in the background.
In problem, say in one sentence what differs from the reference, naming a character by position. Leave it empty when both match.`;

const verdictSchema = z.object({
  problem: z.string().trim().max(400),
  isMatch: z.boolean(),
});

/** A check costs a fraction of a cent, and film costs are kept in whole cents. */
const CHECK_COST_CENTS = 1;
const MAX_REDRAWS = 2;

interface Picture {
  costCents: number;
  storageKey: string;
}

@Traced()
@Injectable()
export class EventFilmCastService {
  constructor(
    private readonly llm: LlmDispatcherService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Draws a picture again when it shows someone else than the poster or leaves
   * its style, which a buyer may miss in the review. The new picture is checked
   * too. A redraw that fails keeps the picture before it.
   */
  async keep(
    referenceUrl: string,
    picture: Picture,
    sign: (storageKey: string) => Promise<string>,
    redraw: (correction: string) => Promise<Picture>,
  ): Promise<Picture> {
    let kept = picture;
    for (let redraws = 0; ; redraws += 1) {
      kept = { ...kept, costCents: kept.costCents + CHECK_COST_CENTS };
      const problem = await this.mismatch(
        referenceUrl,
        await sign(kept.storageKey),
      );
      if (!problem) return kept;
      this.logger.warn('Film picture does not match the poster', {
        isKept: redraws === MAX_REDRAWS,
        problem,
      });
      if (redraws === MAX_REDRAWS) return kept;
      try {
        const redrawn = await redraw(
          `An earlier drawing did not match the film: ${problem} Draw every character as exactly the person in the reference pictures, with the same skin tone, hair colour, hair texture, age and build, also when seen from behind or partly outside the frame. Draw faces, hands and skin in exactly the style of the film poster.`,
        );
        kept = { ...redrawn, costCents: kept.costCents + redrawn.costCents };
      } catch (error) {
        this.logger.warn('Film picture could not be redrawn', error);
        return kept;
      }
    }
  }

  /**
   * Draws a picture again when it leaves an empty band in its frame, which the
   * buyer would see on the poster or in the film. A check or a redraw that
   * fails keeps the picture there is.
   */
  async fillFrame(
    files: Pick<FilesClientService, 'processImage'>,
    first: Buffer,
    redraw: (correction: string) => Promise<Buffer>,
  ): Promise<{ data: Buffer; drawings: number }> {
    let data = first;
    let drawings = 1;
    try {
      while (drawings <= MAX_REDRAWS && (await hasEmptyBand(files, data))) {
        this.logger.warn('Film picture leaves an empty band', { drawings });
        data = await redraw(
          'An earlier drawing left an empty band at the edge of the frame. Paint the scene all the way to the top, bottom and both sides of the picture.',
        );
        drawings += 1;
      }
    } catch (error) {
      this.logger.warn('Film picture band check or redraw failed', error);
    }
    return { data, drawings };
  }

  /**
   * What sets this picture apart from the people or the style of the reference.
   * Undefined when both match, and when the check itself fails: a paid
   * film never waits for it.
   */
  private async mismatch(
    referenceUrl: string,
    pictureUrl: string,
  ): Promise<string | undefined> {
    try {
      const { isMatch, problem } = await this.llm.completeStructured({
        max_tokens: 2000,
        messages: [
          { content: RULES, role: 'system' },
          {
            content: [referenceUrl, pictureUrl].map((url) => ({
              image_url: { url },
              type: 'image_url' as const,
            })),
            role: 'user',
          },
        ],
        model: LLM_DEFAULTS.background,
        schema: verdictSchema,
        schemaName: 'film_cast_check',
        temperature: 0,
      });
      return isMatch
        ? undefined
        : problem || 'The characters or the style differ.';
    } catch (error) {
      this.logger.warn('Film cast check unavailable', error);
      return undefined;
    }
  }
}
