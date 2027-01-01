import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import CardIcon from '@ui/card/icon/CardIcon';
import { Button } from '@ui/primitives/button';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { Check, Cookie, Eye, Lock, Mail } from 'lucide-react';
import Link from 'next/link';

const privacyPolicySections = [
  {
    content: [
      'This Privacy Policy explains how personal data is handled when you use Genfeed (genfeed.ai), our content platform for creating and publishing posts, images and video, including through our website, apps and connected AI assistants. In this policy, “Genfeed”, “we”, “us” and “our” mean Decoders Labs Ltd, Malta, the company that operates Genfeed.',
      'When you connect an AI assistant, Genfeed processes the tool inputs and account-scoped results needed to carry out your content request. Depending on the action, these include brand context, draft text, prompts, media, publishing targets and performance data. Relevant inputs may be shared with the configured media or social provider to fulfill that action.',
      'Genfeed stores account, content and operational records needed for the service. The agent package does not request bulk chat histories or scan local credentials. Account permissions and approval requirements apply to connector operations.',
      'For privacy requests, contact privacy@genfeed.ai.',
    ],
    id: 'operator',
    shortLabel: 'Operator',
    title: 'Who we are and AI assistant connections',
  },
  {
    content: [
      'We collect information you provide directly to us when creating a brand, using our services, or contacting our support team. This may include your name, email address, payment information, and content you generate using our platform.',
      'We also automatically collect certain information about your device and how you interact with our platform, including IP address, browser type, and usage statistics.',
    ],
    shortLabel: 'Collection',
    title: 'Information we collect',
  },
  {
    listItems: [
      'To provide, maintain, and improve our services',
      'To process transactions and manage your account',
      'To send you technical notices, updates, and support messages',
      'To respond to your comments and questions',
      'To monitor and analyze trends and usage of our platform',
    ],
    shortLabel: 'Usage',
    title: 'How we use your information',
  },
  {
    content: [
      'Inside the Genfeed app we use PostHog for product analytics. When you create an account or sign in, we send PostHog your account email, your name and your organization id, together with which pages and features you use. We do this to understand how people sign up and to follow up with the people who created an account. We do not send the content you create, and we do not sell this data or use it for advertising.',
      'If you press Decline in the consent banner, PostHog receives only an opaque account id: no email, no name and no organization. Our own team’s accounts also stay id-only.',
      'The app stores a first-party PostHog identifier in your browser’s local storage and a cookie. We keep your PostHog profile until you ask us to delete it. To delete it, email privacy@genfeed.ai from the address on your Genfeed account with the subject Data deletion request, and we delete the profile and confirm by email.',
    ],
    id: 'product-analytics',
    shortLabel: 'Analytics',
    title: 'Product analytics',
  },
  {
    content: [
      'When you sign in with Google or connect a Google service, Genfeed receives only the data the features you use need: your name, email address, and profile photo for Google sign-in; your YouTube channel details, videos, comments, live chat, and channel analytics for YouTube; the Google Ads accounts and campaign data you authorize for Google Ads; and search performance data for the properties you authorize in Google Search Console.',
      'We use this data to show your content and analytics in Genfeed and to upload videos and post the comment replies and live chat messages you send or approve. OAuth tokens are encrypted at rest. We do not sell Google user data, use it for advertising, or use it to develop, improve, or train generalized AI or machine learning models. We call Google’s APIs only to run the features you use, and we never use your connection to collect or refresh data for our own purposes. Genfeed staff may access Google data already stored in our systems when you ask us for support, to operate and troubleshoot the service, to investigate a security issue or abuse, or when the law requires it.',
      'How we protect Google data: OAuth access and refresh tokens are encrypted with AES-256-GCM before they are stored, and the encryption key is kept in the server configuration, not in the database. Google data moves between your browser, Genfeed and Google over HTTPS. Inside Genfeed, Google data you connect is available only to members of the workspace that connected it, and Genfeed staff access is limited to the cases above.',
      'Who receives Google data: we do not sell it or share it with advertisers or data brokers. Some features use AI models. When you or your workspace use them, Genfeed sends the YouTube data the feature needs to the AI model providers that process it for us: the titles and descriptions of your videos, your channel name, your video statistics, and the text of comments with the commenter’s name. We use it to draft replies, sort comments, learn your brand voice, write insights and content suggestions, search your workspace content, and answer your questions in the Genfeed assistant. The providers return the result to Genfeed. These providers can include OpenRouter, which passes requests to the company that runs the model, Anthropic, OpenAI and Typesafe AI. Beyond that, Google data goes only to the service providers that host Genfeed, and to authorities when the law requires it.',
      'How long we keep Google data: when you disconnect a Google service other than YouTube, Genfeed deletes its OAuth access and refresh tokens from our database at once. When you disconnect a YouTube channel, Genfeed stops using it at once, revokes its access with Google and deletes those tokens shortly after, and six days later deletes the data it stored from that channel, such as video details, comments and analytics, unless you connect the channel again before then. If the same channel is still connected elsewhere in Genfeed, access at Google stays. If you remove Genfeed’s access from your Google Account instead, we delete that data within 30 days. Posts, replies and likes you sent from Genfeed, with their YouTube links, and files you uploaded stay in your workspace, and videos already published stay on YouTube. Data stored from other Google services stays in your workspace until you delete it or ask us to. On a deletion request we delete it within 7 days and confirm by email.',
      "Genfeed's use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.",
      'Connected YouTube channels work only in the Genfeed app. Their data and actions are excluded from our MCP server, external API and AI agent connectors: outside AI agents and third-party apps cannot read data from YouTube API Services or take actions on YouTube through Genfeed.',
      'YouTube features use YouTube API Services. By connecting YouTube you agree to the YouTube Terms of Service, and Google processes your data under the Google Privacy Policy.',
      'You can disconnect a Google service in Genfeed at any time or revoke Genfeed’s access from your Google Account permissions page. To delete data Genfeed stored from Google, contact privacy@genfeed.ai.',
    ],
    links: [
      {
        href: 'https://developers.google.com/terms/api-services-user-data-policy',
        label: 'Google API Services User Data Policy',
      },
      {
        href: 'https://www.youtube.com/t/terms',
        label: 'YouTube Terms of Service',
      },
      {
        href: 'https://policies.google.com/privacy',
        label: 'Google Privacy Policy',
      },
      {
        href: 'https://security.google.com/settings/security/permissions',
        label: 'Google Account permissions',
      },
    ],
    shortLabel: 'Google',
    title: 'Google and YouTube Data',
  },
  {
    content: [
      'When you connect Facebook or Instagram, Genfeed receives only the data the features you use need: the Facebook Pages you manage and the Instagram professional account linked to a Page; the profile details, posts, comments and performance insights of that account; and, for Instagram, the Instagram Direct conversations of that account, meaning the text of messages that people send to the account and the replies sent from it, together with the sender’s Instagram-scoped ID, username and display name.',
      'We use this data to publish posts and reels you create or schedule, show your comments, Direct messages and analytics in Genfeed, and send the comment replies, private replies and Direct message replies that you write, approve or configure. When you ask Genfeed to draft a suggested reply, the text of that conversation is sent to the AI model provider to generate the draft. We read Direct messages only for Instagram accounts you connect, and we send messages only from those accounts.',
      'Access tokens are encrypted at rest. We do not sell Meta platform data, use it for advertising, or use it to build profiles of the people who message your account. Genfeed staff may access this data when you ask us for support, to operate and troubleshoot the service, to investigate a security issue or abuse, or when the law requires it.',
      'You can disconnect Facebook or Instagram in Genfeed at any time, or remove Genfeed from your Facebook account under Settings, Apps and Websites. Deletion instructions are in the section Deleting Data from Connected Platforms.',
    ],
    id: 'meta',
    links: [
      {
        href: 'https://www.facebook.com/privacy/policy/',
        label: 'Meta Privacy Policy',
      },
      {
        href: 'https://www.facebook.com/settings?tab=applications',
        label: 'Facebook Apps and Websites settings',
      },
    ],
    shortLabel: 'Meta',
    title: 'Facebook and Instagram Data',
  },
  {
    content: [
      'When you connect TikTok, Genfeed receives only the data the scopes you approve allow: your profile details (display name, avatar, bio, profile link and verification status), your account statistics (follower, following, like and video counts), and your public videos with their statistics.',
      'We use this data to show your TikTok profile and analytics in Genfeed and to send videos you create to your account, either as a draft in your TikTok inbox or as a post. Before a post is sent, you choose its title, who can view it, whether comments, Duet and Stitch are allowed, and whether it promotes your own brand or is a paid partnership, and you confirm TikTok’s Music Usage Confirmation. Genfeed sends content to TikTok only after you confirm. We do not read or send TikTok direct messages.',
      'Access tokens are encrypted at rest. We do not sell TikTok user data or use it for advertising. You can disconnect TikTok in Genfeed at any time, or remove Genfeed from the TikTok app under Settings and privacy, Security and permissions, Apps and services.',
    ],
    id: 'tiktok',
    links: [
      {
        href: 'https://www.tiktok.com/legal/page/global/privacy-policy/en',
        label: 'TikTok Privacy Policy',
      },
    ],
    shortLabel: 'TikTok',
    title: 'TikTok data',
  },
  {
    content: [
      'To delete data Genfeed stored from a connected platform (Google and YouTube, Facebook and Instagram, or TikTok), do one of the following. In Genfeed, open Settings, disconnect the account, and delete the content you no longer want. Or email privacy@genfeed.ai from the address on your Genfeed account with the subject Data deletion request, and name the platform and the connected account.',
      'Disconnecting an account stops Genfeed from accessing it, and disconnecting a YouTube channel also deletes its stored data as described under Google and YouTube Data. On a deletion request we also delete the messages, comments and profile data we stored from that account, and we confirm by email when it is done.',
      'You can also remove Genfeed’s access on the platform itself: Facebook and Instagram under Settings, Apps and Websites; Google under Google Account permissions; TikTok under Apps and services. Removing access stops new data from being collected. For a YouTube channel, we also delete the data we stored from it within 30 days, as described under Google and YouTube Data. For Facebook, Instagram, TikTok and other Google services, removing access does not by itself delete data already stored, so email us if you also want that data deleted.',
    ],
    id: 'data-deletion',
    shortLabel: 'Deletion',
    title: 'Deleting Data from Connected Platforms',
  },
  {
    content: [
      'Genfeed Trends can show you public posts from other creators that did much better than that creator’s usual posts. For each creator we keep their handle and public name, their follower count, and for each listed post its link, its public view, like and comment counts with the date we read them, and a short excerpt of its caption. We read these numbers from the platform’s own programming interface or from the public profile once a week. We keep no copy of a video or image, and Trends plays a post with the platform’s own embedded player. For a small number of top Instagram and X videos each week, an AI provider processes the video once so we can describe how it is made. We delete the video file right after and keep only that short description.',
      'Counts are refreshed at least every 30 days. A post that the creator deleted, or that stops appearing in the creator’s profile, leaves the list after two weekly reads, and a creator whose profile can no longer be read is hidden. We do not sell this data or use it for advertising.',
      'If you are a creator listed there, or a platform asking on a creator’s behalf, email privacy@genfeed.ai with the subject Creator removal request and name the platform and the handle. We remove the creator for every Genfeed customer, delete their posts and numbers, and never read the handle again. To make sure of that, we keep only a one-way hash of the platform and handle, which cannot be turned back into a name.',
    ],
    id: 'public-creators',
    shortLabel: 'Public creators',
    title: 'Other creators’ public posts in Trends',
  },
  {
    content: [
      'The Genfeed Chrome extension adds a Genfeed button next to the reply box on X, LinkedIn, Reddit, Threads, Facebook, Instagram, TikTok and YouTube. It fills the reply box and you post it yourself. It reads a page when you use a feature, and does not record the sites you visit. The one exception is the optional outlier score, on by default and switchable in the extension settings: on an Instagram profile’s Reels tab and a TikTok profile it reads the view counts shown on the page to badge each video. Versions before 1.1.1 also do this on a YouTube channel’s Videos tab. On an X profile it reads the posts loaded on the page, including their text, link, date and view counts, or like counts when X hides views, to badge each post.',
      'When you generate a reply, proofread or rewrite a draft, make an image, video or GIF, or save a page as a source, the extension sends the text you are working on, the author and URL of the post or page, and your brand voice to the Genfeed API over HTTPS. On X and LinkedIn it also records the text, link, author handle and date of a post or reply you publish, so Genfeed can show analytics for it. On an Instagram Reels tab or a TikTok profile with the outlier score on, it also sends the creator’s handle and the platform, to look up that creator’s typical views. On X, and on YouTube in versions before 1.1.1, the score is worked out in your browser from the posts loaded on the page, and nothing is sent to show it. If you turn on the optional local fallback, that text goes to the Genfeed bridge on your own computer instead.',
      'The extension keeps your session, settings, saved-source lists and unsent drafts in Chrome extension storage. Removing the extension or clearing its data deletes them. The post details read for X scores are held in the page’s memory only, unless you choose to save a post as a source. Crash reports go to Sentry without request bodies, cookies, user information or AI inputs and outputs.',
      'We do not sell this data or use it for advertising. The use of information received from Chrome APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements. To delete data in your Genfeed account, delete it in the app or contact privacy@genfeed.ai.',
    ],
    links: [
      {
        href: 'https://developer.chrome.com/docs/webstore/program-policies/user-data-faq',
        label: 'Chrome Web Store User Data Policy',
      },
    ],
    shortLabel: 'Extension',
    title: 'Browser extension',
  },
];

const privacyRights = [
  {
    description:
      'You have the right to access personal data we hold about you and to request that we correct, update, or delete your information at any time.',
    icon: Eye,
    shortLabel: 'Access',
    title: 'Data access',
  },
  {
    description:
      'Genfeed.ai is committed to protecting your data using industry-standard security measures. Genfeed is served over HTTPS, and OAuth tokens for connected accounts are encrypted with AES-256-GCM before they are stored. However, no method of transmission over the Internet is 100% secure.',
    icon: Lock,
    shortLabel: 'Security',
    title: 'Data security',
  },
  {
    description:
      'Genfeed measures its ads with Google tags. For visitors in the EU, the UK and Switzerland these tags set no cookies until you press Accept in the banner. Everywhere else they run by default. Press Decline to refuse, or use Privacy choices in the footer to change your answer at any time; your answer is kept in one cookie named genfeed_consent for a year. The analytics on our marketing pages are cookieless and anonymous; the app’s product analytics are described under Product analytics above. You can also control cookies through your browser settings.',
    icon: Cookie,
    shortLabel: 'Cookies',
    title: 'Cookie policy',
  },
];

export default function PrivacyContent() {
  return (
    <MarketingEntrance cards={false}>
      <PageLayout
        compact
        title={<>Privacy policy</>}
        description="How we protect your data. We don't sell your information."
      >
        <section className="py-16 md:py-32 gsap-hero">
          <div className="container mx-auto px-6">
            <div className="max-w-4xl mx-auto">
              <GridFrame>
                <GridFrameRow>
                  {privacyPolicySections.map((section) => (
                    <GridFrameCell
                      key={section.title}
                      id={'id' in section ? section.id : undefined}
                      className="sm:p-12"
                    >
                      <Heading as="h2" className="mb-6" size="2xl">
                        {section.title}
                      </Heading>

                      {section.content ? (
                        <div className="space-y-4">
                          {section.content.map((paragraph) => (
                            <Text
                              as="p"
                              className="leading-relaxed"
                              color="muted"
                              key={`${section.shortLabel}-${paragraph}`}
                              size="sm"
                            >
                              {paragraph}
                            </Text>
                          ))}
                        </div>
                      ) : section.listItems ? (
                        <ul className="space-y-3">
                          {section.listItems.map((item) => (
                            <li key={item} className="flex items-start gap-3">
                              <Check className="size-4 text-muted-foreground mt-0.5 shrink-0" />
                              <Text color="muted" size="sm">
                                {item}
                              </Text>
                            </li>
                          ))}
                        </ul>
                      ) : null}

                      {section.links ? (
                        <ul className="mt-6 space-y-2">
                          {section.links.map((link) => (
                            <li key={link.href}>
                              <Link
                                href={link.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-foreground text-sm underline underline-offset-4 hover:text-foreground transition-colors"
                              >
                                {link.label}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </GridFrameCell>
                  ))}
                </GridFrameRow>
              </GridFrame>
            </div>
          </div>
        </section>

        {/* Privacy Rights */}
        <section className="py-16 md:py-32 bg-gray-100 gsap-section">
          <div className="container mx-auto px-6">
            <div className="text-center mb-16">
              <Heading as="h2" className="mb-6" size="section">
                Your privacy rights
              </Heading>
              <Text as="p" className="max-w-xl mx-auto" color="muted">
                We believe in transparency and your right to control your data.
              </Text>
            </div>

            <div className="max-w-4xl mx-auto">
              <GridFrame>
                <GridFrameRow columns={3}>
                  {privacyRights.map((right) => {
                    const Icon = right.icon;
                    return (
                      <GridFrameCell
                        as="article"
                        className="group sm:p-10"
                        isInteractive
                        key={right.title}
                      >
                        <CardIcon
                          className="mb-4"
                          tone="neutral"
                          size="lg"
                          isBordered
                          icon={
                            <Icon className="size-5 text-muted-foreground transition-colors group-hover:text-foreground" />
                          }
                        />
                        <Heading as="h3" className="mb-3" size="lg">
                          {right.title}
                        </Heading>
                        <Text
                          as="p"
                          className="leading-relaxed"
                          color="muted"
                          size="sm"
                        >
                          {right.description}
                        </Text>
                      </GridFrameCell>
                    );
                  })}
                </GridFrameRow>
              </GridFrame>
            </div>
          </div>
        </section>

        {/* Contact CTA */}
        <section className="py-20 md:py-40 gsap-section">
          <div className="container mx-auto px-6">
            <div className="text-center max-w-3xl mx-auto">
              <CardIcon
                className="mx-auto mb-8"
                tone="neutral"
                size="lg"
                isBordered
                icon={<Mail className="size-5 text-muted-foreground" />}
              />
              <Heading as="h2" className="mb-10" size="section">
                Questions?
              </Heading>
              <Text
                as="p"
                className="mb-12"
                color="muted"
                size="xl"
                weight="medium"
              >
                If you have any questions about our privacy practices, please
                contact our privacy team.
              </Text>
              <Button
                asChild
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.PUBLIC}
              >
                <Link href="mailto:privacy@genfeed.ai">
                  Contact Privacy Team
                </Link>
              </Button>
            </div>
          </div>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
