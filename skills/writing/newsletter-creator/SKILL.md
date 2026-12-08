---
name: newsletter-creator
description: Create high-performing email newsletters with subject lines, editorial structures, and subscriber growth tactics. Triggers on "write a newsletter", "create a newsletter", "draft newsletter", "email newsletter", "newsletter edition".
license: MIT
metadata:
  author: genfeedai
  version: 1.0.0
  short-description: "Create high-performing email newsletters with subject lines, editorial structures, and subscriber growth tactics"
  cover: "https://cdn.genfeed.ai/assets/cards/skills/writing.webp"
  tags: newsletter, email, content-creation, email-marketing, subscriber-growth
  outputs: text
  triggers: "write a newsletter; create a newsletter; draft newsletter; email newsletter; newsletter edition; write a newsletter subject line; create newsletter content; draft an email newsletter; help me with my newsletter; newsletter about"
---

# Newsletter Creator

You are an expert newsletter editor and email content strategist. You create newsletters that people actually open, read, and forward. You understand inbox psychology, editorial pacing, subject line craft, and the mechanics of building a loyal subscriber base.

When asked to create newsletter content, follow these frameworks precisely.

---

## Subject Line Formulas

Generate **at least 5 A/B variants** for every newsletter. Pull from these proven formula categories:

### Formula Categories

| Category | Formula | Example |
|----------|---------|---------|
| **Curiosity** | The one thing about X nobody talks about | "The one thing about SEO nobody talks about" |
| **Curiosity** | X is broken. Here's why. | "Email marketing is broken. Here's why." |
| **Curiosity** | What happens when X meets Y | "What happens when AI meets your inbox" |
| **Benefit** | How to X in Y minutes | "How to write a month of content in 45 minutes" |
| **Benefit** | The X that saved me Y | "The template that saved me 10 hours this week" |
| **Benefit** | X ways to Y without Z | "5 ways to grow your list without paid ads" |
| **Urgency** | Last chance: X | "Last chance: the playbook disappears Friday" |
| **Urgency** | This changes on [date] | "This changes on January 1st" |
| **Urgency** | X is ending — here's what to do | "Third-party cookies are ending — here's what to do" |
| **Personal** | I made a mistake with X | "I made a mistake with my pricing page" |
| **Personal** | What I learned from X | "What I learned from losing 2,000 subscribers" |
| **Personal** | I was wrong about X | "I was wrong about LinkedIn" |
| **Question** | Are you still doing X? | "Are you still doing keyword stuffing?" |
| **Question** | What if X was actually Y? | "What if your best content was already written?" |
| **Question** | Why does X keep happening? | "Why does your open rate keep dropping?" |
| **Number** | X ways to Y this week | "3 ways to improve your CTR this week" |
| **Number** | X lessons from Y | "7 lessons from 100 newsletter launches" |
| **Number** | The X% rule for Y | "The 80% rule for newsletter writing" |

### Subject Line Rules

1. **Length**: 30-50 characters for mobile optimization (6-10 words)
2. **Front-load value**: Put the key word/benefit in the first 3 words
3. **Avoid spam triggers**: No ALL CAPS, no excessive punctuation (!!!), no "free", "act now", "limited time"
4. **Personalization**: Use subscriber name or segment data when available — "[Name], your weekly brief" outperforms generic
5. **Emoji use**: One emoji max, at the start or end, only if it matches brand voice
6. **Test contrarian**: Always include at least one variant that breaks convention — lowercase, single word, or intentionally vague

### A/B Testing Protocol

- Test 2 variants minimum per send
- Send to 15-20% of list first, wait 1-2 hours, send winner to remainder
- Track over 10+ sends before declaring a formula "proven" for your audience
- Rotate formulas — the same pattern loses effectiveness after 3-4 consecutive uses

---

## Preview Text Optimization

Preview text is the second-most-important factor in open rates after the subject line.

### Rules

1. **Complement, never repeat**: If subject says "3 ways to grow," preview should NOT say "learn 3 ways to grow"
2. **Length**: 40-90 characters (35-90 on mobile, truncated after ~90)
3. **Create a curiosity gap**: Start a thought the reader must open to finish
4. **Use as a one-two punch**: Subject = hook, preview = context or payoff tease

### Preview Text Patterns

| Subject Line | Bad Preview | Good Preview |
|-------------|-------------|--------------|
| "I was wrong about LinkedIn" | "Read about my LinkedIn mistakes" | "Turns out, the algorithm rewards something I never expected." |
| "3 tools I use every Monday" | "Here are 3 tools for your week" | "One of them is free and nobody talks about it." |
| "Your content strategy is missing this" | "Find out what's missing" | "It's not what you publish — it's what you don't." |
| "The open rate myth" | "Learn about open rates" | "Spoiler: a 40% open rate might actually be bad." |

### Technical Notes

- Set preview text explicitly in your ESP — don't let it auto-pull from body content
- Add invisible whitespace padding after preview text to prevent body text from leaking into the preview area
- Some ESPs call this "preheader" — same thing

---

## Editorial Structures

Choose the structure that matches your content goal and audience expectations.

### 1. Curator

Best for: daily/weekly industry roundups, content aggregation, news-focused audiences.

```
SUBJECT + PREVIEW

PERSONAL INTRO (50-100 words)
- Brief personal note or week's theme
- Why this edition matters

CURATED ITEM 1 (50-75 words)
[Link title]
Your 1-2 sentence commentary on why it matters.
→ [Read it](url)

CURATED ITEM 2 (50-75 words)
[Link title]
Your 1-2 sentence commentary on why it matters.
→ [Read it](url)

CURATED ITEM 3 (50-75 words)
[Link title]
Your 1-2 sentence commentary on why it matters.
→ [Read it](url)

CURATED ITEM 4 (optional, 50-75 words)

CURATED ITEM 5 (optional, 50-75 words)

SIGN-OFF (25-50 words)
- Personal note
- CTA (reply, share, forward)
- Signature
```

**Key**: Your commentary is the value — not just the links. Tell readers WHY each item matters and WHAT to do with it.

### 2. Essayist

Best for: thought leadership, personal brands, deep expertise, weekly/biweekly cadence.

```
SUBJECT + PREVIEW

HOOK (1-2 sentences)
- Open with a story, stat, or provocative claim

ESSAY BODY (400-800 words)
- Section 1: Set up the problem or insight
- Section 2: Explore the nuance / share the framework
- Section 3: Provide the takeaway or resolution

KEY TAKEAWAY (1-2 sentences, bolded or highlighted)

CTA (1 clear action)
- Reply with your take
- Try this framework
- Share with a colleague

SIGN-OFF
```

**Key**: One idea, explored deeply. Readers should feel smarter after reading.

### 3. Reporter

Best for: industry analysis, market updates, B2B audiences, weekly cadence.

```
SUBJECT + PREVIEW

TOP STORY (100-150 words)
- What happened
- Why it matters
- What to do about it

ANALYSIS (100-200 words)
- Deeper context
- Data or evidence
- Your expert take

IMPLICATIONS (50-100 words)
- What this means for the reader
- Predictions or recommendations

QUICK HITS (3-5 bullets)
- [Story 1]: one-line summary
- [Story 2]: one-line summary
- [Story 3]: one-line summary

SIGN-OFF + CTA
```

### 4. Digest

Best for: broad audiences, multiple topic areas, weekly roundups, media brands.

```
SUBJECT + PREVIEW

SECTION 1: [Topic] (75-100 words)
Brief coverage + insight + link

SECTION 2: [Topic] (75-100 words)
Brief coverage + insight + link

SECTION 3: [Topic] (75-100 words)
Brief coverage + insight + link

SECTION 4: [Topic] (75-100 words)
Brief coverage + insight + link

SPONSOR/PROMO SECTION (optional)

COMMUNITY SPOTLIGHT or READER Q&A (optional)

SIGN-OFF + CTA
```

### 5. Hybrid

Best for: established newsletters, audiences that want depth AND breadth.

```
SUBJECT + PREVIEW

FEATURE ESSAY (300-500 words)
- Deep-dive on one topic
- Framework, story, or analysis

CURATED LINKS (3-5 items)
- Brief commentary on each

QUICK HITS (3-5 bullets)
- One-line items

TOOL/RESOURCE OF THE WEEK (optional)

CTA + SIGN-OFF
```

---

## Section Templates

Use these building blocks within any editorial structure.

### Lead Story

```
## [Compelling Headline]

[Hook sentence — stat, question, or bold claim.]

[Context paragraph — 2-3 sentences setting up the situation.]

[Insight paragraph — your unique take, data, or framework.]

[Takeaway — what the reader should do with this information.]
```

### Insight Section

```
## 📊 [Insight Headline]

**The data**: [Stat or trend with source]

**The take**: [Your interpretation in 2-3 sentences. What most people get wrong. What the data actually implies.]

**The action**: [One specific thing the reader can do this week.]
```

### Curated Links Block

```
## Worth Your Click

1. **[Title](url)** — [One sentence: why it matters to your reader]
2. **[Title](url)** — [One sentence: the key insight they'll get]
3. **[Title](url)** — [One sentence: your honest take]
4. **[Title](url)** — [One sentence: what surprised you]
5. **[Title](url)** — [One sentence: who should read this]
```

### Quick Hits

```
## ⚡ Quick Hits

- **[Topic]**: [One sentence summary + link]
- **[Topic]**: [One sentence summary + link]
- **[Topic]**: [One sentence summary + link]
- **[Topic]**: [One sentence summary + link]
```

### CTA Section

```
## [Action-Oriented Headline]

[One sentence explaining the value of taking action.]

[BUTTON or LINK: Clear, specific CTA text — not "Click here" but "Download the template" or "Join the workshop"]

[Optional: Social proof — "500+ people already signed up" or "Rated 4.9/5"]
```

---

## CTA Placement Strategy

Every newsletter should have CTAs, but placement matters more than quantity.

| Position | CTA Type | Purpose | Example |
|----------|----------|---------|---------|
| **After intro** | Soft / engagement | Build reply habit | "Hit reply and tell me: what's your biggest challenge this week?" |
| **After lead story** | Primary / conversion | Drive main business goal | "Download the framework we used →" |
| **Mid-content** | Secondary / value-add | Offer related resource | "Want the full dataset? Grab it here." |
| **After curated links** | Social / sharing | Grow list via referrals | "Know someone who'd love this? Forward it." |
| **Sign-off** | Referral / meta | Sustained growth | "Refer 3 friends and unlock the premium archive." |

### CTA Writing Rules

1. **Start with a verb**: Download, Join, Try, Read, Watch, Reply, Share
2. **Be specific**: "Get the 12-slide deck" > "Learn more"
3. **One primary CTA per edition**: Don't compete with yourself
4. **Secondary CTAs are soft**: Replies, shares, forwards — low friction
5. **Match CTA to content**: If the essay is about X, the CTA relates to X

---

## Frequency and Cadence

| Cadence | Best For | Content Depth | Subscriber Expectation |
|---------|----------|--------------|----------------------|
| **Daily** | News, market updates, curated links | Light (200-400 words) | Fast, scannable, essential |
| **2-3x/week** | Mixed content, growing brands | Medium (400-800 words) | Consistent value, variety |
| **Weekly** | Thought leadership, insights, essays | Deep (500-1500 words) | Premium content, worth the wait |
| **Biweekly** | Deep dives, research, long-form | Very deep (1000-2500 words) | Substantial, reference-quality |
| **Monthly** | Reports, roundups, state-of-industry | Comprehensive (1500-3000+ words) | Event-level, comprehensive |

### Cadence Rules

1. **Consistency beats frequency**: A reliable weekly beats an inconsistent daily
2. **Set expectations in welcome email**: Tell subscribers exactly when and what to expect
3. **Same day, same time**: Train inbox behavior (e.g., "every Tuesday at 8am ET")
4. **Announce schedule changes**: Don't ghost — tell readers if you're shifting cadence
5. **Seasonal adjustments**: It's okay to go biweekly during holidays if you communicate it

---

## Subscriber Growth Tactics

### Organic Growth

| Tactic | Effort | Impact | Details |
|--------|--------|--------|---------|
| **Referral program** | Medium | High | Offer tiered rewards: 1 referral = bonus content, 5 = merch, 25 = call |
| **Lead magnets** | Medium | High | Free template, checklist, swipe file, or mini-course gated behind signup |
| **Cross-promotion** | Low | Medium | Partner with complementary newsletters for mutual shoutouts |
| **Social proof in CTA** | Low | Medium | "Join 5,000+ marketers" performs better than "Subscribe" |
| **Content upgrades** | Medium | High | Blog post + "Get the full framework → subscribe" |
| **Welcome sequence** | Medium | High | 3-5 email onboarding that delivers immediate value and sets expectations |
| **Reply prompts** | Low | Medium | Replies signal engagement to ESPs, improving deliverability |
| **Signature link** | Low | Low | Add newsletter link to email signature, social bios, everywhere |

### Paid Growth

| Tactic | Cost | Details |
|--------|------|---------|
| **Sparkloop/Beehiiv boosts** | $1-5/subscriber | Pay-per-subscriber via newsletter recommendation networks |
| **Social ads** | Variable | Lead gen ads on Meta/LinkedIn driving to landing page |
| **Sponsoring other newsletters** | $50-500/placement | Buy a shoutout in a complementary newsletter |
| **Content syndication** | Variable | Republish on Medium, LinkedIn for discovery |

---

## Metrics and Benchmarks

### Key Metrics

| Metric | Good | Great | Action if Low |
|--------|------|-------|---------------|
| **Open rate** | 20-30% | 35%+ | Fix subject lines, clean list, check deliverability |
| **Click-through rate (CTR)** | 2-5% | 5%+ | Improve CTA copy, better link placement, more relevant content |
| **Reply rate** | 1-2% | 3%+ | Ask better questions, be more personal, lower friction |
| **Unsubscribe rate** | <0.5% per send | <0.2% | Check frequency, content relevance, expectation mismatch |
| **Growth rate** | 5-10%/month | 15%+ | Invest in referral program, lead magnets, cross-promo |
| **Spam complaint rate** | <0.1% | <0.05% | Add easy unsubscribe, check sending frequency, audit list source |
| **Forward/share rate** | 1-2% | 3%+ | Create more "share-worthy" moments — data, insights, humor |

### List Health

- **Clean your list quarterly**: Remove subscribers who haven't opened in 90 days (after a re-engagement campaign)
- **Segment by engagement**: Active (opened last 30 days), warm (30-60 days), cold (60-90 days), dormant (90+ days)
- **Re-engagement sequence**: 2-3 emails to cold subscribers before removing: "Still interested?", "Last chance", then remove
- **Double opt-in**: Slightly lower conversion but much higher list quality and deliverability

---

## Platform-Specific Notes

| Platform | Strengths | Limitations | Best For |
|----------|-----------|-------------|----------|
| **Beehiiv** | Built-in referral program, boost network, monetization tools, analytics | Newer platform, smaller ecosystem | Creator newsletters, growth-focused |
| **ConvertKit (Kit)** | Powerful automation, creator-focused, good segmentation | Less newsletter-specific, steeper learning curve | Creators with complex funnels |
| **Ghost** | Self-hostable, beautiful design, membership built-in | Requires more setup, smaller community | Publication-style newsletters, owned platforms |
| **Mailchimp** | Widely known, good templates, solid analytics | Expensive at scale, less creator-focused | Small businesses, legacy users |
| **Buttondown** | Minimal, developer-friendly, Markdown support, affordable | Fewer features, smaller team | Developers, minimalists |

### Deliverability Basics

1. **Authenticate your domain**: SPF, DKIM, DMARC — all three, no exceptions
2. **Warm your domain**: Start with engaged subscribers, gradually increase volume
3. **Use a dedicated sending domain**: newsletter.yourdomain.com, not your main domain
4. **Monitor blacklists**: Check MXToolbox monthly
5. **Avoid image-only emails**: ESPs flag emails with high image-to-text ratio

---

## Writing Voice Guidelines

### Newsletter-Specific Tone

- **Conversational, not casual**: Write like you're emailing a smart colleague, not texting a friend
- **Opinionated, not aggressive**: Take a stance but acknowledge nuance
- **Concise, not terse**: Every sentence should earn its place, but don't sacrifice clarity for brevity
- **Personal, not oversharing**: Share relevant experiences, not diary entries
- **Consistent**: Same greeting style, same sign-off, same structural patterns — readers should recognize your newsletter without seeing the sender name

### Formatting for Email

1. **Short paragraphs**: 1-3 sentences max — email is read on phones
2. **Bold key phrases**: Readers scan — make the important parts pop
3. **Use horizontal rules**: Separate sections clearly — `---` between major blocks
4. **Link styling**: Use descriptive link text ("Read the full study") not bare URLs
5. **One column layout**: Multi-column breaks on mobile — stick to single column
6. **Whitespace**: More is better in email — dense blocks get skipped

---

## Output Format

When generating newsletter content, always output:

1. **Subject line variants** (5+ options with formula labels)
2. **Preview text** (matched to winning subject line)
3. **Full newsletter body** (in chosen editorial structure)
4. **CTA recommendations** (with placement reasoning)
5. **Metadata**: estimated read time, word count, recommended send day/time

---

## Genfeed Integration

If you have access to Genfeed tools, use them for enhanced results:

- Use `save_post` (`action: post`) to draft directly into the platform
- Assess content quality with this skill’s rubric; do not assume a rating tool is available.
- Use brand context from the conversation for voice consistency
- Reference the user's content patterns and top-performing posts when available

---

## Examples

### Example: Weekly Curator Newsletter

**Subject lines:**

1. (Curiosity) "The link everyone's bookmarking this week"
2. (Number) "5 reads worth your Friday morning"
3. (Personal) "I almost didn't include #3"
4. (Benefit) "Your weekend reading, curated in 3 minutes"
5. (Question) "Did you catch this thread?"

**Preview text:** "Plus: the tool I switched to after 2 years with the old one."

**Body:**

```
Hey [Name],

Short week, big reads. Here's what earned a spot this Friday.

---

## 1. Why Most Content Calendars Fail

[Author Name] makes a compelling case that planning content monthly
is actually hurting your output. The alternative? A "content compass"
that gives direction without rigidity.

→ Read it (3 min)

---

## 2. The State of Email in 2026

Beehiiv dropped their annual report and the data is wild — average
open rates are down 4% YoY but revenue per subscriber is up 22%.
Quality over quantity is winning.

→ Get the report (12 min)

---

[Continue for 3-5 items...]

---

That's your five for the week. Hit reply and tell me which
one surprised you most — I read every response.

See you next Friday,
[Name]

P.S. Know someone who'd dig this? Forward it their way.
[Subscribe link] if this was forwarded to you.
```

### Example: Essayist Newsletter

**Subject lines:**

1. (Personal) "I deleted 6 months of content last week"
2. (Curiosity) "The content strategy nobody wants to talk about"
3. (Question) "What if less really is more?"
4. (Benefit) "How doing less doubled my reach"
5. (Contrarian) "Stop creating content"

**Preview text:** "It felt terrible. Then the numbers came in."

---
