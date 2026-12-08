'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type {
  BenchmarkArenaData,
  BenchmarkArenaMatchTally,
  BenchmarkContestant,
  BenchmarkData,
  BenchmarkMatch,
  BenchmarkTask,
} from '@public/benchmark/benchmark-loader';
import { parseArenaData } from '@public/benchmark/benchmark-loader';
import { ClipboardService } from '@services/core/clipboard.service';
import { EnvironmentService } from '@services/core/environment.service';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@ui/primitives/table';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import {
  ArrowRight,
  Check,
  Copy,
  Scale,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';

type StandingsView = 'automated' | 'human';
type DisplaySide = 'left' | 'right' | 'tie';
type CanonicalChoice = 'a' | 'b' | 'tie';

interface BenchmarkStandingsAndArenaProps {
  data: BenchmarkData;
  initialArena: BenchmarkArenaData | null;
}

interface RevealedVoteState {
  matchId: string;
  displayChoice: DisplaySide;
  canonicalChoice: CanonicalChoice;
  duplicate: boolean;
  offline: boolean;
  crowdTally: BenchmarkArenaMatchTally | null;
}

const LABEL_CLASS = 'text-sm font-medium text-foreground/60';

/** Deterministic per-match left/right swap avoids SSR hydration mismatch while preventing slot bias. */
function isMatchSwapped(matchId: string): boolean {
  let hash = 0;
  for (let index = 0; index < matchId.length; index += 1) {
    hash = (hash * 31 + matchId.charCodeAt(index)) >>> 0;
  }
  return hash % 2 === 1;
}

function toCanonicalChoice(
  displayChoice: DisplaySide,
  swapped: boolean,
): CanonicalChoice {
  if (displayChoice === 'tie') return 'tie';
  if (!swapped) {
    return displayChoice === 'left' ? 'a' : 'b';
  }
  return displayChoice === 'left' ? 'b' : 'a';
}

function formatPercent(count: number, total: number): string {
  if (total <= 0) return '0%';
  return `${Math.round((count / total) * 100)}%`;
}

function AutomatedLadder({
  data,
  contestantById,
}: {
  data: BenchmarkData;
  contestantById: ReadonlyMap<string, BenchmarkContestant>;
}) {
  const { season } = data;

  if (season.ladder.length === 0) {
    return (
      <div className="max-w-3xl border-y border-foreground/10 py-16">
        <Heading
          as="h2"
          className="text-4xl font-semibold tracking-[-0.02em] text-foreground"
        >
          The ladder is empty on purpose
        </Heading>
        <Text className="mt-5 max-w-xl text-base leading-7 text-foreground/70">
          {season.title} is announced with {season.contestantIds.length}{' '}
          contestants entered and no match recorded. Ranking models that have
          never met would be inventing a result, so there is nothing here until
          the first verdict lands in the journal.
        </Text>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Contestant</TableHead>
            <TableHead>Elo</TableHead>
            <TableHead>Matches</TableHead>
            <TableHead>W–L</TableHead>
            <TableHead>Void</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="tabular-nums">
          {season.ladder.map((entry) => {
            const contestant = contestantById.get(entry.contestantId);

            return (
              <TableRow key={entry.contestantId}>
                <TableCell>{entry.rank}</TableCell>
                <TableCell>
                  <span className="font-medium text-foreground">
                    {contestant?.label ?? entry.contestantId}
                  </span>
                  {contestant?.isCompiled ? (
                    <Badge className="ml-2" variant="secondary">
                      Genfeed
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell>{entry.rating}</TableCell>
                <TableCell>{entry.matches}</TableCell>
                <TableCell>
                  {entry.wins}–{entry.losses}
                </TableCell>
                <TableCell>{entry.voids}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function HumanArenaLadder({
  arena,
  contestantById,
  hasPlayableMatches,
}: {
  arena: BenchmarkArenaData | null;
  contestantById: ReadonlyMap<string, BenchmarkContestant>;
  hasPlayableMatches: boolean;
}) {
  if (!arena || arena.ladder.length === 0) {
    return (
      <div className="max-w-3xl border-y border-foreground/10 py-16">
        <Heading
          as="h2"
          className="text-4xl font-semibold tracking-[-0.02em] text-foreground"
        >
          No human votes yet
        </Heading>
        <Text className="mt-5 max-w-xl text-base leading-7 text-foreground/70">
          {hasPlayableMatches
            ? 'Cast a blind vote in the Arena below to open the community Elo ladder. One vote per visitor per match; ties are counted and leave ratings unchanged.'
            : 'The Human Arena computes community Elo from blind A/B votes on recorded matches. Voting opens here as soon as the first Season One matches publish.'}
        </Text>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Contestant</TableHead>
            <TableHead>Human Elo</TableHead>
            <TableHead>Votes</TableHead>
            <TableHead>W–L</TableHead>
            <TableHead>Ties</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="tabular-nums">
          {arena.ladder.map((entry) => {
            const contestant = contestantById.get(entry.contestantId);

            return (
              <TableRow key={entry.contestantId}>
                <TableCell>{entry.rank}</TableCell>
                <TableCell>
                  <span className="font-medium text-foreground">
                    {contestant?.label ?? entry.contestantId}
                  </span>
                  {contestant?.isCompiled ? (
                    <Badge className="ml-2" variant="secondary">
                      Genfeed
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell>{entry.rating}</TableCell>
                <TableCell>{entry.votes}</TableCell>
                <TableCell>
                  {entry.wins}–{entry.losses}
                </TableCell>
                <TableCell>{entry.ties}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function BlindArenaDeck({
  arena,
  contestantById,
  matches,
  onArenaUpdate,
  seasonId,
  taskById,
}: {
  arena: BenchmarkArenaData | null;
  contestantById: ReadonlyMap<string, BenchmarkContestant>;
  matches: readonly BenchmarkMatch[];
  onArenaUpdate: (next: BenchmarkArenaData) => void;
  seasonId: string;
  taskById: ReadonlyMap<string, BenchmarkTask>;
}) {
  const [matchIndex, setMatchIndex] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [revealed, setRevealed] = useState<RevealedVoteState | null>(null);
  const [sessionStats, setSessionStats] = useState({ agreed: 0, voted: 0 });
  const [copied, setCopied] = useState(false);

  const activeMatch = matches[matchIndex % matches.length] ?? null;
  const swapped = activeMatch ? isMatchSwapped(activeMatch.id) : false;
  const leftAnswer = activeMatch
    ? swapped
      ? activeMatch.b
      : activeMatch.a
    : null;
  const rightAnswer = activeMatch
    ? swapped
      ? activeMatch.a
      : activeMatch.b
    : null;
  const activeTask = activeMatch ? taskById.get(activeMatch.taskId) : undefined;

  const isRevealedForCurrent =
    activeMatch !== null && revealed?.matchId === activeMatch.id;

  const leftContestant = leftAnswer
    ? contestantById.get(leftAnswer.contestantId)
    : undefined;
  const rightContestant = rightAnswer
    ? contestantById.get(rightAnswer.contestantId)
    : undefined;

  const handleNext = useCallback(() => {
    setRevealed(null);
    setCopied(false);
    setMatchIndex((current) =>
      matches.length > 0 ? (current + 1) % matches.length : 0,
    );
  }, [matches.length]);

  const handleVote = useCallback(
    async (displayChoice: DisplaySide) => {
      if (!activeMatch || isSubmitting || isRevealedForCurrent) return;

      const canonicalChoice = toCanonicalChoice(displayChoice, swapped);
      setIsSubmitting(true);

      let duplicate = false;
      let offline = false;
      let crowdTally: BenchmarkArenaMatchTally | null =
        arena?.matchTallies[activeMatch.id] ?? null;

      try {
        const response = await fetch(
          `${EnvironmentService.apiEndpoint}/public/benchmark/votes`,
          {
            body: JSON.stringify({
              choice: canonicalChoice,
              contestantA: activeMatch.a.contestantId,
              contestantB: activeMatch.b.contestantId,
              matchKey: activeMatch.id,
              seasonKey: seasonId,
              taskKey: activeMatch.taskId,
            }),
            headers: { 'Content-Type': 'application/json' },
            method: 'POST',
          },
        );

        if (response.ok) {
          const payload = (await response.json()) as {
            data?: {
              duplicate?: boolean;
              matchTally?: BenchmarkArenaMatchTally;
            };
          };
          duplicate = payload.data?.duplicate === true;
          if (payload.data?.matchTally) {
            crowdTally = payload.data.matchTally;
          }
          const parsedNext = parseArenaData(payload.data);
          if (parsedNext) {
            onArenaUpdate(parsedNext);
          }
        } else {
          offline = true;
        }
      } catch {
        offline = true;
      } finally {
        setIsSubmitting(false);
      }

      const agreedWithJudges =
        activeMatch.verdict !== null &&
        ((canonicalChoice === 'tie' && activeMatch.verdict === 'void') ||
          canonicalChoice === activeMatch.verdict);

      setSessionStats((prev) => ({
        agreed: prev.agreed + (agreedWithJudges ? 1 : 0),
        voted: prev.voted + 1,
      }));
      setRevealed({
        canonicalChoice,
        crowdTally,
        displayChoice,
        duplicate,
        matchId: activeMatch.id,
        offline,
      });
    },
    [
      activeMatch,
      arena,
      isRevealedForCurrent,
      isSubmitting,
      onArenaUpdate,
      seasonId,
      swapped,
    ],
  );

  const handleArenaKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLFieldSetElement>) => {
      if (
        !activeMatch ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      if (!isRevealedForCurrent) {
        if (event.key === '1') void handleVote('left');
        if (event.key === '2') void handleVote('right');
        if (event.key === '3') void handleVote('tie');
      } else if (event.key.toLowerCase() === 'n') {
        handleNext();
      }
    },
    [activeMatch, handleNext, handleVote, isRevealedForCurrent],
  );

  const handleCopyShare = useCallback(async () => {
    if (!activeMatch || !revealed || !leftAnswer || !rightAnswer) return;
    const pickedLabel =
      revealed.displayChoice === 'tie'
        ? 'a tie'
        : revealed.displayChoice === 'left'
          ? (leftContestant?.label ?? leftAnswer.contestantId)
          : (rightContestant?.label ?? rightAnswer.contestantId);
    const taskTitle = activeTask?.title ?? activeMatch.taskId;
    const text = `Blind A/B on Genfeed Benchmark (${taskTitle}): I picked ${pickedLabel} between ${leftContestant?.label ?? leftAnswer.contestantId} and ${rightContestant?.label ?? rightAnswer.contestantId}. Vote blind: https://genfeed.ai/benchmark`;
    try {
      await ClipboardService.getInstance().copyToClipboard(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }, [
    activeMatch,
    activeTask,
    leftAnswer,
    leftContestant,
    revealed,
    rightAnswer,
    rightContestant,
  ]);

  if (!activeMatch || !leftAnswer || !rightAnswer) {
    return (
      <div className="rounded-xl border border-foreground/10 p-8 sm:p-10">
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="secondary">Blind A/B Arena</Badge>
          <Text className="text-sm text-foreground/60">
            Waiting for first recorded matches
          </Text>
        </div>
        <Heading
          as="h3"
          className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-foreground sm:text-3xl"
        >
          Vote blind against the LLM judge panel
        </Heading>
        <Text className="mt-4 max-w-2xl text-base leading-7 text-foreground/70">
          As soon as the first Season One image matches publish to the public
          journal, two unlabelled outputs will appear here side by side. Pick A,
          B, or Tie to reveal both models, compare your call against the 3-judge
          panel, and move the live Human Arena Elo.
        </Text>
      </div>
    );
  }

  const judgeWinnerSide: DisplaySide | null =
    activeMatch.verdict === 'void'
      ? 'tie'
      : activeMatch.verdict === null
        ? null
        : (activeMatch.verdict === 'a') !== swapped
          ? 'left'
          : 'right';

  const crowdLeftVotes = revealed?.crowdTally
    ? swapped
      ? revealed.crowdTally.b
      : revealed.crowdTally.a
    : 0;
  const crowdRightVotes = revealed?.crowdTally
    ? swapped
      ? revealed.crowdTally.a
      : revealed.crowdTally.b
    : 0;
  const crowdTotal = revealed?.crowdTally?.total ?? 0;

  return (
    <fieldset
      aria-label="Blind A/B Arena"
      className="rounded-xl border border-foreground/10 p-6 sm:p-8"
      data-testid="benchmark-blind-arena"
      onKeyDown={handleArenaKeyDown}
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-foreground/10 pb-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">Blind A/B Arena</Badge>
            <Text className="text-sm text-foreground/60 tabular-nums">
              Match {(matchIndex % matches.length) + 1} of {matches.length}
            </Text>
          </div>
          <Heading
            as="h3"
            className="mt-3 text-2xl font-semibold tracking-[-0.02em] text-foreground"
          >
            {activeTask?.title ?? activeMatch.taskId}
          </Heading>
        </div>
        {sessionStats.voted > 0 ? (
          <div className="rounded-full border border-foreground/10 px-4 py-1.5 text-sm text-foreground/70 tabular-nums">
            {sessionStats.voted} voted · {sessionStats.agreed}/
            {sessionStats.voted} matched judges
          </div>
        ) : null}
      </div>

      {activeTask ? (
        <div className="mt-6">
          <Text className="text-xs font-medium uppercase tracking-label text-foreground/50">
            Prompt
          </Text>
          <Text className="mt-2 border-l border-foreground/20 pl-4 font-mono text-sm leading-6 text-foreground/80">
            {activeTask.prompt}
          </Text>
        </div>
      ) : null}

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        {[
          {
            answer: leftAnswer,
            contestant: leftContestant,
            label: 'Output A',
            side: 'left' as const,
            shortcut: '1',
          },
          {
            answer: rightAnswer,
            contestant: rightContestant,
            label: 'Output B',
            side: 'right' as const,
            shortcut: '2',
          },
        ].map(({ answer, contestant, label, side, shortcut }) => {
          const isUserPick =
            isRevealedForCurrent && revealed?.displayChoice === side;
          const isJudgePick = isRevealedForCurrent && judgeWinnerSide === side;

          return (
            <div
              className={`flex flex-col overflow-hidden rounded-lg border transition-colors ${
                isUserPick
                  ? 'border-foreground/50 bg-foreground/5'
                  : 'border-foreground/10'
              }`}
              key={side}
            >
              <div className="flex items-center justify-between gap-2 border-b border-foreground/10 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {isRevealedForCurrent
                      ? (contestant?.label ?? answer.contestantId)
                      : label}
                  </span>
                  {isRevealedForCurrent && contestant?.isCompiled ? (
                    <Badge variant="secondary">Genfeed</Badge>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {isUserPick ? (
                    <Badge variant="outline">Your pick</Badge>
                  ) : null}
                  {isJudgePick ? (
                    <Badge variant="secondary">Judge winner</Badge>
                  ) : null}
                </div>
              </div>
              <div className="relative aspect-[4/5] w-full bg-foreground/5">
                {/* biome-ignore lint/performance/noImgElement: public benchmark artifacts come from external CDN URLs */}
                <img
                  alt={
                    isRevealedForCurrent
                      ? `${contestant?.label ?? answer.contestantId} output for ${activeTask?.title ?? activeMatch.taskId}`
                      : `${label} blind benchmark candidate`
                  }
                  className="h-full w-full object-contain"
                  src={answer.artifactUrl}
                />
              </div>
              {!isRevealedForCurrent ? (
                <div className="border-t border-foreground/10 p-3">
                  <Button
                    className="w-full"
                    disabled={isSubmitting}
                    onClick={() => void handleVote(side)}
                    type="button"
                    variant={ButtonVariant.SECONDARY}
                  >
                    Pick {label}
                    <span className="ml-2 text-xs opacity-60">
                      ({shortcut})
                    </span>
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {!isRevealedForCurrent ? (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <Button
            disabled={isSubmitting}
            onClick={() => void handleVote('tie')}
            type="button"
            variant={ButtonVariant.SECONDARY}
          >
            <Scale className="size-4" />
            Call it a tie (3)
          </Button>
          <Button
            disabled={isSubmitting}
            onClick={handleNext}
            type="button"
            variant={ButtonVariant.GHOST}
          >
            Skip pair
            <ArrowRight className="size-4" />
          </Button>
        </div>
      ) : (
        <div className="mt-8 space-y-6 border-t border-foreground/10 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <Text className="text-base font-medium text-foreground">
                {judgeWinnerSide === revealed?.displayChoice
                  ? 'You agreed with the 3-LLM judge panel.'
                  : 'You called this differently from the 3-LLM judge panel.'}
              </Text>
              <Text className="mt-1 text-sm text-foreground/60">
                {revealed?.offline
                  ? 'Reveal shown locally — live vote service was unreachable.'
                  : revealed?.duplicate
                    ? 'You already voted on this pair; your earlier vote stands.'
                    : 'Your vote has been recorded in the Human Arena Elo.'}
              </Text>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() => void handleCopyShare()}
                type="button"
                variant={ButtonVariant.SECONDARY}
              >
                {copied ? (
                  <>
                    <Check className="size-4" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="size-4" />
                    Copy result
                  </>
                )}
              </Button>
              <Button onClick={handleNext} type="button">
                Next match (N)
                <ArrowRight className="size-4" />
              </Button>
            </div>
          </div>

          {crowdTotal > 0 ? (
            <div className="rounded-lg border border-foreground/10 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium text-foreground">
                  Human crowd split
                </span>
                <span className="text-foreground/60 tabular-nums">
                  {crowdTotal} {crowdTotal === 1 ? 'vote' : 'votes'}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-3 text-sm tabular-nums">
                <div>
                  <Text className="text-xs text-foreground/60">
                    {leftContestant?.label ?? leftAnswer.contestantId}
                  </Text>
                  <Text className="mt-1 font-semibold text-foreground">
                    {formatPercent(crowdLeftVotes, crowdTotal)}
                  </Text>
                </div>
                <div>
                  <Text className="text-xs text-foreground/60">Tie</Text>
                  <Text className="mt-1 font-semibold text-foreground">
                    {formatPercent(revealed?.crowdTally?.tie ?? 0, crowdTotal)}
                  </Text>
                </div>
                <div>
                  <Text className="text-xs text-foreground/60">
                    {rightContestant?.label ?? rightAnswer.contestantId}
                  </Text>
                  <Text className="mt-1 font-semibold text-foreground">
                    {formatPercent(crowdRightVotes, crowdTotal)}
                  </Text>
                </div>
              </div>
            </div>
          ) : null}

          {activeMatch.votes.length > 0 ? (
            <div className="space-y-3">
              <Text className="text-xs font-medium uppercase tracking-label text-foreground/50">
                Automated judge rationales
              </Text>
              <div className="grid gap-3 md:grid-cols-3">
                {activeMatch.votes.map((vote) => (
                  <div
                    className="rounded-lg border border-foreground/10 p-4"
                    key={vote.judgeModelId}
                  >
                    <Text className="font-mono text-xs text-foreground/60">
                      {vote.judgeModelId}
                    </Text>
                    <Text className="mt-2 text-sm leading-6 text-foreground/80">
                      {vote.rationale}
                    </Text>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </fieldset>
  );
}

export default function BenchmarkStandingsAndArena({
  data,
  initialArena,
}: BenchmarkStandingsAndArenaProps) {
  const [standingsView, setStandingsView] =
    useState<StandingsView>('automated');
  const [arena, setArena] = useState<BenchmarkArenaData | null>(initialArena);

  const contestantById = useMemo(
    () => new Map(data.contestants.map((one) => [one.id, one])),
    [data.contestants],
  );
  const taskById = useMemo(
    () => new Map(data.tasks.map((one) => [one.id, one])),
    [data.tasks],
  );
  const playableMatches = useMemo(
    () =>
      (data.matches ?? []).filter(
        (match) =>
          match.state === 'recorded' &&
          match.a.artifactUrl.startsWith('https://') &&
          match.b.artifactUrl.startsWith('https://'),
      ),
    [data.matches],
  );

  return (
    <>
      <section className="mb-20">
        <div className="mb-10 flex flex-col justify-between gap-6 border-b border-foreground/10 pb-10 sm:flex-row sm:items-end">
          <div>
            <Text className={LABEL_CLASS}>{data.season.title}</Text>
            <Heading
              as="h2"
              className="mt-4 text-4xl font-semibold tracking-[-0.02em] text-foreground sm:text-5xl"
            >
              Standings
            </Heading>
          </div>
          <div className="flex flex-col items-start gap-4 sm:items-end">
            {/* ui-guard-allow:view-tabs -- public marketing benchmark page has no app subbar */}
            <SegmentedControl<StandingsView>
              ariaLabel="Leaderboard view"
              onValueChange={setStandingsView}
              options={[
                {
                  badge: (
                    <span className="ml-1.5 text-xs opacity-70 tabular-nums">
                      {data.season.matchCount}
                    </span>
                  ),
                  icon: <Sparkles className="size-3.5" />,
                  label: 'Automated Bench',
                  value: 'automated',
                },
                {
                  badge: (
                    <span className="ml-1.5 text-xs opacity-70 tabular-nums">
                      {arena?.totalVotes ?? 0}
                    </span>
                  ),
                  icon: <Users className="size-3.5" />,
                  label: 'Human Arena',
                  value: 'human',
                },
              ]}
              value={standingsView}
            />
            <Text className="max-w-md text-sm leading-6 text-foreground/60 sm:text-right">
              {standingsView === 'automated'
                ? 'Elo from recorded pairwise matches only. A voided match is counted and shown but never moves a rating.'
                : 'Community Elo from blind A/B votes cast on this page. One vote per visitor per match; ties never move ratings.'}
            </Text>
          </div>
        </div>

        {standingsView === 'automated' ? (
          <AutomatedLadder contestantById={contestantById} data={data} />
        ) : (
          <HumanArenaLadder
            arena={arena}
            contestantById={contestantById}
            hasPlayableMatches={playableMatches.length > 0}
          />
        )}
      </section>

      <section className="mb-20" id="arena">
        <div className="mb-10 flex flex-col justify-between gap-6 border-b border-foreground/10 pb-10 sm:flex-row sm:items-end">
          <div>
            <Text className={LABEL_CLASS}>Community Evaluation</Text>
            <Heading
              as="h2"
              className="mt-4 flex items-center gap-3 text-4xl font-semibold tracking-[-0.02em] text-foreground sm:text-5xl"
            >
              <Trophy className="size-8 text-foreground/70" />
              Blind Arena
            </Heading>
          </div>
          <Text className="max-w-md text-sm leading-6 text-foreground/60">
            Two unlabelled outputs from the public match journal. Vote before
            seeing which model made which — then compare your call with the
            automated judge panel.
          </Text>
        </div>

        <BlindArenaDeck
          arena={arena}
          contestantById={contestantById}
          matches={playableMatches}
          onArenaUpdate={setArena}
          seasonId={data.season.id}
          taskById={taskById}
        />
      </section>
    </>
  );
}
