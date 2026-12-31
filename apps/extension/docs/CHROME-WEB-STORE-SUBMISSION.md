# Chrome Web Store Submission

Everything the Developer Dashboard asks for, ready to paste, plus the order to do it in. Google removed the published [item](https://chromewebstore.google.com/detail/genfeedai/pelohjljpeloeegeldcdeejlkdogkpnd) on December 28, 2026 for remotely hosted code (violation reference Blue Argon: a Sentry CDN URL in the bundle). Version 1.1.1 is the replacement, and takes the place of 1.1.0, which still calculated outlier scores on YouTube. Upload it to the same item, so the extension ID does not change. Items marked **Owner** need the Genfeed Google account, a payment card or a reviewer account, and cannot be done from CI.

## Order of work

1. Try 1.1.1 in normal browsing before anything is uploaded. The performance fix in #13649 passed automated tests and a benchmark, but has not been checked in a live browser.
2. **Owner**: open the item in the [developer dashboard](https://chrome.google.com/webstore/devconsole) and check for a draft, a pending review or reviewer feedback. Cancel a pending review first (Store listing tab, menu, **Cancel review**): publishing fails while one is open. If the version in `package.json` was already uploaded there, bump it to the next patch version first: the store needs a higher version for each upload.
3. Package a build without submitting. Run the `Browser Extension - Package and Submit` workflow from `master` with `submit` off, and download the `browser-extension-build` artifact (`chrome-mv3-prod.zip`).
4. **Owner**: update the Store listing, Privacy and Test instructions tabs from this page. The outlier score answers must match <https://genfeed.ai/privacy>, which is published from another repository.
5. **Owner**: if the `EXTENSION_SUBMIT_KEYS` secret is not set, create it (see [Publishing keys](#publishing-keys)).
6. Tag `extension-browser-v<package version>` from `master`. The workflow tests, builds, validates the secret and submits.

## Extension ID and API access

The store item's ID is `pelohjljpeloeegeldcdeejlkdogkpnd`. Use it for `CHROME_EXTENSION_ID` and for `extId` in the secret. The `manifest.key` in `package.json` was generated locally and gives local builds a different ID, `djbmffnmdeekbejpfhammiijhdpjegcp`. Do not use that one for either. To put a local build on the store's ID, use the public key from the item's **Package** tab.

The API only allows `chrome-extension://<CHROME_EXTENSION_ID>` as a CORS origin in production (`packages/libs/config/cors.config.ts`); with the variable unset the extension gets no access.

The dashboard rejects an uploaded package whose manifest has a `key` field ("key field is not allowed in manifest"). The key is for development builds only, so the packaging workflow removes it, along with the `*.genfeed.localhost` development hosts, from `chrome-mv3-prod.zip` and fails if either is still there, or if any file references a remotely hosted script. Keep it in `package.json` for local builds, and never add it to a package you upload by hand.

## Listing

The store reads the item name and summary from the package manifest (`displayName` and `description` in `package.json`), so a change to either needs a new upload. Keep the description free of lists of platform names: the store rejects those as keyword spam.

| Field | Value |
| --- | --- |
| Name | Genfeed |
| Category | Productivity |
| Language | English |
| Summary (max 132 characters) | Write, rewrite and reply with content that sounds like your brand. Save sources from any page to reuse later. |
| Privacy policy URL | <https://genfeed.ai/privacy> (has a Browser Extension section) |
| Homepage URL | <https://genfeed.ai> |
| Support URL | <https://genfeed.ai/contact> |

### Description

```
Genfeed helps you write social content that sounds like your brand and reads well, right where you work.

Next to the reply box on the social sites you use, Genfeed adds one small logo button. Open it to:

• Draft a reply from the post you are reading
• Remix the post into new content for your brand
• Proofread what you have typed
• Rewrite it in your brand voice
• Reply with an image, a video or a GIF
• Generate an image for the post
• Save the post as a source for later

Genfeed only fills the reply box. You read it, edit it and post it yourself. Nothing is published for you.

Right-click anywhere on the web to remix a page, add it to your Genfeed Knowledge or save it as a source. The side panel keeps your saved sources, your library and analytics for the posts you publish.

On creator profiles, optional outlier scores show which posts beat that creator's typical post. Open a score to save the post or remix it. You can turn scores off in the Genfeed popup.

You need a Genfeed account. The extension signs in with your existing Genfeed session and uses your brand voice and workspace.

Optional: if you install the Genfeed local bridge on your own computer, Genfeed can fall back to your own AI command-line tool when the cloud service is unavailable. It is off unless you turn it on.

Genfeed is an independent product and is not affiliated with or endorsed by any social network.
```

## Privacy tab

**Single purpose**

> Draft, rewrite and reply to social media posts with Genfeed AI, and find and save web pages and posts as sources in the user's Genfeed workspace.

**Permission justifications** (paste one per field; the reviewer-facing detail is in [`../PERMISSIONS.md`](../PERMISSIONS.md))

| Permission | Justification |
| --- | --- |
| `storage` | Keeps the login session, settings and unsent drafts in the browser. |
| `activeTab` | When the user picks "Save source to Genfeed", "Remix" or "Add to Genfeed Knowledge" from the right-click menu, reads the page or selection the user chose. |
| `scripting` | Runs the capture above on the active tab, only after that click. |
| `contextMenus` | Adds the three right-click items: Remix with Genfeed, Save source to Genfeed, Add to Genfeed Knowledge. |
| `sidePanel` | Shows the Genfeed side panel for sources, library and analytics. |
| `tabs` | Reads the active tab's URL and title to save the right source, and watches tab navigation on X and LinkedIn to confirm a post the user published. Also opens Genfeed links. |
| `downloads` | Saves a generated image or video from the user's library to disk, after the user clicks Download. |
| `nativeMessaging` | Optional. Talks to the Genfeed local bridge the user installed themselves. Off by default. |
| Host access: all sites (content script) | Listens for the Genfeed keyboard shortcuts and for requests from the right-click menu and side panel on the page the user is on. Page text is read only when the user asks. |
| Host access: supported social sites | Adds the Genfeed button beside the reply box on the social sites listed in the manifest and reads the post the user is replying to, remixing or saving. With outlier scores on (the default), also reads the view counts, or like counts when X hides views, shown on X profiles, Instagram Reels tabs and TikTok profiles to badge each post. |
| Host access: `genfeed.ai`, `app.genfeed.ai`, `api.genfeed.ai` | Signs the user in and sends requests to the Genfeed API. |

**Remote code**: No. All code ships in the package.

**Data usage** (proposed answers, confirm against the privacy policy before submitting)

- Personally identifiable information: yes. Name and email from the user's Genfeed account.
- Authentication information: yes. The Genfeed session token.
- Website content: yes. The text of the post the user replies to or remixes, the draft they ask Genfeed to rewrite, and posts, pages or selections they choose to save. With outlier scores on, opening an Instagram Reels tab or a TikTok profile also sends the creator's handle and the platform to look up their typical views. X scores are worked out in the browser and send nothing. YouTube has no scores.
- User activity: yes. On X and LinkedIn, a post or reply the user publishes (its text, link, author handle and date) is recorded in their Genfeed workspace so publication analytics can find it.
- Not collected: health, financial, location, personal communications, web history.

**Certifications**: data is not sold or transferred to third parties outside the approved use cases, not used for purposes unrelated to the single purpose, and not used for creditworthiness or lending.

## Test instructions

Reviewers need a working account. **Owner**: create a dedicated reviewer account with one organization and one brand, and paste its credentials into the dashboard's Test instructions field. Do not reuse a personal account.

```
1. Open https://app.genfeed.ai and sign in with the reviewer account below. Keep the tab open.
2. Click the Genfeed toolbar icon. The popup should show the signed-in workspace.
3. Open https://x.com, open any post and click Reply. A small outline Genfeed logo button appears beside the Reply button. Click it for the menu.
4. Choose "Generate reply". The side panel opens with the post. Click "Generate replies", then "Insert in reply box" on one of the options. The reply box is filled. Nothing is posted.
5. Right-click any page and choose "Save source to Genfeed". The side panel opens with the saved source.
6. Open the profile of an X account that posts often and scroll. Posts more than 48 hours old get a score badge once at least 5 have loaded. Click a badge to see how it was worked out. The switch is in the toolbar popup under "Outlier scores".

Reviewer account: <email> / <password>
```

## Store assets

| Asset | Size | Status |
| --- | --- | --- |
| Store icon | 128 x 128 | Generated by Plasmo from `assets/icon.png` (512 x 512, written by `bun run brand:icons`: black square tile with sharp corners, white G, 12.5% transparent padding so the 128 px output has 96 px artwork). Keep it opaque so it shows on light and dark; Google rejected a white-on-transparent icon as low quality. |
| Screenshots | 1280 x 800, 1 to 5 | **Owner**: capture from a signed-in browser, see [Screenshots](#screenshots) |
| Small promo tile | 440 x 280 | Optional |
| Marquee | 1400 x 560 | Optional |

### Screenshots

Capture real states from a signed-in browser. Do not submit mock-ups of X or LinkedIn. Suggested set:

1. The Genfeed button beside Reply on X, menu open.
2. The side panel with reply options and the reply box filled.
3. Proofread preview card in the composer.
4. The right-click menu on a web page.
5. The side panel with saved sources.
6. Outlier scores on an X profile, with one score open.

## Publishing keys

`EXTENSION_SUBMIT_KEYS` is a GitHub Actions secret holding Plasmo BPP JSON, Chrome only:

```json
{
  "chrome": {
    "clientId": "...",
    "clientSecret": "...",
    "refreshToken": "...",
    "extId": "pelohjljpeloeegeldcdeejlkdogkpnd"
  }
}
```

1. In Google Cloud, create a project, set up the OAuth consent screen as External, add the publishing Google account as a test user, then publish the app.
2. Enable the [Chrome Web Store API](https://console.developers.google.com/apis/library/chromewebstore.googleapis.com).
3. Create an OAuth client ID of type **Desktop app** at <https://console.developers.google.com/apis/credentials> and download it as `key.json`.
4. In the folder with `key.json`, run `npx gcp-refresh-token` and approve the consent screen with the Google account that owns the store item. `key.json` now has `clientId`, `clientSecret` and `refreshToken`.
5. Add the JSON above as the repository secret `EXTENSION_SUBMIT_KEYS`.

Source: the [Plasmo token guide](https://github.com/PlasmoHQ/chrome-webstore-api/blob/main/token.md) and Google's [Chrome Web Store API guide](https://developer.chrome.com/docs/webstore/using-api).

## Known risks for review

- **Broad host access.** Eight social platforms plus the Genfeed hosts. Each is justified above. Outlier scores are on by default and read counts on creator profiles without a click, so the listing, the privacy answers and the published privacy policy must all say so.
- **Selectors on live pages.** Threads, Instagram, TikTok, YouTube and Facebook have not been checked on live pages. Run the platform checks in [`TESTING-GUIDE.md`](./TESTING-GUIDE.md) before submitting.
- **Performance.** An earlier 1.1.0 build slowed the browser. #13649 fixed the cause found, and the live check in step 1 is still owed.
- **Version.** The package version is `1.1.1`, so the next tag is `extension-browser-v1.1.1`. It is independent of the product release tags.
