import type {
  VideoQaFailure,
  VideoQaFailureCode,
  VideoQaReport,
  VideoQaSegment,
  VideoQaStreamInfo,
} from '@genfeedai/contracts/types';
import {
  analyzeVideoQaSignals,
  isIntentionalSegment,
  type VideoQaSignalPolicy,
} from './video-qa-signals';

const LINE_BREAK_PATTERN = /\r?\n/;
const FREEZE_START_PATTERN = /freeze_start:\s*([\d.]+)/;
const FREEZE_END_PATTERN = /freeze_end:\s*([\d.]+)/;
const INTEGRATED_LOUDNESS_PATTERN = /I:\s*(-?[\d.]+)\s+LUFS/g;

export const DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS = -16;
export const DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS = 2;
export const DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS = 0.5;
export const DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS = 2;
const DURATION_TOLERANCE_SECONDS = 0.25;
const FRAME_RATE_TOLERANCE = 0.05;

export interface VideoQaInspectionRaw {
  probeJson: string;
  detectLog: string;
  loudnessLog: string | null;
  decodeOk: boolean;
  contactSheetUrl: string | null;
}

export interface VideoQaContract extends VideoQaSignalPolicy {
  loudnessTargetLufs: number;
  loudnessToleranceLufs: number;
  expectedDurationSeconds?: number | null;
  expectedWidth?: number | null;
  expectedHeight?: number | null;
  expectedFrameRate?: number | null;
  hasExpectedAudio?: boolean | null;
}

interface ParsedProbe {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  streams: VideoQaStreamInfo[];
}

interface ProbeStreamRecord {
  avg_frame_rate?: unknown;
  channels?: unknown;
  codec_name?: unknown;
  codec_type?: unknown;
  height?: unknown;
  r_frame_rate?: unknown;
  width?: unknown;
}

interface ProbeJsonRecord {
  format?: { duration?: unknown };
  streams?: ProbeStreamRecord[];
}

export function parseFrameRate(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value !== 'string' || value.length === 0 || value === '0/0') {
    return null;
  }
  if (value.includes('/')) {
    const [numeratorRaw, denominatorRaw] = value.split('/');
    const numerator = Number(numeratorRaw);
    const denominator = Number(denominatorRaw);
    if (
      !Number.isFinite(numerator) ||
      !Number.isFinite(denominator) ||
      denominator === 0
    ) {
      return null;
    }
    return numerator / denominator;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function readFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseFfprobeStreams(probeJson: string): ParsedProbe {
  let parsed: unknown;
  try {
    parsed = JSON.parse(probeJson) as unknown;
  } catch {
    return {
      durationSeconds: null,
      frameRate: null,
      height: null,
      streams: [],
      width: null,
    };
  }

  const record = isRecord(parsed) ? (parsed as ProbeJsonRecord) : {};
  const streams: VideoQaStreamInfo[] = [];
  let width: number | null = null;
  let height: number | null = null;
  let frameRate: number | null = null;

  for (const stream of record.streams ?? []) {
    const codecType =
      typeof stream.codec_type === 'string' ? stream.codec_type : 'unknown';
    const info: VideoQaStreamInfo = {
      channels: readFiniteNumber(stream.channels),
      codecName:
        typeof stream.codec_name === 'string' ? stream.codec_name : null,
      codecType,
      frameRate: parseFrameRate(stream.avg_frame_rate ?? stream.r_frame_rate),
      height: readFiniteNumber(stream.height),
      width: readFiniteNumber(stream.width),
    };
    streams.push(info);
    if (codecType === 'video' && width === null) {
      width = info.width;
      height = info.height;
      frameRate = info.frameRate ?? parseFrameRate(stream.r_frame_rate);
    }
  }

  return {
    durationSeconds: readFiniteNumber(record.format?.duration),
    frameRate,
    height,
    streams,
    width,
  };
}

export function parseBlackDetectLog(log: string): VideoQaSegment[] {
  const segments: VideoQaSegment[] = [];
  const pattern =
    /black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)(?:\s+black_duration:\s*[\d.]+)?/g;
  for (const match of log.matchAll(pattern)) {
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (Number.isFinite(start) && Number.isFinite(end)) {
      segments.push({ end, start });
    }
  }
  return segments;
}

export function parseFreezeDetectLog(
  log: string,
  durationSeconds?: number | null,
): VideoQaSegment[] {
  const segments: VideoQaSegment[] = [];
  let pendingStart: number | null = null;
  const lines = log.split(LINE_BREAK_PATTERN);

  for (const line of lines) {
    const startMatch = line.match(FREEZE_START_PATTERN);
    if (startMatch) {
      pendingStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(FREEZE_END_PATTERN);
    if (endMatch && pendingStart !== null) {
      const end = Number(endMatch[1]);
      if (Number.isFinite(pendingStart) && Number.isFinite(end)) {
        segments.push({ end, start: pendingStart });
      }
      pendingStart = null;
    }
  }

  if (
    pendingStart !== null &&
    durationSeconds !== null &&
    durationSeconds !== undefined
  ) {
    segments.push({ end: durationSeconds, start: pendingStart });
  }

  return segments;
}

export function parseEbur128IntegratedLoudness(log: string): number | null {
  const matches = [...log.matchAll(INTEGRATED_LOUDNESS_PATTERN)];
  const last = matches.at(-1);
  if (!last) {
    return null;
  }
  const value = Number(last[1]);
  return Number.isFinite(value) ? value : null;
}

function pushFailure(
  failures: VideoQaFailure[],
  code: VideoQaFailureCode,
  message: string,
  timestamp: number | null = null,
): void {
  failures.push({ code, message, timestamp });
}

function formatSeconds(value: number): string {
  return value.toFixed(2);
}

export function buildVideoQaReport(args: {
  inspection: VideoQaInspectionRaw;
  contract: VideoQaContract;
}): VideoQaReport {
  const { inspection, contract } = args;
  const failures: VideoQaFailure[] = [];
  const probe = parseFfprobeStreams(inspection.probeJson);
  const hasAudio = probe.streams.some((stream) => stream.codecType === 'audio');
  const hasVideo = probe.streams.some((stream) => stream.codecType === 'video');
  const blackSegments = parseBlackDetectLog(inspection.detectLog);
  const freezeSegments = parseFreezeDetectLog(
    inspection.detectLog,
    probe.durationSeconds,
  );
  const loudnessLufs = hasAudio
    ? parseEbur128IntegratedLoudness(inspection.loudnessLog ?? '')
    : null;
  const loudnessDeviation =
    loudnessLufs === null ? null : loudnessLufs - contract.loudnessTargetLufs;

  if (!inspection.decodeOk || !hasVideo) {
    pushFailure(
      failures,
      'DECODE_FAILED',
      'Video did not decode a usable video stream',
    );
  }

  if (
    contract.expectedDurationSeconds !== null &&
    contract.expectedDurationSeconds !== undefined &&
    probe.durationSeconds !== null &&
    Math.abs(probe.durationSeconds - contract.expectedDurationSeconds) >
      DURATION_TOLERANCE_SECONDS
  ) {
    pushFailure(
      failures,
      'DURATION_MISMATCH',
      `Duration ${probe.durationSeconds}s does not match expected ${contract.expectedDurationSeconds}s`,
    );
  }

  if (
    (contract.expectedWidth !== null &&
      contract.expectedWidth !== undefined &&
      probe.width !== contract.expectedWidth) ||
    (contract.expectedHeight !== null &&
      contract.expectedHeight !== undefined &&
      probe.height !== contract.expectedHeight)
  ) {
    pushFailure(
      failures,
      'RESOLUTION_MISMATCH',
      `Resolution ${probe.width ?? '?'}x${probe.height ?? '?'} does not match expected ${contract.expectedWidth ?? '?'}x${contract.expectedHeight ?? '?'}`,
    );
  }

  if (
    contract.expectedFrameRate !== null &&
    contract.expectedFrameRate !== undefined &&
    probe.frameRate !== null &&
    Math.abs(probe.frameRate - contract.expectedFrameRate) >
      FRAME_RATE_TOLERANCE
  ) {
    pushFailure(
      failures,
      'FRAME_RATE_MISMATCH',
      `Frame rate ${probe.frameRate} does not match expected ${contract.expectedFrameRate}`,
    );
  }

  if (contract.hasExpectedAudio === true && !hasAudio) {
    pushFailure(
      failures,
      'STREAM_LAYOUT_MISMATCH',
      'Expected an audio stream but none was present',
    );
  }

  for (const segment of blackSegments) {
    if (isIntentionalSegment(segment, contract.allowedBlackSegments)) continue;
    pushFailure(
      failures,
      'BLACK_FRAMES',
      `Black-frame segment ${formatSeconds(segment.start)}s–${formatSeconds(segment.end)}s`,
      segment.start,
    );
  }

  for (const segment of freezeSegments) {
    if (isIntentionalSegment(segment, contract.allowedFreezeSegments)) continue;
    pushFailure(
      failures,
      'FREEZE_FRAMES',
      `Freeze segment ${formatSeconds(segment.start)}s–${formatSeconds(segment.end)}s`,
      segment.start,
    );
  }

  if (
    hasAudio &&
    loudnessDeviation !== null &&
    Math.abs(loudnessDeviation) > contract.loudnessToleranceLufs
  ) {
    pushFailure(
      failures,
      'LOUDNESS_OFF_TARGET',
      `Loudness ${loudnessLufs?.toFixed(1)} LUFS vs target ${contract.loudnessTargetLufs} LUFS`,
    );
  }

  const { failures: signalFailures, ...signalAnalysis } = analyzeVideoQaSignals(
    {
      detectLog: inspection.detectLog,
      loudnessLog: inspection.loudnessLog,
      durationSeconds: probe.durationSeconds,
      hasAudio,
      policy: contract,
    },
  );
  failures.push(...signalFailures);
  return {
    blackSegments,
    contactSheetUrl: inspection.contactSheetUrl,
    decodeOk: inspection.decodeOk && hasVideo,
    durationSeconds: probe.durationSeconds,
    failures,
    frameRate: probe.frameRate,
    freezeSegments,
    height: probe.height,
    loudnessDeviation,
    loudnessLufs,
    loudnessTargetLufs: contract.loudnessTargetLufs,
    signalAnalysis,
    passed: failures.length === 0,
    streams: probe.streams,
    width: probe.width,
  };
}

import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
