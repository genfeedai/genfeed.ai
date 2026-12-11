# Content evaluation: evidence and remaining gaps

Research checked 2026-12-10. Implementation is described in
[content evals](content-evals.md), [native media assessment](content-media-assessment.md)
and [final-export QA](editor-remotion-export-qa.md). Related work: #12790.

Content needs several tests because “good” can mean different things. Technical
validity, perceptual defects, adherence to a brief, human preference and audience
response require separate evidence. A valid file, a high aesthetic score and a
successful campaign are different outcomes.

| Question | Appropriate evidence | Current software coverage |
| --- | --- | --- |
| Does it render and meet delivery requirements? | Decode, dimensions, duration, frame rate, loudness, peak, black/frozen spans | Final-export FFmpeg inspection retained with evaluated/unavailable state |
| Does it obey the brief and brand? | Observable assertions, approved references and human-calibrated judgments | Existing harness/rubrics, tenant-scoped brand context, explicit missing evidence |
| Does the image look correct? | Object/count/text/reference checks and perceptual inspection | Image and sampled-frame judges; usefulness still needs human calibration |
| Does the voice sound right? | Actual listening, script/phoneme correctness, pronunciation, delivery, noise and reference consistency | Native-media implementation exists internally; public activation and real listening evaluation remain held |
| Does the video move and edit well? | Temporal observation, audio, localized defects, narrative clarity and human preference | Export signals; advisory native judgment implementation; stills cannot approve the full video rubric |
| Does it work for its audience? | Publish-as-is/edit/reject labels; retention, completion and conversion experiments | Outcome units preserved; no invented mapping from editorial scores to engagement counts |

## Standards and research methods

Formal methods define particular measurements, not a universal “publish above
80/100” rule. [ITU-T P.910](https://www.itu.int/rec/T-REC-P.910) covers subjective
video quality. [ITU-T P.800](https://www.itu.int/rec/T-REC-P.800) provides controlled
speech listening methods. A model-generated naturalness score is not a listening
study conducted under those methods.

[ITU-R BS.1770](https://www.itu.int/rec/R-REC-BS.1770) defines programme loudness
and true-peak measurement. [EBU R128](https://tech.ebu.ch/publications/r128/)
provides broadcast loudness recommendations. A social delivery profile must select
its own appropriate targets; the broadcast target is not universal.
[ITU-R BT.1359](https://www.itu.int/rec/R-REC-BT.1359) addresses sound/vision timing.
Signal timestamps alone do not measure perceived lip sync.
[WCAG caption guidance](https://www.w3.org/WAI/WCAG22/Understanding/captions-prerecorded.html)
also requires meaningful non-speech sounds and speaker identification where needed.
Declared caption cues do not prove the rendered text is accurate, legible or unobscured.

Research benchmarks supply useful components. [GenEval](https://github.com/djghosh13/geneval)
tests compositional image requirements; [TIFA](https://tifa-benchmark.github.io/)
decomposes faithfulness into visual questions. [ImageReward](https://github.com/zai-org/ImageReward)
learns human image preference. [VBench](https://github.com/Vchitect/VBench) and
[VBench 2.0](https://vchitect.github.io/VBench-2.0-project/) assess generated-video
capabilities. [ViSQOL](https://github.com/google/visqol) measures audio degradation
with a reference. None establishes commercial effectiveness or replaces validation
on the intended brands, languages and formats.

[OpenAI evaluation guidance](https://developers.openai.com/api/docs/guides/evaluation-best-practices)
supports task-specific datasets, continuous evaluation and calibration against human
judgments, with controls for model-judge bias. For audience effectiveness,
[controlled experimentation](https://www.microsoft.com/en-us/research/publication/online-experimentation-at-microsoft/)
is a separate method; views and CTR also vary with audience, distribution, spend,
timing and offer.

## Watching, listening and assessing rhythm

A frame can reveal composition, visible text, identity and some artifacts. Sparse
frames cannot establish speech, continuous movement, exact transitions or lip sync.
A transcript reveals words; it does not establish acoustic delivery. Native media
judges must report their observed modality and sampling limitations.

Rhythm observations include shot-length distribution, cut density, pauses, caption
dwell and optional music-beat offsets. They describe the edit; they do not prove
that faster cuts or beat matching improve it. Judge rhythm against the brief and
use blinded human comparisons of pacing, clarity and narrative arc. Precise
speech/caption alignment, rendered-text inspection and measured AV synchronization
need additional validated evidence; the current export report leaves those claims
unestablished.

## What still requires evidence or activation

The software now distinguishes unavailable assessment from poor content, preserves
actual transport inputs, records final-export signals, supports offline media-human
calibration and compares matched reports with uncertainty. The requested AGY Neon 4
high review checked the source-backed audit; final implementations were verified
with local artifacts and stubbed provider boundaries.

The paid-run hold remains. No real human calibration, provider capability test,
full-clip accuracy measurement, rare severe-defect escape estimate, localization
validation or audience-lift experiment was performed. There is no basis to activate
a calibrated production gate or change a model default from these tests. The native
media action remains unexposed pending a separate activation decision.

Before such activation, use consented or synthetic media, independent human ratings,
held-out tasks and reversed-order repeats. Pin the observed judge/model, rubric,
preprocessing and fixture identities. Review defect precision/recall, severe escapes,
coverage, cost and uncertainty by modality, brand, language and format. Provider model
names are observed identifiers, not a guarantee of immutable weights. Preserve human
review where coverage or calibration is missing. Run audience comparisons separately.
