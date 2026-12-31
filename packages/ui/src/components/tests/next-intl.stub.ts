import { createElement, Fragment, type ReactNode } from 'react';

type MessageNode = string | { readonly [key: string]: MessageNode };

export type MessageCatalog = Readonly<Record<string, MessageNode>>;

const CARDINAL_PLURAL_PATTERN =
  /\{(\w+),\s*plural,\s*((?:[^{}]*\{[^{}]*\})+[^{}]*)\}/g;
const PLURAL_CLAUSE_PATTERN =
  /(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g;
const SELECT_PATTERN = /\{(\w+),\s*select,\s*((?:[^{}]*\{[^{}]*\})+[^{}]*)\}/g;
const SELECT_CLAUSE_PATTERN = /(\w+)\s*\{([^{}]*)\}/g;

function selectPluralClause(body: string, value: number): string | undefined {
  const clauses = new Map<string, string>();

  for (const [, selector, text] of body.matchAll(PLURAL_CLAUSE_PATTERN)) {
    clauses.set(selector, text);
  }

  // ICU resolves an exact `=N` clause before the keyword categories.
  return (
    clauses.get(`=${value}`) ??
    (value === 1 ? clauses.get('one') : undefined) ??
    clauses.get('other')
  );
}

function selectClause(body: string, value: string): string | undefined {
  const clauses = new Map<string, string>();

  for (const [, selector, text] of body.matchAll(SELECT_CLAUSE_PATTERN)) {
    clauses.set(selector, text);
  }

  return clauses.get(value) ?? clauses.get('other');
}

function interpolateMessage(
  message: string,
  values?: Record<string, string | number>,
): string {
  const withPlurals = message.replace(
    CARDINAL_PLURAL_PATTERN,
    (token, name: string, body: string) => {
      const value = values?.[name];

      if (typeof value !== 'number') {
        return token;
      }

      const selected = selectPluralClause(body, value);

      return selected === undefined
        ? token
        : selected.replaceAll('#', String(value));
    },
  );

  const withSelects = withPlurals.replace(
    SELECT_PATTERN,
    (token, name: string, body: string) => {
      const value = values?.[name];

      return value === undefined
        ? token
        : (selectClause(body, String(value)) ?? token);
    },
  );

  const withNumbers = withSelects.replace(
    /\{(\w+),\s*number\}/g,
    (token, name: string) => {
      const value = values?.[name];

      return typeof value === 'number' ? value.toLocaleString('en') : token;
    },
  );

  return withNumbers.replace(/\{(\w+)\}/g, (token, name: string) =>
    values?.[name] === undefined ? token : String(values[name]),
  );
}

/**
 * Creates the `useTranslations` test double used by shared UI packages.
 *
 * The caller owns the catalog. Host-app tests pass the real message tree,
 * while package tests pass only the messages their package contract renders.
 * Missing keys return their full path so absent fixtures fail visibly instead
 * of producing a misleading blank label.
 *
 * One translator per namespace is reused across calls, like next-intl's own
 * `useTranslations`, so a component that lists `translate` in a hook
 * dependency array does not re-run that hook on every render under test.
 */
export function createTranslateFromCatalog(catalog: MessageCatalog) {
  type Translator = ((
    key: string,
    values?: Record<string, string | number>,
  ) => string) & {
    rich: (
      key: string,
      values?: Record<
        string,
        string | number | ((chunks: ReactNode) => ReactNode)
      >,
    ) => ReactNode;
  };
  const translators = new Map<string, Translator>();

  return (namespace: string) => {
    const cached = translators.get(namespace);
    if (cached) {
      return cached;
    }

    const translate = (
      key: string,
      values?: Record<string, string | number>,
    ): string => {
      const path = `${namespace}.${key}`;
      let node: MessageNode = catalog;

      for (const segment of path.split('.')) {
        if (typeof node === 'string') {
          return path;
        }

        const next: MessageNode | undefined = node[segment];

        if (next === undefined) {
          return path;
        }

        node = next;
      }

      if (typeof node !== 'string') {
        return path;
      }

      return interpolateMessage(node, values);
    };

    // `<tag>text</tag>` in a message becomes the node the caller's `tag` function returns.
    const rich: Translator['rich'] = (key, values) => {
      const plain: Record<string, string | number> = {};
      for (const [name, value] of Object.entries(values ?? {})) {
        if (typeof value !== 'function') {
          plain[name] = value;
        }
      }

      const text = translate(key, plain);
      const nodes: ReactNode[] = [];
      let cursor = 0;

      for (const match of text.matchAll(/<(\w+)>([^<]*)<\/\1>/g)) {
        const [token, tag, chunks] = match;
        const render = values?.[tag];
        nodes.push(text.slice(cursor, match.index));
        nodes.push(
          createElement(
            Fragment,
            { key: nodes.length },
            typeof render === 'function' ? render(chunks) : chunks,
          ),
        );
        cursor = (match.index ?? 0) + token.length;
      }

      nodes.push(text.slice(cursor));
      return createElement(Fragment, null, ...nodes);
    };
    const translator: Translator = Object.assign(translate, { rich });

    translators.set(namespace, translator);
    return translator;
  };
}

const UI_TEST_MESSAGES = {
  common: {
    settings: {
      profile: {
        rail: {
          label: 'Rail',
          reset: 'Reset rail to default',
        },
      },
    },
    appRail: {
      apps: 'Apps',
      launcher: 'Apps',
      search: 'Search apps',
      noApps: 'No apps installed yet.',
      noMatches: 'No matching apps.',
      pin: 'Pin {app}',
      unpin: 'Unpin {app}',
      more: 'More apps',
      noMoreApps: 'Every app is on your rail.',
      moveUp: 'Move {app} up',
      moveDown: 'Move {app} down',
      unpinned: '{app} removed from your rail.',
      homeTitle: 'Home app',
      homeDescription: 'The app you land on after signing in.',
      homeDefault: 'Default ({app})',
      saveFailed:
        'Could not save your pinned apps. They will be sent again on your next change.',
      reordered: '{app} moved to position {position} of {total}.',
      navigation: 'App navigation',
      goTo: 'Go to {app}',
      opening: 'Opening app.',
      locked: '{app} — locked. Generate your first asset to unlock.',
      onboardingLocked: 'Opens once you finish onboarding.',
      workspaceBadge:
        '{count, plural, one {# unread task needing attention} other {# unread tasks needing attention}}',
      agent: {
        label: 'Agent',
        description: 'Ask and execute.',
      },
      workspace: {
        label: 'Workspace',
        description: 'Command center.',
      },
      playground: {
        label: 'Playground',
        description: 'Generate and iterate on assets.',
      },
      storyboard: {
        label: 'Storyboard',
        description: 'Plan scenes and shots.',
      },
      turbo: {
        label: 'Turbo',
        description: 'Produce content in volume.',
      },
      motion: {
        label: 'Motion',
        description: 'Compose animated visuals.',
      },
      clipper: {
        label: 'Clipper',
        description: 'Cut highlights from long videos.',
      },
      editor: {
        label: 'Editor',
        description: 'Finish videos on a timeline.',
      },
      library: {
        label: 'Library',
        description: 'Use source assets.',
      },
      publishing: {
        label: 'Publishing',
        description: 'Drafts and posts.',
      },
      messages: {
        label: 'Messages',
        description: 'Reply to audience.',
      },
      discovery: {
        label: 'Trends',
        description: 'Find winners.',
      },
      analytics: {
        label: 'Analytics',
        description: 'Measure results.',
      },
      ads: {
        label: 'Ads',
        description: 'Run your ads.',
      },
      automation: {
        label: 'Automation',
        description: 'Run workflows.',
      },
      admin: {
        label: 'Admin',
        description: 'Platform management.',
      },
      adminBack: {
        label: 'Back',
        description: 'Leave Admin and return to your workspace.',
      },
    },
    sidebar: {
      collapse: 'Collapse sidebar',
      expand: 'Expand sidebar',
      search: 'Search',
    },
    windowChrome: {
      back: 'Back',
      forward: 'Forward',
    },
    contextSidebar: {
      close: 'Close details',
      collapse: 'Collapse details',
      expand: 'Expand details',
      open: 'Open details',
    },
    libraryCanvas: {
      fit: 'Fit',
      fitBoard: 'Fit board',
      loading: 'Loading… {count} so far',
      noPreview: 'No preview',
      videoBadge: 'Video',
    },
    selectionActions: {
      count: '{count} selected',
      download: 'Download',
      merge: 'Merge',
    },
    videoRetention: {
      title: 'Video expired',
      description:
        'Videos that were never posted are removed after {payg} days on pay-as-you-go and {subscriber} days on a subscription.',
    },
    libraryRetry: {
      genericFailureReason: 'Generation failed.',
      retry: 'Retry',
      retryAriaLabel: 'Retry generation',
      moveToTrash: 'Move to Trash',
      restore: 'Restore',
    },
    modelProviderContract: {
      discoveredAtLabel: 'Discovered:',
      empty: 'No reviewed or pending provider contract is stored yet.',
      error: 'Provider contract details could not be loaded.',
      familyLabel: 'Family:',
      field: {
        default: 'default {value}',
        inPromptBar: 'In prompt bar',
        maximum: 'max {value}',
        minimum: 'min {value}',
        notInPromptBar: 'Not in prompt bar',
        required: 'required',
        structuredValue: 'structured value',
      },
      inputSchema: 'Input schema',
      lastSeenLabel: 'Last seen:',
      loading: 'Loading contract details…',
      noTopLevelFields: 'No top-level fields.',
      outputSchema: 'Output schema',
      pendingReview: 'Pending review',
      pricingLabel: 'Pricing:',
      reviewedRuntime: 'Reviewed runtime',
      title: 'Provider contract',
      unmappedInputs:
        'The prompt bar cannot set {count} of these inputs ({blocking} required).',
      versionLabel: 'Version:',
    },
    previews: {
      approximatePreview: 'Approximate preview',
      emptyCaption: 'No caption yet',
      firstComment: 'First comment',
      mediaAlt: 'Post media',
    },
  },
  agent: {
    composerToolbar: {
      addContext: 'Add context',
      attachFiles: 'Attach files',
      referenceLabel: 'Reference',
      referenceLibrary: 'Reference library content',
    },
    generationSetup: {
      lookPreviewAria: '{field} preview',
      lookPreviewImageAlt: '{label} example',
      lookPreviewExample: 'Illustrative example',
      lookPreviewHint: 'Highlight an option to preview it.',
      lookPreviewUnavailable: 'No example image saved for this option.',
      agentPick: 'Agent pick',
      applyPreset: 'Apply preset {label}',
      aspectFollowsSource:
        'This model sizes the video from your source image, so the result follows that image and may not match the ratio you pick.',
      aspectRatio: 'Aspect ratio',
      auto: 'Auto',
      modeDraft: 'Draft',
      modeEdit: 'Edit',
      resetToAgent: 'Reset {field}',
      moreSetup: 'More setup',
      brand: 'Brand',
      addLogo: 'Add logo',
      headline: 'Headline',
      headlinePlaceholder: 'Exact words on the picture',
      brandLayerNote:
        'Placed on a copy. The clean picture stays in your Library.',
      brandVoice: 'Brand voice',
      configureSection: 'Configure {section}',
      current: 'Current',
      customize: 'Customize',
      customizeSetup: 'Customize setup',
      deletePreset: 'Delete preset {label}',
      duration: 'Duration',
      durationSeconds: '{seconds}s',
      editField: 'Edit {field}',
      generationControls: 'Generation controls',
      identityRetryAria: 'Retry HeyGen identities',
      generationType: 'Generation type',
      generationTypeTrigger: 'Generation type: {type}',
      instrumental: 'Instrumental',
      loadingPresets: 'Loading presets…',
      look: 'Look',
      lyrics: 'Lyrics',
      lyricsPlaceholder: 'Optional — verses, chorus, structure',
      model: 'Model',
      noMatches: 'No matches',
      noMatchingFields: 'No matching fields',
      noPresets: 'No saved presets yet.',
      off: 'Off',
      on: 'On',
      output: 'Output',
      outputs: 'Outputs',
      platformDefault: 'Default',
      presets: 'Presets',
      promptGallery: 'Prompt gallery',
      promptEnhance: 'Prompt enhance',
      promptTools: 'Prompt tools',
      resetToDefaults: 'Reset to defaults',
      searchField: 'Search {field}',
      searchFieldPlaceholder: 'Search {field}…',
      searchFields: 'Search fields…',
      savedPresets: 'Saved',
      searchSetupFields: 'Search setup fields',
      style: 'Style',
      stylePlaceholder: 'e.g. synthwave, upbeat, 80s retro',
      text: 'Text',
      type: 'Type',
      unpinPreset: 'Unpin preset',
    },
    postingSets: {
      cancel: 'Cancel',
      disconnected: 'Disconnected',
      expanding: 'Expanding posting set…',
      label: 'Posting set',
      none: 'No posting set',
      placeholder: 'Apply a saved set',
      save: 'Save set',
      saveLabel: 'Save Set',
      savePlaceholder: 'Set name',
      saving: 'Saving…',
      selectAria: 'Saved posting set',
      signatures: 'Posting signature',
    },
    postSidebarSchedule: {
      localTimezone: 'Local timezone',
      chooseDateTime: 'Choose a date and time',
      connectChannel: 'Connect a channel to publish',
      connectChannelAction: 'Connect a channel',
      finishTikTokSettings: 'Finish TikTok settings',
      moreTikTokOptions: 'More TikTok publishing options',
      reconnectChannel: 'Reconnect the channel to publish',
      reconnectChannelAction: 'Reconnect channel',
      musicConfirmation: 'Music Usage Confirmation',
      musicConfirmationPrefix: 'By publishing, you agree to TikTok’s',
      now: 'Now',
      publishNow: 'Publish now',
      publishTiming: 'Publish timing',
      publishToTikTok: 'Publish to TikTok',
      publishViaTikTokApp: 'Publish via TikTok App',
      publishViaTikTokAppDescription:
        'Add TikTok-licensed music or make final edits before publishing.',
      published: 'Published',
      publishing: 'Publishing…',
      reschedule: 'Reschedule',
      saving: 'Saving…',
      schedule: 'Schedule',
      view: 'View',
      viewOn: 'View on {platform}',
      when: 'When',
    },
    schedulePostCard: {
      cannotSchedule: 'Cannot confirm this channel',
      channels: 'Channels',
      confirmSchedule: 'Schedule',
      defaultTitle: 'Schedule Post',
      noChannels: 'No connected channels are available for this brand.',
      scheduled:
        'Post scheduled for {count, plural, one {# platform} other {# platforms}}',
      scheduling: 'Scheduling…',
      timezone: 'Timezone',
      timezoneAria: 'Schedule timezone',
      validationRequired: 'Choose a time and at least one healthy channel.',
    },
  },
  ui: {
    promptBarSubmitSlot: {
      voiceInput:
        'Voice input: 1 credit per {seconds} seconds, up to {minutes} minutes',
    },
    creditsStatus: { lowLabel: 'Usage running low' },
    usageBar: {
      available: 'Usage available',
      extraUsage: 'Extra usage available',
      left: '{percent}% left',
      resets: 'Resets',
      used: '{percent}% used',
    },
    assetLabel: { untitled: 'Untitled asset' },
    usageCostNote: {
      bounds: 'Up to {maximum} credits. Unused credits are returned.',
      workflowEstimate:
        'Estimated {estimate} credits. Price checked again at launch.',
      large: 'Uses about {percent}% of your remaining usage',
      notEnough: 'Not enough usage left',
    },
    modelChoice: {
      auto: 'Auto',
      autoDescription: 'Genfeed matches each request to the right choice.',
      brandModels: 'Brand models',
      choices: {
        article: {
          draft: 'Fast and cheap, for trying angles.',
          finished: 'Best writing, ready to publish.',
        },
        image: {
          draft: 'Fast and cheap, for trying ideas.',
          hd: 'Sharp and finished, ready to publish.',
          portrait: 'Natural faces and skin.',
          product: 'Keeps products, labels and text accurate.',
        },
        video: {
          cinematic: 'Film-like light and camera moves.',
          draft: 'Fast and cheap, for trying ideas.',
          hd: 'Sharp and finished, ready to publish.',
        },
      },
      choose: 'Choose a result',
      conversationScope: 'Your pick applies to this conversation.',
      description:
        'Pick the result. Genfeed keeps the best model behind each choice.',
      done: 'Done',
      favorites: 'Favorites',
      groupAria: 'Result',
      moreModels: 'More models',
      names: {
        cinematic: 'Cinematic',
        draft: 'Draft',
        finished: 'Finished',
        hd: 'HD',
        portrait: 'Portrait',
        product: 'Product',
      },
      noModels: 'No models found',
      now: 'Now {model}',
      recommended: 'Recommended',
      reset: 'Reset to default',
      searchPlaceholder: 'Search models…',
      specificModel: 'Use a specific model',
      specificModelHint:
        'A specific model stays the same when Genfeed updates the choices.',
      specificModelSelected: 'Specific model: {model}',
      title: {
        article: 'What kind of article?',
        image: 'What kind of image?',
        other: 'Choose a model',
        video: 'What kind of video?',
      },
    },
    viewMenu: {
      label: 'View',
    },
    threadList: {
      earlier: 'Earlier',
      last7Days: 'Previous 7 days',
      today: 'Today',
    },
    promptBarBlacklist: {
      avoid: 'Avoid',
      chooseWhatToAvoid: 'Choose what to avoid',
    },
    rowSidebar: {
      edit: 'Edit',
      open: 'Open',
      fields: {
        description: 'Description',
        key: 'Key',
      },
    },
    youtubeUploadDeclaration: {
      certify:
        'By clicking to publish or schedule, you certify that the content you are uploading complies with the YouTube Terms of Service (including the YouTube Community Guidelines) at',
      madeForKids: 'Made for kids',
      no: "No, it's not made for kids",
      rights:
        "Please be sure not to violate others' copyright or privacy rights.",
      yes: "Yes, it's made for kids",
    },
    youtubePublishing: {
      sectionLabel: 'YouTube publishing settings',
      title: 'Post to YouTube',
      privacy: 'Privacy',
      choosePrivacy: 'Choose privacy',
      private: 'Private',
      unlisted: 'Unlisted',
      public: 'Public',
      coverTitle: 'Cover title',
      coverFrame: 'Cover frame (seconds)',
      coverHint:
        'The cover is a frame from the video with your title over it. It is sent to YouTube with the video. YouTube may not accept custom covers for Shorts through the API; if it does not, download the cover and add it in YouTube Studio.',
      coverNeedsVideo: 'Add a video to this post to preview a cover.',
      preview: 'Preview cover',
      rendering: 'Rendering…',
      coverFailed: 'Could not render the cover.',
      coverPreviewAlt: 'Cover preview',
      downloadCover: 'Download cover',
      save: 'Save YouTube settings',
      saving: 'Saving…',
      saved: 'YouTube settings saved',
      refreshFailed:
        'YouTube settings saved, but the view could not refresh. Reload to see the latest settings.',
      saveFailed: 'Could not save YouTube settings.',
    },
    tiktokPublishing: {
      connectAccount: 'Connect a TikTok account before posting.',
      capabilitiesUnavailable:
        'TikTok posting capabilities are unavailable. Reconnect the account or try again later.',
      loadFailed: 'Could not load TikTok posting capabilities.',
      saved: 'TikTok settings saved',
      saveFailed: 'Could not save TikTok settings.',
      sectionLabel: 'TikTok publishing settings',
      title: 'Post to TikTok',
      loading: 'Loading the account’s current posting options…',
      refresh: 'Refresh TikTok options',
      maximumDuration: 'Maximum video length: {seconds} seconds.',
      addVideo: 'Add one video using Add media in the editor.',
      durationExceeded: 'The video exceeds this account’s maximum duration.',
      durationUnavailable:
        'Video duration is unavailable. Choose a video with duration metadata.',
      privacy: 'Privacy',
      choosePrivacy: 'Choose privacy',
      allowComments: 'Allow comments',
      allowDuet: 'Allow duet',
      allowStitch: 'Allow stitch',
      commercialContent: 'Disclose commercial content',
      yourBrand: 'Your brand',
      brandedContent: 'Branded content',
      privateBranded: 'Branded content cannot be private.',
      paidPartnership: 'Your video will be labeled Paid partnership.',
      promotionalContent: 'Your video will be labeled Promotional content.',
      chooseDisclosure: 'Choose Your brand, Branded content, or both.',
      consentPrefix: 'By posting, you agree to TikTok’s',
      brandedPolicy: 'Branded Content Policy',
      and: 'and',
      musicConfirmation: 'Music Usage Confirmation',
      saving: 'Saving…',
      save: 'Save TikTok settings',
      previewNotice:
        'Preview your video before publishing. TikTok may take a few minutes to process it and show it on your profile.',
      privacyPublic: 'Everyone',
      privacyFollowers: 'Followers',
      privacyFriends: 'Friends',
      privacyPrivate: 'Only me',
    },
    platformPreview: {
      blocked: 'Blocked',
      warnings: 'Warnings',
      valid: 'Valid',
      emptyCaption: 'Draft preview appears here.',
      truncated: 'Truncated after {count} characters.',
      readMore: 'Read more',
      videoAlt: 'Video {count}',
      mediaAlt: 'Media {count}',
      animated: 'Animated',
      mediaRequired: 'Media required',
      moreMedia: '+{count} more not shown',
      platformLabel: '{platform} platform preview',
      firstComment: 'First comment',
      threadPost: 'Post {count}',
      public: 'Public',
      feedPost: 'Feed post',
      like: 'Like',
      comment: 'Comment',
      send: 'Send',
      share: 'Share',
      comments: 'Comments',
      untitledVideo: 'Untitled video',
      emptyDescription: 'Description preview appears here.',
      mediaKinds: 'Media: {kinds}',
      mediaLimit: ', up to {count} item(s)',
      capabilityStatus: 'Status: {status}',
      empty: 'No platform preview available.',
      label: 'Platform preview',
      account: 'Account {count}',
    },
    quickActions: {
      createElement: 'Create element',
      createElementDescription:
        'Make a reusable location, style or prop from this image',
      createElementRefused:
        'Validate this image first. Only validated images can become an element.',
      editImage: 'Edit image',
      editImageDescription: 'Change this image with an instruction',
      more: 'More',
      openFullSize: 'Open full-size preview',
      rename: 'Rename',
      groups: { reframe: 'Reframe', convert: 'Convert', prompt: 'Prompt' },
    },
    watermarkDownload: {
      branded: 'Download with watermark',
      error: 'Download failed. Please try again.',
      errorTitle: 'Download failed',
      options: 'Download options',
      original: 'Download original',
      watermarkError: 'Could not download watermarked file.',
    },
    brandGenerate: {
      banner: {
        label: 'Describe the banner',
        placeholder: 'A wide banner of…',
        title: 'Generate Banner',
      },
      cancel: 'Cancel',
      generate: 'Generate',
      logo: {
        label: 'Describe the profile picture',
        placeholder: 'A square portrait of…',
        title: 'Generate Profile Picture',
      },
    },
    brandCreate: {
      cancel: 'Cancel',
      description:
        'Paste a website to autofill name and description, or enter details manually. Finish setup on the brand page after create.',
      descriptionField: {
        label: 'Description',
        placeholder: 'What this brand is about',
      },
      label: { label: 'Label', placeholder: 'Acme' },
      slug: { label: 'Slug', placeholder: 'acme' },
      submit: 'Create brand',
      submitting: 'Creating…',
      title: 'New brand',
      website: {
        description:
          'We’ll scrape the public site for label, slug, and description.',
        label: 'Website',
        load: 'Load from site',
        loading: 'Loading…',
        placeholder: 'https://example.com',
      },
    },
    elementPlatformFields: {
      activeHelp: 'Inactive elements are hidden from pickers.',
      activeLabel: 'Active',
      inactive: 'Inactive',
      scopeHeader: 'Scope',
      scopeOrganization: 'Organization',
      scopePlatform: 'Default',
      sortOrderHelp:
        'Lowest first. Platform defaults sort ahead of organization elements.',
      sortOrderLabel: 'Sort order',
    },
    evaluationCard: {
      persuasion: 'Persuasion',
      quality: 'Quality',
      rates: 'Rates technical quality, brand fit, engagement and persuasion.',
      ratings: {
        excellent: 'Excellent',
        good: 'Good',
        needsWork: 'Needs work',
        poor: 'Poor',
      },
      running: 'Running…',
      notRun: 'Not run',
      rerun: 'Run again',
      run: 'Run',
      details: 'Details',
      evaluationFailed: 'Evaluation failed. Please try again.',
    },
    seoScorecard: {
      seo: 'SEO',
      rates:
        'Rates keywords, structure, readability, metadata, links and media.',
      scoreAgain: 'Score again',
      notScored: 'Not scored',
      scoring: 'Scoring',
      score: 'Score',
      rescore: 'Re-score',
      actionSeo: '{action} SEO',
      saveBeforeScoringSeo: 'Save changes before scoring SEO',
      saveBeforeScoring: 'Save your changes before scoring.',
      details: 'Details',
      words: '{count} words',
      flesch: 'Flesch {score}',
      keywordDensity: '{percent}% keyword',
      title: 'SEO Scorecard',
      emptyTitle: 'No SEO score yet',
      emptyBody:
        'Score this {contentType} to check keywords, metadata, links, media, structure, and readability.',
      defaultContentType: 'content',
      checks: 'Checks',
      suggestions: 'Suggestions',
      dimensions: {
        contentStructure: 'Structure',
        keywordPlacement: 'Keyword',
        links: 'Links',
        media: 'Media',
        metaOptimization: 'Metadata',
        readability: 'Readability',
        technicalSignals: 'Technical',
      },
      ratings: {
        critical: 'Critical',
        excellent: 'Excellent',
        good: 'Good',
        needsWork: 'Needs work',
        poor: 'Poor',
      },
    },
    illustrationPrompt: {
      title: 'Describe your illustration',
      placeholder: 'A professional illustration showing…',
      generate: 'Generate',
      generating: 'Generating your illustration…',
    },
    postCardFooter: {
      addMedia: 'Add media',
      media: 'Media ({count})',
      changeMedia: 'Change media ({count})',
      mediaStrip: 'Attached media',
      openMedia: 'Open media {position}',
      mediaItem: 'Attached media {position}',
      moveEarlier: 'Move media {position} earlier',
      moveLater: 'Move media {position} later',
      removeMedia: 'Remove media {position}',
      generateIllustration: 'Generate illustration',
      deletePost: 'Delete post',
      saving: 'Saving…',
      unsaved: 'Unsaved changes',
      saved: 'Saved',
      save: 'Save',
    },
    postDetailInspector: {
      tabsLabel: 'Post sections',
      tabs: {
        publish: 'Post',
        published: 'Published',
        checks: 'Checks',
        typicalViews: 'Typical views',
        performance: 'Performance',
        details: 'Details',
      },
      tiktokSettings: 'TikTok settings',
      youtubeSettings: 'YouTube settings',
      tiktokReady: 'Ready',
      tiktokNeedsSettings: 'Needs settings',
      lineage: 'Lineage',
      ingredients: 'Ingredients',
      seoSummary: 'SEO {score}',
      postLabel: 'post',
      openOnPlatform: 'Open on platform',
      unknownPlatform: 'Unknown',
      channelPickerLabel: 'Choose a channel',
      channelPickerAriaLabel: 'Channel for this post',
      channelSet: 'Channel set',
      publishedPrefix: 'Published ',
      scheduledPrefix: 'Scheduled ',
      workflowLineage: 'Workflow lineage',
      workflow: 'Workflow',
      action: 'Action',
      generation: 'Generation',
      prompt: 'Prompt',
      turboRun: 'Turbo run',
      reviewItem: 'Review item',
      notRecorded: 'Not recorded',
      notLinked: 'Not linked',
      reviewState: 'Review State',
      decision: 'Decision',
      reviewed: 'Reviewed',
      decisions: {
        approved: 'Approved',
        rejected: 'Rejected',
        requestChanges: 'Changes requested',
        unset: 'Not reviewed',
      },
    },
    postDraft: {
      topic: 'What do you want to post about?',
      placeholder:
        'Describe an idea, announcement, or topic, or paste an X post link to remix',
      generate: 'Generate draft',
      generating: 'Generating…',
      failed: 'Could not generate a draft. Please try again.',
      failedBrandIdentity:
        'Your approved brand kit could not be read. Open the brand kit, review it, and approve it again.',
      failedBrandAssets:
        'A logo or font in your approved brand kit is missing. Re-upload it in the brand kit, then approve it again.',
      failedReferencePost:
        'That X post could not be read. Paste its text into the prompt instead.',
      savedReady: 'Draft saved with your approved brand kit.',
      savedNeedsReview:
        'Draft saved in a provisional style until you approve your own brand kit.',
      viewReceipt: 'View receipt',
      platform: 'Channel',
      account: 'Publishing account',
      noAccount: 'Draft only — connect an account later',
      postContent: 'Post content',
      tweetPlaceholder: 'Write the tweet',
    },
    postComposer: {
      slackChannel: 'Slack channel',
      slackChannelHelp:
        'Invite the Genfeed app to a private channel before posting to it.',
      slackChannelLoadFailed:
        'Channels could not be loaded. Reconnect Slack and try again.',
      slackChannelLoading: 'Loading channels…',
      slackChannelPlaceholder: 'Choose a channel',
      slackChannelPrivateSuffix: ' (private)',
      destinations: 'Post to',
      destinationsDescription:
        'Pick one or more accounts, or choose Article or Newsletter to write it in its own editor.',
      noAccounts:
        'No connected accounts yet. Save a draft now and connect an account later.',
      draftOnly: 'No account selected. This saves as a draft.',
      editorsHeading: 'Or write in its own editor',
      article: 'Article',
      articleHint: 'Long-form · blog or copy',
      newsletter: 'Newsletter',
      newsletterHint: 'Email · your subscribers or Beehiiv',
      handoff:
        'Article and Newsletter are written in their own editor. Continue to open it.',
      continue: 'Continue',
      splitIntoThread: 'Split into thread',
      splitIntoThreadHelp:
        'Publishes to X as a linked thread, split into posts of 280 characters or fewer.',
      threadCount: '{count} posts in this thread',
      longPostsUnavailable:
        'This X account does not have long posts, so X will probably refuse this post. Your text is kept as written.',
      linkCostHelp:
        'A link in an X post uses more credits to publish than a post without one.',
      titleOptional: 'Title',
      createThread: 'Create Thread',
      saveDraft: 'Save draft',
      publishNow: 'Publish now',
      schedule: 'Schedule',
      confirmSchedule: 'Schedule post',
      scheduleAt: 'Publish at',
      scheduleNeedsAccount: 'Select an account to publish or schedule.',
      media: 'Media',
      noMedia:
        'No media attached. Pick a video or image from your Library, or upload one.',
      libraryVideo: 'Library video',
      libraryImage: 'Library image',
      uploadVideo: 'Upload video',
      uploadImage: 'Upload image',
      removeMedia: 'Remove {name}',
      mediaNeeded:
        '{platforms} needs media before it can be published or scheduled.',
      videoNeeded:
        '{platforms} needs a video before it can be published or scheduled.',
      mediaRequired: 'Attach media before publishing or scheduling this post.',
      videoRequired:
        'Attach a video before publishing or scheduling this post.',
      createTitle: 'New post',
      createDescription:
        'Choose where it goes, add your media, then write the post.',
      draftDescription:
        'Write or generate a draft. Connect an account when you are ready to publish',
      draftTitle: 'Create Post',
      editDescription: 'Update the content and details for this post',
      editTitle: 'Edit Post',
      threadReplyDescription: 'Add a new reply to continue the thread',
      threadReplyTitle: 'Add Thread Reply',
    },
    postBatch: {
      channels: {
        activeCount: '{active} of {total} active',
        addChannels: 'Add channels',
        connect: 'Connect',
        connectNamed: 'Connect {name}',
        edit: 'Edit',
        editNamed: 'Edit {name}',
        listLabel: 'Channels',
        needsMedia: 'Needs media',
        needsVideo: 'Needs video',
        off: 'Off',
        on: 'On',
        publishTo: 'Publish to {name}',
        reconnect: 'Reconnect',
        reconnectNamed: 'Reconnect {name}',
        toggleAll: 'Toggle all',
        turnAllOff: 'Turn all channels off',
        turnAllOffShort: 'Off',
        turnAllOn: 'Turn all channels on',
        turnAllOnShort: 'On',
      },
      footer: {
        back: 'Back',
        cancel: 'Cancel',
        next: 'Next, select channels',
        schedule: 'Schedule',
      },
      setup: {
        aiShort: 'AI',
        descriptionHelp:
          'This will be the default description for all channels. You can edit it per channel in the next step.',
        descriptionHelpFromPrompt:
          'Generate description from ingredient prompt or enter manually',
        descriptionLabel: 'Description',
        descriptionPlaceholder: 'Enter a description for your post',
        enhanceCaption: 'Enhance caption with AI',
        enhanceTitle: 'Enhance title with AI',
        generateCaption: 'Generate caption with AI',
        generateFromPrompt: 'Generate from Prompt',
        generateTitle: 'Generate title with AI',
        scheduleChannelsHelp:
          "Applies to every channel unless you change it in a channel's Edit.",
        scheduleHelp:
          'Minimum 15 minutes from now. You can change it per channel in the next step.',
        scheduleLabel: 'Schedule Date & Time',
        titleHelpImage:
          'Will be used for Instagram. Not applicable for Twitter.',
        titleHelpVideo:
          'Will be used for YouTube, TikTok, and Instagram. Not applicable for Twitter.',
        titleLabel: 'Title',
        titlePlaceholder: 'Enter title for your post',
      },
      stepHeader: {
        back: 'Back to details',
        channelsDescription: 'Choose destinations and customize each channel.',
        channelsTitle: 'Choose channels',
        detailsDescription: 'Add the post details and set the time.',
        detailsTitle: 'Schedule post',
      },
    },
    postPlatforms: {
      charactersUsed: 'Characters used per channel',
      empty: 'Turn on at least one channel to publish.',
      livePreview: 'Live preview',
      livePreviewDescription:
        'Platform-tuned preview of each enabled channel, updated as you type.',
    },
    promptBarAssets: {
      editingTarget: 'Editing target',
      editingSource: 'Editing source',
      mask: 'Mask',
      startFrame: 'Start frame',
      endFrame: 'End frame',
      input: 'Input',
      reference: 'Reference',
      videoReference: 'Video reference',
      assetGroup: '{role}: {name}',
      removeAsset: 'Remove {name}',
      library: 'Library',
      browseLibrary: 'Browse library',
    },
    generationHarness: {
      appliedContext: 'Applied context',
      brand: 'This brand',
      brandHintFollowsOff: 'Follows the organization, which is off.',
      brandHintFollowsOn: 'Follows the organization, which is on.',
      brandHintOverride: 'Overrides the organization setting for this brand.',
      brandLabel: 'Brand prompt enhancement',
      brandMode: {
        approved_brand: 'Approved brand',
        provisional_brand: 'Provisional brand',
        raw: 'Not branded',
      },
      brandModeHint: {
        provisional_brand:
          'Your brand kit is not approved yet. This was generated from the draft kit and is not checked for compliance.',
        raw: 'The prompt was sent exactly as typed. No brand was applied.',
      },
      currentlyOff: 'Currently off',
      currentlyOn: 'Currently on',
      description:
        'Improve image and video prompts automatically. These preferences apply in Studio and all connected agents.',
      enhancementFailedHint:
        'Brand enhancement failed, so this was generated from your prompt as typed. Any selected skills or Knowledge were not applied.',
      enhancementSkipped: 'Enhancement skipped',
      inherit: 'Default',
      loading: 'Loading settings…',
      off: 'Off',
      on: 'On',
      organization: 'Organization',
      organizationHint: 'Applies to every brand unless a brand overrides it.',
      organizationLabel: 'Organization prompt enhancement',
      promptEnhanced: 'Prompt enhanced',
      refresh: 'Refresh settings',
      requestOverride: 'This generation’s override',
      sourcePreference: '{source} preference',
      structuredPrompt: {
        copied: 'Copied',
        copyFormatted: 'Copy formatted',
        diff: {
          after: 'After',
          before: 'Before',
          compareWithPrevious: 'Changes from previous run',
          empty: 'All prompt slots match.',
          hideUnchanged: 'Hide unchanged',
          showUnchanged:
            '{count, plural, one {Show # unchanged slot} other {Show # unchanged slots}}',
          status: {
            added: 'Added',
            changed: 'Changed',
            removed: 'Removed',
            unchanged: 'Unchanged',
          },
          title: 'Prompt slot changes',
        },
        editSlots: 'Edit slots',
        source: {
          brand: 'Brand',
          enhanced: 'Enhanced',
          user: 'You',
        },
        title: 'Structured prompt',
        wirePromptToggle: 'Exact prompt sent to model',
      },
      submittedPrompt: 'Submitted prompt',
      systemDefault: 'System default',
      title: 'Prompt enhancement',
    },
  },
  pages: {
    oauth: {
      platformCallback: {
        selectAccount: {
          alreadyConnected: 'Already connected',
          back: 'Go back',
          cancel: 'Cancel',
          confirm:
            '{count, plural, =0 {Connect accounts} one {Connect # account} other {Connect # accounts}}',
          confirmError: 'Failed to connect these accounts. Please try again.',
          confirming: 'Connecting…',
          continue: 'Continue',
          description:
            'Meta shared more than one account with Genfeed. Tick every account this brand should use. Each one connects as its own account.',
          empty: 'No eligible accounts were found.',
          error: 'Failed to load accounts. Please try again.',
          loading: 'Loading accounts…',
          partial:
            'Connected {connected} of {selected} accounts. Not connected: {missing}. Run connect again to add them.',
          retry: 'Try again',
          title: 'Choose accounts',
        },
        selectAdsAccount: {
          alreadyConnected: 'Already connected',
          back: 'Go back',
          cancel: 'Cancel',
          confirm: 'Connect account',
          confirmError: 'Failed to connect this account. Please try again.',
          confirming: 'Connecting…',
          description:
            'Google shared more than one Google Ads account with Genfeed. Pick the account this brand should read campaigns from. Manager accounts group other accounts and have no campaigns of their own, so their client accounts are listed instead.',
          empty: 'No Google Ads accounts were found for this Google login.',
          error: 'Failed to load accounts. Please try again.',
          loading: 'Loading accounts…',
          managerBadge: 'Manager',
          ownAccounts: 'Your accounts',
          retry: 'Try again',
          title: 'Choose an ads account',
        },
        selectLocation: {
          alreadyConnected: 'Already connected',
          back: 'Go back',
          cancel: 'Cancel',
          confirm:
            '{count, plural, =0 {Connect locations} one {Connect # location} other {Connect # locations}}',
          confirmError: 'Failed to connect these locations. Please try again.',
          confirming: 'Connecting…',
          continue: 'Continue',
          description:
            'Google shared more than one business location with Genfeed. Tick every location this brand should post to. Each one connects as its own channel.',
          empty: 'No locations were found.',
          error: 'Failed to load locations. Please try again.',
          limit: 'Connect up to {max} locations at a time.',
          limitReached:
            '{max} locations selected, the most one connect can add. Untick one to choose another.',
          loading: 'Loading locations…',
          partial:
            'Connected {connected} of {selected} locations. Not connected: {missing}. Run connect again to add them.',
          retry: 'Try again',
          title: 'Choose locations',
        },
        selectPage: {
          alreadyConnected: 'Already connected',
          back: 'Go back',
          cancel: 'Cancel',
          confirm:
            '{count, plural, =0 {Connect Pages} one {Connect # Page} other {Connect # Pages}}',
          confirmError: 'Failed to connect these Pages. Please try again.',
          confirming: 'Connecting…',
          continue: 'Continue',
          description:
            'Facebook shared more than one Page with Genfeed. Tick every Page this brand should post to. Each one connects as its own channel.',
          empty: 'No Pages were found.',
          error: 'Failed to load Pages. Please try again.',
          limit: 'Connect up to {max} Pages at a time.',
          limitReached:
            '{max} Pages selected, the most one connect can add. Untick one to choose another.',
          loading: 'Loading Pages…',
          partial:
            'Connected {connected} of {selected} Pages. Not connected: {missing}. Run connect again to add them.',
          retry: 'Try again',
          title: 'Choose Pages',
        },
      },
    },
    posts: {
      detail: {
        threadFooter: {
          ariaLabel: 'Thread end',
          replyTab: 'Reply',
          grokTab: '@grok',
          grokTabOn: '@grok · On',
          replyHint: 'Replies post in order after your first post.',
          addReply: 'Add reply',
          grokFeedbackLabel: 'End the thread by asking @grok for feedback',
          grokQuestionAria: 'Question for @grok',
          grokHint: 'Posted as the last reply of the thread.',
          addFirstComment: 'Add first comment',
          firstComment: 'First comment',
          firstCommentHint: 'Posted right after the post',
          remove: 'Remove',
          firstCommentPlaceholder: 'Add context, a link or a question…',
        },
      },
    },
    library: {
      emptyOpenPlayground: 'Open Playground',
      emptyTrash: 'Trash is empty',
      scrollTable: 'Scroll table horizontally',
      recovery: {
        actions: {
          retry: 'Retry',
          replaceReference: 'Replace reference',
          reviewInputs: 'Review inputs',
          editPrompt: 'Edit prompt',
          viewDetails: 'View details',
        },
        groups: {
          attention: {
            title: 'Needs your attention',
            description: 'Change an input before trying again.',
          },
          retry: {
            title: 'Ready to retry',
            description: 'Temporary service failures. Your inputs are saved.',
          },
          unknown: {
            title: 'Unclear failure',
            description: 'Open details to investigate.',
          },
        },
        reasons: {
          serviceUnavailable: 'Service unavailable',
          missingReference: 'Missing reference',
          invalidInputs: 'Inputs need review',
          requestRejected: 'Request rejected',
          missingPrompt: 'Saved prompt unavailable',
          unsupportedRecovery: 'Recovery needs review',
          referenceRolesUnavailable: 'Saved reference roles need review',
          unknown: 'Failure reason unavailable',
        },
        untitled: 'Untitled asset',
        selectAsset: 'Select {label}',
        inspectAsset: 'Inspect {label}',
        deleteAsset: 'Delete {label}',
        reference: 'Reference',
        savedRequest: 'Saved request',
        noPrompt: 'No saved prompt',
        retryStarted: 'Retry started',
        deleteAll: 'Delete all ({count})',
        retryGroup: 'Retry these {count}',
        emptyGroup: 'No failures in this group.',
        selectAll: 'Select all filtered failures',
        selected: '{count} selected',
        trashHint: 'Deleted items can be restored from Trash.',
        deleteSelected: 'Delete selected',
        delete: 'Delete',
        confirmDeleteTitle:
          'Delete {count, plural, one {# failed asset} other {# failed assets}}?',
        confirmDeleteMessage:
          'Move {count, plural, one {this failed asset} other {these # failed assets}} to Trash? Only the confirmed items will be deleted. You can restore them from Trash.',
        deleted:
          'Moved {count, plural, one {# asset} other {# assets}} to Trash.',
        deleteFailed:
          'Could not delete {count, plural, one {# asset} other {# assets}}. They remain in the Library.',
        confirmRetryTitle:
          'Retry {count, plural, one {# generation} other {# generations}}?',
        confirmRetryMessage:
          'Start {count, plural, one {a new generation} other {# new generations}} using the saved prompt, model, settings and references? Normal generation credit charges apply. Original failed requests are kept.',
        retried: 'Started {count, plural, one {# retry} other {# retries}}.',
        retryFailed:
          'Could not start {count, plural, one {# retry} other {# retries}}.',
        scopeChanged:
          'The Library scope changed. Review the current failures and try again.',
        reviewUnavailable:
          'Saved inputs could not be opened in Studio. Inspect this asset for details.',
      },
      review: {
        approve: 'Approve asset',
        reject: 'Reject asset',
        label: 'Review asset',
        saveFailed: 'Could not save your review. Try again.',
      },
      browser: {
        columns: {
          asset: 'Asset',
          created: 'Created',
          model: 'Model',
          origin: 'Origin',
          size: 'Size',
          status: 'Status',
          tags: 'Tags',
          type: 'Type',
        },
        openVideoWithSound: 'Open {label} to play it with sound',
      },
      stack: {
        count: 'Carousel of {count} images',
        label: 'Carousel',
      },
      inspector: {
        copyPrompt: 'Copy prompt',
        created: 'Created',
        credits: 'Credits',
        creditsReserved: '{count} (running)',
        deletedReference: 'Deleted reference',
        dimensions: 'Dimensions',
        duration: 'Duration',
        failureReason: 'Why it failed',
        file: 'File size',
        format: 'Format',
        hiddenCount:
          '{count, plural, one {# more is not available to you} other {# more are not available to you}}',
        lineageError: 'This could not be loaded right now.',
        madeFrom: 'Made from',
        model: 'Model',
        modelUnavailable: 'This 3D model could not be loaded.',
        openPreview: 'Open full-size preview',
        origin: 'Origin',
        originallyFrom: 'Which was made from',
        prompt: 'Prompt',
        provider: 'Provider',
        showFullPrompt: 'Show full prompt',
        showLess: 'Show less',
        showMore: 'Show more',
        style: 'Style',
        type: 'Type',
        untitled: 'Untitled asset',
        untitledPost: 'Untitled post',
        usedIn: 'Used in',
        usedInPosts: 'Used in posts',
        versions: {
          activate: 'Make active',
          activateAria: 'Make version {number} active',
          activateFailed: 'Could not change the active version. Try again.',
          activated: 'Version {number} is active. Newer versions are kept.',
          active: 'Active',
          cancel: 'Cancel',
          confirmBody:
            'This version becomes the one the Library shows for this asset. Newer versions stay in the history and can be made active again.',
          confirmTitle: 'Make version {number} active?',
          error: 'The versions could not be loaded right now.',
          keepsNewer: 'Selecting a version never deletes a newer one.',
          listLabel: 'Versions, newest first',
          number: 'Version {number}',
          relations: {
            original: 'Original',
            transformation: 'Transformation',
            unavailable: 'Lineage unavailable',
            version: 'New version',
          },
          title: 'Versions',
          unavailable:
            'Lineage unavailable. This asset was created before versions were recorded, so Genfeed shows it as a single version and does not guess its history.',
        },
      },
      otherAssets: 'Other assets',
      tags: {
        addTag: 'Add tag',
        alreadyTagged: 'This asset already has “{label}”',
        bulkAdded:
          'Added “{label}” to {changed, plural, one {# asset} other {# assets}}{skipped, plural, =0 {} other {, skipped #}}',
        bulkFailed:
          'Changed {changed}, skipped {skipped}, failed {failed}. Try again for the rest.',
        bulkRemoved:
          'Removed “{label}” from {changed, plural, one {# asset} other {# assets}}{skipped, plural, =0 {} other {, skipped #}}',
        create: 'Create “{label}”',
        createFailed: 'The tag could not be created.',
        emptyGuidance:
          'No tags yet. Tags are for campaign, series, episode, mood or client. Type, origin and folder are already filters. Type a name to create one.',
        emptyHint:
          'No tags yet. Use tags for campaign, series, episode, mood or client.',
        loading: 'Loading tags…',
        moreTags: '+{count}',
        noMatch: 'No matching tag.',
        notTagged: 'This asset does not have “{label}”',
        overLimit: 'Select up to {limit} assets to tag them together',
        removeTag: 'Remove tag {label}',
        scopeDefault: 'Default',
        scopeOrganization: 'All brands',
        searchLabel: 'Search or create a tag',
        searchPlaceholder: 'Search or create a tag…',
        sectionLabel: 'Tags',
        stateAll: 'On every selected asset',
        stateSome: 'On some selected assets',
        tagAction: 'Tag',
        tagSelected:
          '{count, plural, one {Tag # selected asset} other {Tag # selected assets}}',
        vocabularyHint:
          'Tags are for campaign, series, episode, mood or client. Type, origin and folder are already filters.',
        writeFailed: 'The tags could not be updated.',
        confirm: 'Confirm',
        confirmDelete: 'Confirm deleting tag {label}',
        createButton: 'Create',
        deleteTag: 'Delete tag {label}',
        deleted: 'Deleted “{label}”. Its assets are untouched.',
        manageDescription:
          'Rename, recolor or delete tags. Deleting a tag removes it from every asset and keeps the assets. Organization-wide tags are shared by every brand and need an owner or admin.',
        manageFailed:
          'The tag could not be changed. Organization-wide and default tags are managed by an owner or admin.',
        manageTags: 'Manage tags',
        newTagLabel: 'New tag name',
        newTagPlaceholder: 'New tag name…',
        newTagScope: 'Where the new tag is visible',
        organizationTagDenied:
          'Only an organization owner or admin can create an organization-wide tag.',
        readOnly: 'Read-only',
        renameTag: 'Rename tag {label}',
        scopeBrand: 'This brand',
        scopeThisBrand: 'This brand',
        colorLabel: 'Tag color',
        tagBackground: 'Background color of {label}',
        tagColor: 'Color of {label}',
        tagText: 'Text color of {label}',
      },
      videoDetail: {
        availableVersions: 'Available Versions:',
        editInStudio: 'Edit in Studio',
        makeClips: 'Make clips',
        moreVersions: '+{count} more',
        viewMoreVersions: 'View more versions',
      },
    },
    publishing: {
      calendar: {
        today: 'Today',
        views: {
          day: 'Day',
          list: 'List',
          month: 'Month',
          week: 'Week',
        },
      },
    },
    publish: {
      calendar: {
        schedule: 'Schedule',
        scheduleAt: 'Schedule at {label}',
      },
    },
  },
} as const satisfies MessageCatalog;

/** Package-owned next-intl stub with only the UI messages exercised in tests. */
export const translateFromCatalog =
  createTranslateFromCatalog(UI_TEST_MESSAGES);
