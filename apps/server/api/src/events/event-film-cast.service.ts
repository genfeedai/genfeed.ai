import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

const RULES = `You check the pictures of an illustrated film for continuity.
The first picture is the reference and shows the main characters as they must look. The second is a new picture of the same film.
First match every main character who is visible in the second picture, even partly or from behind, to one in the reference. Then compare skin tone, hair colour, hair texture and length, age and build.
Answer isSamePeople false only when a visible main character is clearly a different person than in the reference, such as another skin tone or another kind of hair.
These are not differences: warm, dim or coloured light, an expression, a pose, a face turned away or outside the frame, only hands being shown, other clothes, props, or strangers in the background.
In problem, name the character by position and what differs from the reference, in one sentence. Leave it empty when everyone matches.`;

const verdictSchema = z.object({
  problem: z.string().trim().max(400),
  isSamePeople: z.boolean(),
});

/** A check costs a fraction of a cent, and film costs are kept in whole cents. */
const CHECK_COST_CENTS = 1;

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
   * Draws a picture once more when it shows someone else than the one it was
   * drawn from: a buyer may miss a wrong face in the review, and never sees the
   * TV pictures before delivery. A redraw that fails keeps the first picture.
   */
  async keep(
    referenceUrl: string,
    pictureUrl: string,
    picture: Picture,
    redraw: (correction: string) => Promise<Picture>,
  ): Promise<Picture> {
    const checked = {
      ...picture,
      costCents: picture.costCents + CHECK_COST_CENTS,
    };
    const problem = await this.mismatch(referenceUrl, pictureUrl);
    if (!problem) return checked;
    this.logger.warn('Film picture shows a different person', { problem });
    try {
      const redrawn = await redraw(
        `An earlier drawing got the characters wrong: ${problem} Draw every character as exactly the person in the first reference picture, with the same skin tone, hair colour, hair texture, age and build, also when seen from behind or partly outside the frame.`,
      );
      return {
        ...redrawn,
        costCents: checked.costCents + redrawn.costCents,
      };
    } catch (error) {
      this.logger.warn('Film picture could not be redrawn', error);
      return checked;
    }
  }

  /**
   * What makes a character of this picture someone else than in the reference.
   * Undefined when everyone matches, and when the check itself fails: a paid
   * film never waits for it.
   */
  private async mismatch(
    referenceUrl: string,
    pictureUrl: string,
  ): Promise<string | undefined> {
    try {
      const { isSamePeople, problem } = await this.llm.completeStructured({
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
      return isSamePeople
        ? undefined
        : problem || 'A character is a different person.';
    } catch (error) {
      this.logger.warn('Film cast check unavailable', error);
      return undefined;
    }
  }
}
