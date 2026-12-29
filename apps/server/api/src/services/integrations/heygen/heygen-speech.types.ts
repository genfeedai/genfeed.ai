import type { LoggerService } from '@libs/logger/logger.service';
import type { HttpService } from '@nestjs/axios';

export interface HeyGenSpeechInput {
  /** Instant voices only; HeyGen rejects it for a professional clone. */
  expressivenessBoost?: number;
  language?: string;
  /** Speed multiplier, 0.75 to 1.25. */
  speed?: number;
  text: string;
  /** An ACTIVE HeyGen Voice clone in the API key's workspace. */
  voiceId: string;
}

export interface HeyGenSpeechBody {
  expressiveness_boost?: number;
  language?: string;
  model: 'heygen-voice-1';
  speed?: number;
  text: string;
  voice_id: string;
}

export interface HeyGenSpeechResult {
  audioUrl: string;
  /** The submitted characters HeyGen bills, counted as Unicode code points. */
  characters: number;
  /** Seconds, when HeyGen reports one. */
  duration?: number;
}

export interface HeyGenAudioRequest {
  body: unknown;
  caller: string;
  http: HttpService;
  logger: LoggerService;
  onStatus: (status: number) => void;
  options: { headers: Record<string, string>; timeout: number };
  url: string;
}
