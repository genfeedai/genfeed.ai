/**
 * What a tool does, in words a person outside Genfeed understands, for the
 * operations whose shared text is written for an agent that knows the
 * internals. Keyed by the original operation. The sentences on effects and
 * price stay the shared ones.
 */
export const SEPARATE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  analyze_clipper_project:
    'Find the strongest moments in a Library video from its transcript, as a new clip project. Upload the video first if it is not in the Library. Free. Read the progress with get_clipper_project and the moments with get_clipper_highlights.',
  attach_remix_analysis_source:
    'Choose the Library video of the same brand that a remix analyzes, or pass null to clear it. The link of the original post is kept. Starts no analysis and costs nothing.',
  create_remix_concept:
    'Save a remix idea for a brand from an imported post, or return the one already saved. Generates and publishes nothing.',
  enhance_prompt:
    'Preview an improved version of a prompt for an image or a video, using the settings of the brand. Costs 1 credit and generates no media. To use the returned prompt as it is, pass it to the generation with harness false. Some models add format instructions, so show the final prompt from the generation receipt.',
  get_ads_ad_insights:
    'Read the performance of one ad on a connected Meta, Google Ads, TikTok or X account.',
  get_ads_adset_insights:
    'Read the performance of one ad set or ad group on a connected Meta, Google Ads, TikTok or X account.',
  get_ads_discover:
    'Read the public competitor ads already saved in ads research, by keyword, platform, country and media type. Free, and starts no live search.',
  get_ads_search:
    'Search the Meta Ad Library or the TikTok Ads Library live by keyword, and save the ads found to ads research. Returns an id for each ad. The number of searches is limited.',
  get_clipper_highlights:
    'Read the moments found in the video of a clip project, and the status of the project.',
  get_generation_options:
    "List the models available for images, videos, music and image edits, with the prompt settings of the brand. With type, also returns the estimated credits and the credit balance. Generates and charges nothing. Without modelKey, the default model of the brand or organization is priced, or one picked automatically when none is saved: an image or a video then needs prompt. Voice needs text and voiceId. Credits null means there is no price, balance null means it could not be read, and 0 means it is empty. With type voice, lists the saved voices. For an avatar video made from audio, use type avatar, modelKey heygen/heygen-avatar-6 or heygen/heygen-avatar-6-turbo, and duration in seconds. providerEstimateUsd is what the provider bills, apart from Genfeed credits; with the organization's own provider key the credits are zero. The final price follows the length of the finished video.",
  get_remix_run:
    'Read a remix: its saved idea, the post it comes from, price quotes, scenes, progress and finished files.',
  get_workflow_templates:
    'List the catalog workflows, each with its key, inputs, outputs, number of variations and the price of one run. Pass query with the deliverable (such as a thumbnail) to find the workflow that makes it. Each workflow has its own tool, named run_ and its key with underscores: image-to-video is run_image_to_video.',
  propose_brief:
    'Show the person a card with the brief of a video or an image before it is generated: the hook, the scenes with their timing, the length, the format, the reference if there is one, and the rules of the brand kit. Generates nothing. The person agrees in the chat, and the card shows what to reply; then make it with generate_image or generate_video and pass the brief id as briefId. A yes to the brief does not approve shots: a video of more than one clip needs a shot plan first, with create_storyboard_video, and the person approves that plan separately. When the reference is a video of the organization, its scenes replace the ones you pass; reading them costs 2 credits, once per video.',
  quote_remix_generation:
    'Get the price of the next step of a remix and save it as a quote. Starts nothing. An image needs a model; text uses the standard one. A video or an avatar is quoted per step (analysis, generate or repair) and takes no model. Show the person the quote before starting. A provider account the organization connected with its own key may bill separately.',
  replace_storyboard_character:
    'Replace the character in one storyboard shot with the person or character in one to eight Library images. The sound of the shot is not kept and the lips may not match speech. Uses no credits at present.',
  repurpose_post:
    'Create a draft for another channel from a post. Mode deterministic adapts the caption length, hashtags, links and media to the rules of the channel at once; mode agent rewrites the text and puts the draft in the review queue. YouTube is available only in the Genfeed app. Never publishes or schedules.',
  run_clipper:
    'Make clips from the chosen moments of a clip project. Mode raw-cut cuts them from the source video. Mode avatar has an avatar present them, and needs avatarId and voiceId (HeyGen or Argil) or a character of the brand (GenfeedAI). For a HeyGen avatar, credits are reserved for the estimated length and the final price follows the finished length.',
  set_generation_settings:
    'Turn automatic prompt improvement on or off for the organization, or for a brand with brandId; null goes back to the inherited setting. Prices do not change. For a brand it also sets the default voice and avatar. defaultVoice takes voiceId for a saved voice, or externalVoiceId to save a voice from the ElevenLabs account the organization connected. defaultAvatar takes a digital twin from get_assets type digital_twin, which must be READY, and also uses its HeyGen voice as the default voice unless isTwinVoiceUsed is false.',
  start_remix_generation:
    'Start the remix step the person approved, with the quote from quote_remix_generation. Repeating an accepted call returns the same run and charges nothing more.',
  update_remix_concept:
    'Change a saved remix idea and how it is made. Pass the revision you read as expectedRevision: if it has changed since, nothing is saved. Generates nothing and leaves the imported post as it is.',
};
