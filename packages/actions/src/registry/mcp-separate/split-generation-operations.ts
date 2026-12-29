import type { McpSplitToolSpec } from '../../interfaces/mcp-separate-tool.interface';

const GENERATION_FIELDS = ['brandId', 'prompt', 'model', 'harness'] as const;
const REVISION = ['brandId', 'runId', 'expectedRevision'] as const;

export const GENERATION_SPLIT_TOOLS: readonly McpSplitToolSpec[] = [
  {
    executes: 'generate',
    picker: 'type',
    reference: 'the generate_ tools',
    operations: [
      {
        value: 'image',
        name: 'generate_image',
        notes: {
          prompt: 'What the image shows.',
        },
        description:
          'Generate one or more new images from a prompt and save them to the Library. Uses credits. Call propose_brief first and wait for the person to agree.',
        fields: [
          ...GENERATION_FIELDS,
          'aspectRatio',
          'resolution',
          'outputs',
          'references',
          'characterHandles',
          'briefId',
          'keepWording',
          'idempotencyKey',
          'transparentBackground',
          'brandLayer',
          'brandMode',
          'requestedSkillSlugs',
          'selectedContext',
          'structuredPrompt',
        ],
        required: ['prompt'],
      },
      {
        value: 'video',
        name: 'generate_video',
        notes: {
          prompt: 'What happens in the clip.',
        },
        description:
          'Generate a new video clip from a prompt, turn a still image into a video, or edit an existing Library video. Uses credits. Call propose_brief first and wait for the person to agree. A clip longer than the model supports is refused.',
        fields: [
          ...GENERATION_FIELDS,
          'aspectRatio',
          'resolution',
          'duration',
          'references',
          'characterHandles',
          'imageUrl',
          'audioUrl',
          'endFrame',
          'isDraft',
          'sourceVideoId',
          'videoReferences',
          'briefId',
          'isSeparateVideo',
          'keepWording',
          'idempotencyKey',
          'brandMode',
          'requestedSkillSlugs',
          'selectedContext',
          'structuredPrompt',
        ],
        required: ['prompt'],
      },
      {
        value: 'voice',
        name: 'generate_voiceover',
        notes: {
          prompt: 'The exact text to speak.',
          voiceId:
            'Voice id from get_assets type voice, or a catalog voice id.',
          isVerbatim:
            'Defaults to true and speaks the prompt word for word. Pass false to polish the cadence.',
        },
        description:
          "Turn text into spoken audio with a saved or catalog voice. Uses credits; an ElevenLabs voice runs on the organization's own ElevenLabs account, which bills it.",
        fields: [
          'brandId',
          'prompt',
          'voiceId',
          'isVerbatim',
          'harness',
          'brandMode',
          'structuredPrompt',
        ],
        required: ['prompt'],
      },
      {
        value: 'music',
        name: 'generate_music',
        notes: {
          prompt: 'The style, mood, instruments and genre.',
          duration: 'Seconds, 10 to 300.',
        },
        description:
          'Generate a music track from a description of its style, mood and instruments. Uses credits.',
        fields: [
          ...GENERATION_FIELDS,
          'duration',
          'brandMode',
          'structuredPrompt',
        ],
        required: ['prompt'],
      },
      {
        value: 'avatar',
        name: 'generate_avatar_video',
        notes: {
          prompt:
            'The topic of the video, or the exact words to speak when isVerbatim is true. Required unless audioIngredientId is given.',
          voiceId:
            'Voice id from get_assets type voice. Omit to use the brand default voice.',
          isVerbatim:
            'True speaks the prompt as written. False or omitted writes a script from the topic.',
        },
        description:
          "Generate a video of an avatar or digital twin speaking a script, a topic or saved narration. Uses credits; a connected HeyGen account and an ElevenLabs voice are billed by the provider to the organization's own account.",
        fields: [
          'brandId',
          'prompt',
          'model',
          'aspectRatio',
          'photoIngredientId',
          'audioIngredientId',
          'motion',
          'voiceId',
          'isVerbatim',
        ],
        requiredOneOf: ['prompt', 'audioIngredientId'],
      },
    ],
  },
  {
    executes: 'transform_media',
    picker: 'operation',
    reference: 'the media editing tools',
    operations: [
      {
        value: 'edit',
        name: 'edit_image',
        notes: {
          prompt: 'What to change.',
          model:
            'An image-edit model key from get_generation_options. Omit for the default.',
          aspectRatio: 'FLUX.3 only. auto matches the first source image.',
        },
        description:
          'Change a Library image by following an instruction, such as removing an object or changing the background. Saves a new image and keeps the original. Uses credits.',
        fields: [
          'brandId',
          'imageId',
          'prompt',
          'model',
          'references',
          'resolution',
          'aspectRatio',
          'maskId',
          'size',
          'outputs',
          'seed',
        ],
        required: ['imageId', 'prompt'],
      },
      {
        value: 'reframe',
        name: 'reframe_image',
        notes: {
          aspectRatio:
            'Target ratio: 1:1, 16:9, 9:16, 4:3 or 3:4. Default 1:1.',
        },
        description:
          'Re-crop a Library image to another aspect ratio. Saves a new image. Uses credits.',
        fields: ['brandId', 'imageId', 'aspectRatio'],
        required: ['imageId'],
      },
      {
        value: 'upscale',
        name: 'upscale_media',
        notes: {
          model:
            'With videoId: a video-upscale model key from get_generation_options. Omit for the default.',
          videoId:
            'Library id of a finished video to upscale, from get_assets type video. Give imageUrl or videoId, not both.',
        },
        description:
          'Increase the resolution of an image or a finished Library video. Uses credits; for a video, read the price first with quote_video_upscale.',
        fields: [
          'brandId',
          'imageUrl',
          'videoId',
          'model',
          'targetResolution',
          'targetFps',
        ],
      },
      {
        value: 'upscale_quote',
        name: 'quote_video_upscale',
        notes: {
          model:
            'A video-upscale model key from get_generation_options. Omit for the default.',
          videoId:
            'Library id of the finished video, from get_assets type video.',
        },
        description:
          'Read how many credits upscaling a Library video would use. Free, and starts nothing.',
        fields: [
          'brandId',
          'videoId',
          'model',
          'targetResolution',
          'targetFps',
        ],
        required: ['videoId'],
        isReadOnly: true,
      },
      {
        value: 'merge',
        name: 'merge_videos',
        description:
          'Join two or more Library videos into one, with optional transitions, captions, resizing and background music.',
        fields: [
          'brandId',
          'ids',
          'isBeatSyncEnabled',
          'beatSyncCutStrategy',
          'isCaptionsEnabled',
          'isMuteVideoAudio',
          'isResizeEnabled',
          'music',
          'musicVolume',
          'transition',
          'transitionDuration',
        ],
        required: ['ids'],
      },
      {
        value: 'translate',
        name: 'dub_video',
        notes: {
          videoId:
            'Library id of the finished video to dub, from get_assets type video.',
          languages: 'Languages to dub into, as ISO 639-1 codes.',
        },
        description:
          "Dub a finished Library video into other languages with the speaker's own voice. Makes one new video per language in the organization's own HeyGen account, which HeyGen bills.",
        fields: ['brandId', 'videoId', 'languages'],
        required: ['videoId', 'languages'],
      },
      {
        value: 'digital_twin',
        name: 'create_digital_twin',
        notes: {
          videoId:
            'Library id of a recording of the person asking, or of someone who gave permission, from get_assets type video. For another person, subject external, name and hasSubjectPermission true are required.',
        },
        description:
          "Create a digital twin, an avatar with a cloned voice, from a Library recording of the person asking or of someone who gave permission. Uses the organization's own HeyGen account and returns a link where the person on camera records their consent.",
        fields: [
          'brandId',
          'videoId',
          'name',
          'subject',
          'hasSubjectPermission',
          'isRecordingKept',
        ],
        required: ['videoId'],
      },
      {
        value: 'digital_twin_consent',
        name: 'renew_digital_twin_consent_link',
        notes: {
          twinId:
            'Twin id from create_digital_twin or get_assets type digital_twin.',
        },
        description:
          'Get a new 24-hour consent link for a digital twin whose earlier link expired or was rejected.',
        fields: ['brandId', 'twinId'],
        required: ['twinId'],
      },
      {
        value: 'segment_image',
        name: 'cut_out_image_subject',
        notes: {
          prompt: 'The subject to cut out, in words.',
        },
        description:
          'Cut a subject out of a Library image, or make a mask of it. Sends the image to fal. Pass maximumCredits 0 to read the price without starting.',
        fields: [
          'brandId',
          'imageId',
          'prompt',
          'pointPrompts',
          'boxPrompts',
          'applyMask',
          'maximumCredits',
        ],
        required: ['imageId'],
      },
      {
        value: 'segment_video',
        name: 'cut_out_video_subject',
        notes: {
          prompt: 'The subject to cut out, in words.',
          videoId: 'Library id of the video, from get_assets type video.',
        },
        description:
          'Track a subject through a Library video and cut it out, or make a mask of it. Sends the video to fal. Pass maximumCredits 0 to read the price without starting.',
        fields: [
          'brandId',
          'videoId',
          'prompt',
          'pointPrompts',
          'boxPrompts',
          'applyMask',
          'maximumCredits',
        ],
        required: ['videoId'],
      },
      {
        value: 'video_sfx',
        name: 'add_video_sound_effects',
        notes: {
          prompt: 'What the sound should be like.',
          videoId: 'Library id of the video, from get_assets type video.',
        },
        description:
          'Generate sound effects that match what happens in a Library video. Sends the video to fal. Pass maximumCredits 0 to read the price without starting.',
        fields: [
          'brandId',
          'videoId',
          'prompt',
          'soundDuration',
          'maximumCredits',
        ],
        required: ['videoId'],
      },
      {
        value: 'transform_status',
        name: 'check_media_edit',
        notes: {
          jobId: 'The job id the cut-out or sound-effects tool returned.',
        },
        description:
          'Check a cut-out or sound-effects job by its job id and collect the finished file.',
        fields: ['brandId', 'jobId'],
        required: ['jobId'],
      },
    ],
  },
  {
    executes: 'storyboard_video',
    picker: 'action',
    reference: 'create_storyboard_video',
    notes: {
      runId: 'Id of the storyboard video.',
      expectedRevision: 'Revision of the video, from get_storyboard_video.',
      entryId:
        'For stage assets: the reference entry id, from get_storyboard_video.',
      assetAction:
        'For stage assets. variants: new candidates. angles: the chosen image from other angles. sheet: one image of a prop or product from four sides, from its photos. costume: the real person dressed in the chosen costume. edit: change the chosen place (instruction).',
      shotIds:
        'For stages stills, draft and final: these shots. Omit for every shot that needs it.',
      count: 'For assetAction variants: how many.',
      angles: 'For assetAction angles: for example "the back", "left profile".',
      shots:
        'Shots to change, by id from get_storyboard_video. Omitted fields stay.',
    },
    operations: [
      {
        value: 'create',
        name: 'create_storyboard_video',
        description:
          'Start a realistic shot-by-shot video from an idea, a script or a shot list. Creates the project only; nothing is rendered.',
        fields: [
          'brandId',
          'clientRequestId',
          'brief',
          'format',
          'runtimeBudgetSeconds',
          'styleReferenceAssetIds',
          'cast',
        ],
        required: ['brandId', 'clientRequestId', 'brief'],
        isDestructive: false,
      },
      {
        value: 'get',
        name: 'get_storyboard_video',
        description:
          'Read a storyboard video: its shots, stills, drafts, final renders, checks and reference images.',
        fields: ['brandId', 'runId'],
        required: ['brandId', 'runId'],
        isReadOnly: true,
      },
      {
        value: 'draft_plan',
        name: 'draft_storyboard_video_shots',
        notes: {
          instruction: 'How to revise the shots.',
        },
        description:
          'Write or rewrite the shots of a storyboard video, following an optional instruction.',
        fields: [...REVISION, 'instruction', 'shotCount'],
        required: REVISION,
      },
      {
        value: 'reverse',
        name: 'copy_storyboard_structure',
        description:
          "Read a Library video or image and turn its structure into original shots for a storyboard video. A video replaces the project's shots.",
        fields: [...REVISION, 'assetId'],
        required: [...REVISION, 'assetId'],
      },
      {
        value: 'edit_shots',
        name: 'edit_storyboard_video_shots',
        description:
          'Change individual shots of a storyboard video, such as the action, dialogue, length or sound, or remove shots.',
        fields: [...REVISION, 'shots', 'removeShotIds'],
        required: REVISION,
      },
      {
        value: 'assets',
        name: 'edit_storyboard_video_references',
        description:
          'Add, change or remove the reference people, costumes, props and places a storyboard video keeps consistent.',
        fields: [...REVISION, 'entries', 'removeEntryIds'],
        required: REVISION,
      },
      {
        value: 'approve_plan',
        name: 'approve_storyboard_video_shots',
        description:
          'Lock the shots of a storyboard video so they can be priced and rendered. Call it only after the person approves them.',
        fields: REVISION,
        required: REVISION,
      },
      {
        value: 'quote',
        name: 'quote_storyboard_video_stage',
        notes: {
          instruction: 'For assetAction edit: how to change the chosen place.',
        },
        description:
          'Get the credit price of one stage of a storyboard video, and the inputHash that start_storyboard_video needs. Starts nothing.',
        fields: [
          ...REVISION,
          'stage',
          'shotIds',
          'entryId',
          'assetAction',
          'count',
          'angles',
          'instruction',
        ],
        required: [...REVISION, 'stage'],
        isReadOnly: true,
      },
      {
        value: 'estimate',
        name: 'estimate_storyboard_video_cost',
        description:
          'Read how many credits the remaining stills, drafts and final shots of a storyboard video would use.',
        fields: REVISION,
        required: REVISION,
        isReadOnly: true,
      },
      {
        value: 'reconcile',
        name: 'collect_storyboard_video_renders',
        description:
          'Collect the finished images and renders of a storyboard video and check new final shots.',
        fields: ['brandId', 'runId'],
        required: ['brandId', 'runId'],
      },
      {
        value: 'assemble',
        name: 'open_storyboard_video_in_editor',
        description:
          'Put the checked final shots of a storyboard video together as an Editor project.',
        fields: ['brandId', 'runId'],
        required: ['brandId', 'runId'],
      },
    ],
  },
  {
    executes: 'ad_versions',
    picker: 'action',
    reference: 'quote_ad_versions',
    notes: {
      runId: 'Id of the run of versions.',
      sourceVideoId: 'The original video.',
      versionId: 'Id of the version, from get_ad_versions.',
      isKept: 'True to pick the version, false to undo.',
    },
    operations: [
      {
        value: 'quote',
        name: 'quote_ad_versions',
        description:
          'Get the credit price of versions of a finished ad or video in other languages and with other people, the video model that would make them, and the inputHash that start_ad_versions needs. Starts nothing.',
        fields: ['brandId', 'selection'],
        required: ['brandId', 'selection'],
        isReadOnly: true,
      },
      {
        value: 'list',
        name: 'list_ad_versions',
        description:
          'List the runs of versions already made from one ad or video, newest first.',
        fields: ['brandId', 'sourceVideoId'],
        required: ['brandId', 'sourceVideoId'],
        isReadOnly: true,
      },
      {
        value: 'get',
        name: 'get_ad_versions',
        description:
          'Collect the finished versions of an ad and show the state of each one, with its Library asset id.',
        fields: ['brandId', 'runId'],
        required: ['brandId', 'runId'],
      },
      {
        value: 'keep',
        name: 'keep_ad_version',
        description:
          'Mark a finished version of an ad as picked, or undo it. Posts nothing.',
        fields: ['brandId', 'runId', 'versionId', 'isKept'],
        required: ['brandId', 'runId', 'versionId', 'isKept'],
      },
    ],
  },
  {
    executes: 'storyboard_slideshow',
    picker: 'action',
    reference: 'get_slideshow',
    notes: {
      runId: 'Id of the slideshow.',
      expectedRevision: 'Revision of the slideshow, from get_slideshow.',
      slides:
        'Slides to change, by id from get_slideshow. Omitted fields stay.',
    },
    operations: [
      {
        value: 'create',
        name: 'create_slideshow',
        description:
          'Start a photo slideshow, a swipeable carousel for Instagram, TikTok or LinkedIn, from an idea. Creates the project only; no image is generated.',
        fields: [
          'brandId',
          'clientRequestId',
          'brief',
          'styleReferenceAssetIds',
          'cast',
        ],
        required: ['brandId', 'clientRequestId', 'brief'],
        isDestructive: false,
      },
      {
        value: 'get',
        name: 'get_slideshow',
        description: 'Read a slideshow, its slides and any draft post.',
        fields: ['brandId', 'runId'],
        required: ['brandId', 'runId'],
        isReadOnly: true,
      },
      {
        value: 'draft_plan',
        name: 'draft_slideshow_slides',
        description:
          'Write or rewrite the slides of a slideshow, following an optional instruction.',
        fields: [...REVISION, 'instruction'],
        required: REVISION,
      },
      {
        value: 'edit_slides',
        name: 'edit_slideshow_slides',
        description:
          'Change the slide text, title, caption or swipe order of a slideshow. Slides left out of the order are removed.',
        fields: [...REVISION, 'title', 'caption', 'slides', 'order'],
        required: REVISION,
      },
      {
        value: 'approve_plan',
        name: 'approve_slideshow_slides',
        description:
          'Lock the slides of a slideshow so their images can be priced and generated. Call it only after the person approves them.',
        fields: REVISION,
        required: REVISION,
      },
      {
        value: 'quote',
        name: 'quote_slideshow_images',
        description:
          'Get the credit price of the slide images of a slideshow, and the inputHash that start_storyboard_slideshow needs. Starts nothing.',
        fields: [...REVISION, 'slideIds'],
        required: REVISION,
        isReadOnly: true,
      },
      {
        value: 'reconcile',
        name: 'collect_slideshow_images',
        description: 'Collect the finished slide images of a slideshow.',
        fields: ['brandId', 'runId'],
        required: ['brandId', 'runId'],
      },
      {
        value: 'save_draft_post',
        name: 'save_slideshow_as_draft_post',
        description:
          'Save one draft post with the slides of a slideshow in order. Publishes nothing.',
        fields: REVISION,
        required: REVISION,
      },
    ],
  },
  {
    executes: 'storyboard_long_form',
    picker: 'action',
    reference: 'get_long_video',
    notes: {
      runId: 'Id of the long video.',
      expectedRevision: 'Revision of the long video, from get_long_video.',
      segments:
        'Segments to change, by id from get_long_video. Omitted fields stay.',
      cutaways:
        'Cutaway briefs to change, by id from get_long_video. A new brief drops its old still.',
      cutawayIds:
        'For stage cutaways: these cutaways. Omit for every cutaway without footage.',
      faceless:
        'Make a voiceover over B-roll stills with captions and no presenter on screen. voiceId is a saved voice from get_generation_options (type voice); format defaults to 9:16. The animatic stage is then the final voiceover, the presenter stage is not used, and open_long_video_in_editor with track final opens the finished edit.',
    },
    operations: [
      {
        value: 'create',
        name: 'create_long_video',
        description:
          'Start a long presenter video, or a voiceover video without a presenter, from a transcript or notes. Creates the project only; nothing is rendered.',
        fields: ['brandId', 'clientRequestId', 'brief', 'faceless'],
        required: ['brandId', 'clientRequestId', 'brief'],
        isDestructive: false,
      },
      {
        value: 'get',
        name: 'get_long_video',
        description: 'Read a long video project, its script and its renders.',
        fields: ['brandId', 'runId'],
        required: ['brandId', 'runId'],
        isReadOnly: true,
      },
      {
        value: 'draft_plan',
        name: 'draft_long_video_script',
        description:
          'Write or rewrite the script of a long video, following an optional instruction.',
        fields: [...REVISION, 'instruction'],
        required: REVISION,
      },
      {
        value: 'edit_script',
        name: 'edit_long_video_script',
        description:
          'Change the narration or the cutaway descriptions of a long video.',
        fields: [...REVISION, 'segments', 'cutaways'],
        required: REVISION,
      },
      {
        value: 'approve_plan',
        name: 'approve_long_video_script',
        description:
          'Lock the script of a long video so it can be priced and rendered. Call it only after the person approves it.',
        fields: REVISION,
        required: REVISION,
      },
      {
        value: 'quote',
        name: 'quote_long_video_stage',
        description:
          'Get the credit price of one stage of a long video, and the inputHash that start_storyboard_long_form needs. Starts nothing.',
        fields: [...REVISION, 'stage', 'cutawayIds'],
        required: [...REVISION, 'stage'],
        isReadOnly: true,
      },
      {
        value: 'estimate',
        name: 'estimate_long_video_cost',
        description:
          'Read how many credits the remaining stages of a long video would use.',
        fields: REVISION,
        required: REVISION,
        isReadOnly: true,
      },
      {
        value: 'translate',
        name: 'translate_long_video',
        description:
          'Copy a long video project into a new one with its script in another language.',
        fields: [...REVISION, 'clientRequestId', 'language'],
        required: [...REVISION, 'clientRequestId', 'language'],
        isDestructive: false,
      },
      {
        value: 'reconcile',
        name: 'collect_long_video_renders',
        description: 'Collect the finished renders of a long video.',
        fields: ['brandId', 'runId'],
        required: ['brandId', 'runId'],
      },
      {
        value: 'assemble',
        name: 'open_long_video_in_editor',
        description:
          'Open the draft or finished edit of a long video as an Editor project.',
        fields: ['brandId', 'runId', 'track'],
        required: ['brandId', 'runId'],
      },
    ],
  },
];
