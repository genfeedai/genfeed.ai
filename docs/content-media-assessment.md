# Media assessment coverage

Content quality combines deterministic artifact checks, perceptual judgments,
human calibration and audience outcomes. Those are different kinds of evidence.
A score from one does not establish the others.

## Lightweight scoring

`ContentQualityScorerService` inspects images or three video stills. Video
results include sampled timestamps and explicitly leave audio, voice,
continuous motion, editing rhythm, lip sync and audience effectiveness unassessed.
Failures leave the ingredient unrated instead of manufacturing a neutral score.
The existing `rate_content` action continues to use this path.

## Native audio and video assessment

`MediaContentAssessmentService` is an unexposed implementation. No public tool,
endpoint, scheduled job or automatic generation hook calls it. Activation requires
a separate decision about per-use provider spend and private media uploads;
the paid evaluation hold in #4921/#4924 remains in force.

When activated, it reads a tenant-scoped asset, validates its modality, bounds the
download to 12 MiB, and supplies actual bytes to the existing OpenRouter dispatcher.
Audio uses `input_audio`; video uses `input_video` on the Responses API. See
[OpenRouter multimodal inputs](https://openrouter.ai/docs/guides/overview/multimodal/overview).
Existing BYOK resolution, attempt telemetry, usage accounting and provider
privacy restrictions apply. Unsupported files or unavailable providers fail;
there is no image fallback for audio.

The advisory rubric reports brief, visual, voice, audio, motion and editing
checks separately. Missing evidence is `not_assessed`; audio-only input cannot
establish visual quality. Findings include nullable timestamps, severity, an
artifact digest, configured judge, actual returned model when available and rubric
version. Provider-managed sampling does not establish frame-accurate timing.
All results require human review until media calibration exists.

No paid request or production media was used to verify this implementation.
Protocol and failure handling are tested with local fixtures and stub responses.
Model capability, perceptual accuracy, localization and cost on real clips remain
unverified. Human labels, held-out calibration and a separately authorized live
smoke run are required before approving content or changing defaults with it.
