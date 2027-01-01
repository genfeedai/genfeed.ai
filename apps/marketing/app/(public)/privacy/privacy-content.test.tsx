import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import PrivacyContent from './privacy-content';

vi.mock('@web-hooks/ui/use-marketing-entrance', () => ({
  useMarketingEntrance: () => ({ current: null }),
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({ children, title }: { children: ReactNode; title: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

describe('PrivacyContent operator and connector disclosure', () => {
  it('names the operator at a linkable anchor', () => {
    render(<PrivacyContent />);

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Who we are and AI assistant connections',
    });
    expect(heading.parentElement).toHaveAttribute('id', 'operator');
    expect(
      screen.getByText(
        /“Genfeed”, “we”, “us” and “our” mean Decoders Labs Ltd, Malta/,
      ),
    ).toBeInTheDocument();
  });

  it('explains what an AI assistant connection processes and shares', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /When you connect an AI assistant, Genfeed processes the tool inputs and account-scoped results/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /may be shared with the configured media or social provider/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/does not request bulk chat histories/),
    ).toBeInTheDocument();
  });
});

describe('PrivacyContent Google user data disclosure', () => {
  it('states the Limited Use commitment required for Google OAuth verification', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Google and YouTube Data',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /adheres to the Google API Services User Data Policy, including the Limited Use requirements/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/train generalized AI or machine learning models/),
    ).toBeInTheDocument();
  });

  it('names the protections applied to Google user data', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /How we protect Google data: OAuth access and refresh tokens are encrypted with AES-256-GCM/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /moves between your browser, Genfeed and Google over HTTPS/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /available only to members of the workspace that connected it/,
      ),
    ).toBeInTheDocument();
  });

  it('says YouTube is excluded from the MCP server, external API and agent connectors', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /Connected YouTube channels work only in the Genfeed app\. Their data and actions are excluded from our MCP server, external API and AI agent connectors/,
      ),
    ).toBeInTheDocument();
  });

  it('names the AI model providers that can receive YouTube data', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /can include OpenRouter, which passes requests to the company that runs the model, Anthropic, OpenAI and Typesafe AI\. Beyond that, Google data goes only to the service providers that host Genfeed/,
      ),
    ).toBeInTheDocument();
  });

  it('states who receives Google data and how long it is kept', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /Genfeed sends the YouTube data the feature needs to the AI model providers that process it for us: the titles and descriptions of your videos, your channel name, your video statistics, and the text of comments with the commenter’s name\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Genfeed deletes its OAuth access and refresh tokens from our database/,
      ),
    ).toBeInTheDocument();
  });

  it('says replies and live chat messages are the ones a person sends or approves', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /post the comment replies and live chat messages you send or approve\./,
      ),
    ).toBeInTheDocument();
  });

  it('says when YouTube data is deleted after access ends', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /stops using it at once, revokes its access with Google and deletes those tokens shortly after, and six days later deletes the data.*still connected elsewhere in Genfeed, access at Google stays\..*within 30 days\. Posts, replies and likes you sent from Genfeed, with their YouTube links,.*stay in your workspace/,
      ),
    ).toBeInTheDocument();
  });

  it('links the Google and YouTube policies and the revocation page', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByRole('link', {
        name: 'Google API Services User Data Policy',
      }),
    ).toHaveAttribute(
      'href',
      'https://developers.google.com/terms/api-services-user-data-policy',
    );
    expect(
      screen.getByRole('link', { name: 'YouTube Terms of Service' }),
    ).toHaveAttribute('href', 'https://www.youtube.com/t/terms');
    expect(
      screen.getByRole('link', { name: 'Google Privacy Policy' }),
    ).toHaveAttribute('href', 'https://policies.google.com/privacy');
    expect(
      screen.getByRole('link', { name: 'Google Account permissions' }),
    ).toHaveAttribute(
      'href',
      'https://security.google.com/settings/security/permissions',
    );
  });
});

describe('PrivacyContent Meta and TikTok disclosures', () => {
  it('describes Instagram Direct message handling and links the Meta policy', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Facebook and Instagram Data',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/the Instagram Direct conversations of that account/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Meta Privacy Policy' }),
    ).toHaveAttribute('href', 'https://www.facebook.com/privacy/policy/');
  });

  it('states that TikTok direct messages are not read', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'TikTok data' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/We do not read or send TikTok direct messages/),
    ).toBeInTheDocument();
  });

  it('gives data deletion instructions at a linkable anchor', () => {
    render(<PrivacyContent />);

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Deleting Data from Connected Platforms',
    });
    expect(heading.parentElement).toHaveAttribute('id', 'data-deletion');
    expect(screen.getAllByText(/privacy@genfeed\.ai/).length).toBeGreaterThan(
      0,
    );
  });

  it('tells public creators what is kept and how to have a handle removed', () => {
    render(<PrivacyContent />);

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Other creators’ public posts in Trends',
    });
    expect(heading.parentElement).toHaveAttribute('id', 'public-creators');
    expect(
      screen.getByText(/subject Creator removal request/),
    ).toBeInTheDocument();
  });
});

describe('PrivacyContent browser extension disclosure', () => {
  it('says what the X profile score reads, keeps and sends', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /On an X profile it reads the posts loaded on the page, .* or like counts when X hides views/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /On X, and on YouTube in versions before 1\.1\.1, the score is worked out in your browser .* nothing is sent to show it/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /post details read for X scores are held in the page’s memory only, unless you choose to save a post/,
      ),
    ).toBeInTheDocument();
  });

  it('limits the YouTube score to versions before 1.1.1', () => {
    render(<PrivacyContent />);

    expect(
      screen.getByText(
        /on an Instagram profile’s Reels tab and a TikTok profile it reads the view counts .* Versions before 1\.1\.1 also do this on a YouTube channel’s Videos tab\./,
      ),
    ).toBeInTheDocument();
  });
});
