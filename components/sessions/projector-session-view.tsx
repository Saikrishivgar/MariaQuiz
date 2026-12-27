"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  Award,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Gamepad2,
  RefreshCw,
  Sparkles,
  Trophy,
  Users,
} from "lucide-react";

import {
  createDebouncedSingleflightSync,
  fetchSessionSnapshot,
  type DebouncedSingleflightSync,
} from "@/lib/client/session-api";
import { QrCodeSvg } from "@/components/shared/qr-code-svg";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buildStudentJoinUrl } from "@/lib/qr/join-url";
import { createClient } from "@/lib/supabase/client";
import {
  computeRemainingSeconds,
  createGameSessionChannel,
} from "@/lib/supabase/realtime";
import type { ProjectorSessionSnapshot } from "@/types";

interface ProjectorSessionViewProps {
  readonly initialSnapshot: ProjectorSessionSnapshot;
  readonly appBaseUrl: string;
}

export function ProjectorSessionView({
  initialSnapshot,
  appBaseUrl,
}: ProjectorSessionViewProps) {
  const [snapshot, setSnapshot] =
    useState<ProjectorSessionSnapshot>(initialSnapshot);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [copiedPin, setCopiedPin] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const { session } = snapshot;
  const etagRef = useRef<string | null>(null);
  const clockOffsetMsRef = useRef<number>(0);
  const lastServerNowMsRef = useRef<number>(0);
  const realtimeConnectedRef = useRef<boolean>(false);
  const syncControllerRef = useRef<DebouncedSingleflightSync | null>(null);

  useEffect(() => {
    const parsedServerNow = Date.parse(initialSnapshot.serverNow);
    if (!Number.isNaN(parsedServerNow)) {
      clockOffsetMsRef.current = parsedServerNow - Date.now();
      lastServerNowMsRef.current = parsedServerNow;
    }
  }, [initialSnapshot.serverNow]);

  const joinUrl = useMemo(() => {
    const browserOrigin =
      typeof window !== "undefined" ? window.location.origin : null;
    try {
      return buildStudentJoinUrl({
        gamePin: session.gamePin,
        baseUrl: appBaseUrl,
        fallbackOrigin: browserOrigin,
      });
    } catch {
      const cleanBase = (browserOrigin ?? appBaseUrl).replace(/\/+$/, "");
      return `${cleanBase}/join?pin=${session.gamePin}`;
    }
  }, [appBaseUrl, session.gamePin]);

  function handleCopyPin() {
    void navigator.clipboard.writeText(session.gamePin);
    setCopiedPin(true);
    setTimeout(() => setCopiedPin(false), 2000);
  }

  function handleCopyUrl() {
    void navigator.clipboard.writeText(joinUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  }

  const performSnapshotFetch = useCallback(async () => {
    try {
      const response = await fetchSessionSnapshot(session.id, "projector", {
        etag: etagRef.current,
      });

      if (response.serverNow) {
        const serverMs = Date.parse(response.serverNow);
        if (!Number.isNaN(serverMs)) {
          clockOffsetMsRef.current = serverMs - Date.now();
        }
      }

      if (response.notModified) {
        etagRef.current = response.etag;
        return;
      }

      if (response.result.success) {
        const incomingMs = Date.parse(response.result.data.serverNow);
        if (
          !Number.isNaN(incomingMs) &&
          incomingMs < lastServerNowMsRef.current
        ) {
          return;
        }
        if (!Number.isNaN(incomingMs)) {
          lastServerNowMsRef.current = incomingMs;
        }
        etagRef.current = response.etag;
        setSnapshot(response.result.data);
      }
    } catch {
      // Transient network errors are handled on the next scheduled poll
    }
  }, [session.id]);

  const refreshSnapshot = useCallback(
    async (immediate = true) => {
      if (syncControllerRef.current) {
        syncControllerRef.current.trigger(immediate);
        return;
      }
      await performSnapshotFetch();
    },
    [performSnapshotFetch]
  );

  // Subscribe to projector-scoped Realtime channel with debounced singleflight sync
  useEffect(() => {
    const syncController = createDebouncedSingleflightSync(
      performSnapshotFetch,
      250
    );
    syncControllerRef.current = syncController;

    let channel: RealtimeChannel | null = null;
    try {
      const supabase = createClient();
      channel = createGameSessionChannel(
        supabase,
        session.id,
        {
          onSessionStateChange: () => {
            etagRef.current = null;
            syncController.trigger(false);
          },
          onLeaderboardUpdated: () => {
            etagRef.current = null;
            syncController.trigger(false);
          },
          onDatabaseSyncRequested: () => {
            syncController.trigger(false);
          },
        },
        `projector:${session.id}`,
        { role: "projector" }
      );
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          realtimeConnectedRef.current = true;
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          realtimeConnectedRef.current = false;
        }
      });
    } catch {
      realtimeConnectedRef.current = false;
    }

    let disposed = false;
    let pollTimeout: ReturnType<typeof setTimeout> | null = null;
    const scheduleNextPoll = () => {
      if (disposed) return;
      const baseMs = realtimeConnectedRef.current ? 12_000 : 3_500;
      const jitterMs = realtimeConnectedRef.current
        ? Math.floor(Math.random() * 4_000) - 2_000
        : Math.floor(Math.random() * 1_000) - 500;
      pollTimeout = setTimeout(() => {
        syncController.trigger(true);
        scheduleNextPoll();
      }, baseMs + jitterMs);
    };
    scheduleNextPoll();

    return () => {
      disposed = true;
      if (pollTimeout) clearTimeout(pollTimeout);
      syncController.cancel();
      syncControllerRef.current = null;
      if (channel) {
        void channel.unsubscribe();
      }
    };
  }, [session.id, performSnapshotFetch]);

  // Synchronized countdown timer
  const activeDeadline =
    session.sessionType === "exam"
      ? session.examDeadlineAt
      : session.questionPhase === "question_open"
        ? session.questionDeadlineAt
        : null;

  useEffect(() => {
    if (!activeDeadline || session.status !== "active") {
      return;
    }

    const updateTimer = () => {
      setRemainingSeconds(
        computeRemainingSeconds(activeDeadline, clockOffsetMsRef.current)
      );
    };

    updateTimer();
    const interval = setInterval(updateTimer, 500);
    return () => clearInterval(interval);
  }, [activeDeadline, session.status]);

  const totalOptionVotes = snapshot.closedReveal
    ? Object.values(snapshot.closedReveal.optionCounts).reduce(
        (acc, val) => acc + val,
        0
      )
    : 0;

  const winner = snapshot.leaderboard[0] ?? null;

  return (
    <div className="min-h-[82vh] rounded-3xl border border-indigo-900/40 bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 p-6 text-white shadow-xl sm:p-10">
      {/* Projector Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 shadow-sm">
            <Gamepad2 className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold uppercase tracking-widest text-amber-400">
                MariaQuiz Projector Display
              </span>
              <Badge variant="secondary" className="text-[11px]">
                {session.sessionType === "live_competition"
                  ? "Live Competition"
                  : "Exam Mode"}
              </Badge>
            </div>
            <h1 className="text-xl font-black tracking-tight text-white sm:text-2xl">
              {session.quizTitle}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="rounded-2xl border border-white/15 bg-white/10 px-4 py-2 text-right backdrop-blur-xs">
            <span className="block text-[10px] font-bold uppercase tracking-widest text-indigo-200">
              Join at /join • Game PIN
            </span>
            <span className="font-mono text-2xl font-black tracking-widest text-amber-400">
              {session.gamePin}
            </span>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void refreshSnapshot()}
            className="gap-1.5"
          >
            <RefreshCw className="h-4 w-4" />
            Sync
          </Button>
        </div>
      </div>

      {/* 1. LOBBY PRESENTATION SCREEN */}
      {session.status === "lobby" ? (
        <div className="mt-8 grid gap-8 lg:grid-cols-5">
          {/* Giant PIN + QR Card */}
          <div className="flex flex-col items-center justify-center rounded-3xl border border-white/15 bg-white/5 p-8 text-center backdrop-blur-xs lg:col-span-2">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-200">
              Step 1: Scan QR Code with Phone Camera
            </span>
            <div className="my-5 rounded-2xl bg-white p-3 shadow-lg">
              <QrCodeSvg value={joinUrl} size={228} className="border-0 p-0 shadow-none" />
            </div>
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-200">
              Step 2: Or Visit /join &amp; Enter 6-Digit PIN
            </span>
            <div className="mt-2 rounded-2xl bg-amber-400 px-6 py-3 font-mono text-5xl font-black tracking-[0.2em] text-slate-950 shadow-md">
              {session.gamePin}
            </div>
            <p className="mt-3 max-w-xs text-xs text-indigo-200">
              Manual fallback: Open{" "}
              <span className="font-mono font-bold text-white">/join</span> on
              any phone or laptop browser and type PIN{" "}
              <span className="font-mono font-bold text-amber-300">
                {session.gamePin}
              </span>
              .
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCopyPin}
                className="gap-1.5 text-xs"
              >
                {copiedPin ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copied PIN
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy PIN
                  </>
                )}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCopyUrl}
                className="gap-1.5 text-xs"
              >
                {copiedUrl ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copied Join URL
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy Join URL
                  </>
                )}
              </Button>
            </div>
          </div>

          {/* Connected Student Nicknames Arena */}
          <div className="flex flex-col justify-between rounded-3xl border border-white/15 bg-white/5 p-8 backdrop-blur-xs lg:col-span-3">
            <div>
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-2.5">
                  <Users className="h-6 w-6 text-amber-400" />
                  <h2 className="text-2xl font-extrabold text-white">
                    Connected Students
                  </h2>
                </div>
                <span className="rounded-full bg-amber-400/20 px-4 py-1 font-mono text-lg font-black text-amber-300 ring-1 ring-amber-300/30">
                  {snapshot.participants.length} Joined
                </span>
              </div>

              {snapshot.participants.length === 0 ? (
                <div className="py-16 text-center">
                  <Sparkles className="mx-auto h-10 w-10 text-indigo-300" />
                  <p className="mt-3 text-lg font-bold text-indigo-100">
                    Waiting for students to join with PIN {session.gamePin}...
                  </p>
                </div>
              ) : (
                <div className="mt-6 flex flex-wrap gap-3">
                  {snapshot.participants.map((p) => (
                    <div
                      key={p.id}
                      className="inline-flex items-center gap-2 rounded-2xl border border-white/15 bg-white/10 px-4 py-2.5 text-base font-bold text-white shadow-2xs"
                    >
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                      {p.nickname}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-8 border-t border-white/10 pt-4 text-xs text-indigo-200">
              {session.totalQuestions} questions prepared • Synchronized via
              Supabase Realtime
            </div>
          </div>
        </div>
      ) : null}

      {/* 2. PAUSED SCREEN */}
      {session.status === "paused" ? (
        <div className="my-16 text-center">
          <Clock className="mx-auto h-14 w-14 text-amber-400" />
          <h2 className="mt-4 text-4xl font-black text-white">
            Session Paused
          </h2>
          <p className="mt-2 text-base text-indigo-200">
            Waiting for the teacher to resume the session...
          </p>
        </div>
      ) : null}

      {/* 3. ACTIVE LIVE COMPETITION: QUESTION OPEN OR CLOSED */}
      {session.status === "active" &&
      session.sessionType === "live_competition" &&
      (session.questionPhase === "question_open" ||
        session.questionPhase === "question_closed") &&
      snapshot.activeQuestion ? (
        <div className="mt-8 space-y-8">
          {/* Question Banner & Synchronized Countdown */}
          <div className="flex flex-col justify-between gap-4 rounded-3xl border border-white/15 bg-white/10 p-6 backdrop-blur-xs sm:flex-row sm:items-center sm:p-8">
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <span className="rounded-xl bg-amber-400 px-3.5 py-1 text-xs font-black uppercase tracking-wider text-slate-950">
                  Question {session.currentQuestionIndex + 1} of{" "}
                  {session.totalQuestions}
                </span>
                <span className="text-sm font-semibold text-indigo-200">
                  {snapshot.activeQuestion.points} Points
                </span>
              </div>
              <h2 className="text-2xl font-black leading-snug text-white sm:text-4xl">
                {snapshot.activeQuestion.question_text}
              </h2>
            </div>

            {session.questionPhase === "question_open" ? (
              <div className="flex shrink-0 flex-col items-center justify-center rounded-3xl border-2 border-amber-400 bg-slate-950/90 px-7 py-4 text-center">
                <span className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
                  Time Left
                </span>
                <span className="font-mono text-5xl font-black text-white">
                  {remainingSeconds}s
                </span>
              </div>
            ) : (
              <div className="flex shrink-0 items-center gap-2 rounded-2xl border border-emerald-400/40 bg-emerald-500/20 px-5 py-3 text-emerald-200">
                <BarChart3 className="h-5 w-5" />
                <span className="text-sm font-bold">
                  Answer Statistics Revealed ({totalOptionVotes} responses)
                </span>
              </div>
            )}
          </div>

          {/* Classroom Option Grid */}
          <div className="grid gap-4 sm:grid-cols-2">
            {snapshot.activeQuestion.options.map((opt, idx) => {
              const label = String.fromCharCode(65 + idx);
              const isRevealed = session.questionPhase === "question_closed";
              const isCorrect =
                isRevealed &&
                snapshot.closedReveal?.correctOptionId === opt.id;
              const voteCount = isRevealed
                ? (snapshot.closedReveal?.optionCounts[opt.id] ?? 0)
                : 0;
              const votePct =
                isRevealed && totalOptionVotes > 0
                  ? Math.round((voteCount / totalOptionVotes) * 100)
                  : 0;

              return (
                <div
                  key={opt.id}
                  className={`relative overflow-hidden rounded-3xl border-2 p-6 transition-all ${
                    isRevealed
                      ? isCorrect
                        ? "border-emerald-400 bg-emerald-500/25 shadow-lg"
                        : "border-white/10 bg-white/5 opacity-60"
                      : "border-white/20 bg-white/10"
                  }`}
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <span
                        className={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-xl font-black ${
                          isCorrect
                            ? "bg-emerald-400 text-slate-950"
                            : "bg-amber-400 text-slate-950"
                        }`}
                      >
                        {label}
                      </span>
                      <span className="text-xl font-extrabold text-white sm:text-2xl">
                        {opt.text}
                      </span>
                    </div>

                    {isRevealed ? (
                      <div className="text-right">
                        {isCorrect ? (
                          <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-emerald-400 px-3 py-0.5 text-xs font-black text-slate-950">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            CORRECT
                          </span>
                        ) : null}
                        <p className="font-mono text-lg font-black text-white">
                          {voteCount} ({votePct}%)
                        </p>
                      </div>
                    ) : null}
                  </div>

                  {isRevealed ? (
                    <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full transition-all duration-500 ${
                          isCorrect ? "bg-emerald-400" : "bg-amber-400"
                        }`}
                        style={{ width: `${votePct}%` }}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {session.questionPhase === "question_closed" &&
          snapshot.closedReveal?.explanation ? (
            <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-5 text-base text-amber-100">
              <strong className="font-black text-amber-300">
                Explanation:{" "}
              </strong>
              {snapshot.closedReveal.explanation}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 4. ACTIVE LIVE COMPETITION: LEADERBOARD SCREEN */}
      {session.status === "active" &&
      session.sessionType === "live_competition" &&
      session.questionPhase === "leaderboard" ? (
        <div className="mt-8 space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Trophy className="h-8 w-8 text-amber-400" />
              <h2 className="text-3xl font-black text-white">
                Leaderboard Standings (After Q{session.currentQuestionIndex + 1})
              </h2>
            </div>
          </div>

          <div className="grid gap-3">
            {snapshot.leaderboard.slice(0, 8).map((entry) => (
              <div
                key={entry.participantId}
                className={`flex items-center justify-between rounded-2xl border px-6 py-4 ${
                  entry.rank === 1
                    ? "border-amber-400 bg-amber-400/20"
                    : entry.rank === 2
                      ? "border-slate-300/50 bg-white/15"
                      : entry.rank === 3
                        ? "border-amber-600/50 bg-amber-700/20"
                        : "border-white/10 bg-white/5"
                }`}
              >
                <div className="flex items-center gap-4">
                  <span
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-xl font-mono text-lg font-black ${
                      entry.rank === 1
                        ? "bg-amber-400 text-slate-950"
                        : "bg-white/15 text-white"
                    }`}
                  >
                    #{entry.rank}
                  </span>
                  <span className="text-xl font-extrabold text-white">
                    {entry.nickname}
                  </span>
                </div>

                <div className="flex items-center gap-6">
                  <span className="text-sm font-semibold text-indigo-200">
                    {entry.correctCount ?? 0} correct
                  </span>
                  <span className="font-mono text-2xl font-black text-amber-400">
                    {entry.score} pts
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* 5. ACTIVE EXAM MODE PROJECTOR CLOCK & SUBMISSION STATUS */}
      {session.status === "active" && session.sessionType === "exam" ? (
        <div className="mt-10 grid gap-8 lg:grid-cols-2">
          <div className="flex flex-col items-center justify-center rounded-3xl border border-white/15 bg-white/5 p-10 text-center">
            <Clock className="h-12 w-12 text-amber-400" />
            <span className="mt-3 text-xs font-bold uppercase tracking-widest text-indigo-200">
              Remaining Exam Time
            </span>
            <p className="mt-2 font-mono text-6xl font-black text-white">
              {Math.floor(remainingSeconds / 60)}m {remainingSeconds % 60}s
            </p>
            <p className="mt-4 text-sm text-indigo-200">
              {session.totalQuestions} questions • Self-paced navigation enabled
            </p>
          </div>

          <div className="flex flex-col justify-center rounded-3xl border border-white/15 bg-white/5 p-10">
            <h3 className="text-2xl font-black text-white">
              Exam Submission Progress
            </h3>
            <p className="mt-2 text-sm text-indigo-200">
              Students are completing the examination on their devices.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-4">
              <div className="rounded-2xl border border-white/10 bg-white/10 p-5">
                <span className="text-xs text-indigo-200">Total Students</span>
                <p className="mt-1 font-mono text-4xl font-black text-white">
                  {snapshot.participants.length}
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/20 p-5">
                <span className="text-xs text-emerald-200">Submitted</span>
                <p className="mt-1 font-mono text-4xl font-black text-emerald-300">
                  {
                    snapshot.participants.filter((p) => p.hasSubmittedExam)
                      .length
                  }
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 6. COMPLETED SESSION: FINAL PODIUM & WINNER ANNOUNCEMENT */}
      {session.status === "completed" ? (
        <div className="mt-8 space-y-8">
          <div className="rounded-3xl border border-amber-400/40 bg-gradient-to-r from-amber-500/20 via-indigo-900/40 to-amber-500/20 p-8 text-center">
            <Crown className="mx-auto h-14 w-14 text-amber-400" />
            <span className="mt-2 block text-xs font-black uppercase tracking-widest text-amber-300">
              Final Champion
            </span>
            {winner ? (
              <>
                <h2 className="mt-1 text-4xl font-black text-white sm:text-5xl">
                  {winner.nickname}
                </h2>
                <p className="mt-2 font-mono text-2xl font-extrabold text-amber-400">
                  {winner.score} Points • {winner.correctCount ?? 0} Correct
                  Answers
                </p>
              </>
            ) : (
              <h2 className="mt-2 text-2xl font-bold text-white">
                Session Completed
              </h2>
            )}
          </div>

          {snapshot.leaderboard.length > 0 ? (
            <div className="grid gap-3">
              {snapshot.leaderboard.slice(0, 10).map((entry) => (
                <div
                  key={entry.participantId}
                  className="flex items-center justify-between rounded-2xl border border-white/15 bg-white/10 px-6 py-4"
                >
                  <div className="flex items-center gap-4">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400 font-mono text-base font-black text-slate-950">
                      #{entry.rank}
                    </span>
                    <span className="text-xl font-bold text-white">
                      {entry.nickname}
                    </span>
                  </div>
                  <div className="flex items-center gap-4">
                    <Award className="h-5 w-5 text-amber-400" />
                    <span className="font-mono text-2xl font-black text-amber-400">
                      {entry.score} pts
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
