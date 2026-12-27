"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  Gamepad2,
  Lock,
  RefreshCw,
  Send,
  Sparkles,
  Trophy,
  XCircle,
} from "lucide-react";

import {
  createDebouncedSingleflightSync,
  fetchSessionSnapshot,
  saveExamDraftApi,
  submitExamApi,
  submitLiveAnswerApi,
  type DebouncedSingleflightSync,
} from "@/lib/client/session-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { createClient } from "@/lib/supabase/client";
import {
  computeRemainingSeconds,
  createGameSessionChannel,
  REALTIME_EVENTS,
} from "@/lib/supabase/realtime";
import type {
  GameSessionStateBroadcast,
  StudentGameplaySnapshot,
} from "@/types";

interface StudentGameplayViewProps {
  readonly initialSnapshot: StudentGameplaySnapshot;
}

export function StudentGameplayView({
  initialSnapshot,
}: StudentGameplayViewProps) {
  const [snapshot, setSnapshot] =
    useState<StudentGameplaySnapshot>(initialSnapshot);
  const [localAnsweredByQuestionId, setLocalAnsweredByQuestionId] = useState<
    Record<
      string,
      {
        readonly selectedOptionId: string;
        readonly isCorrect: boolean | null;
        readonly pointsAwarded: number | null;
      }
    >
  >({});
  const [examQuestionIdx, setExamQuestionIdx] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingDraftQuestionId, setSavingDraftQuestionId] = useState<
    string | null
  >(null);
  const [isPending, startTransition] = useTransition();

  const questionRenderedAtRef = useRef<number>(0);
  const autoSubmittedExamRef = useRef<boolean>(false);
  const submittingQuestionIdRef = useRef<string | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const etagRef = useRef<string | null>(null);
  const clockOffsetMsRef = useRef<number>(0);
  const lastServerNowMsRef = useRef<number>(0);
  const realtimeConnectedRef = useRef<boolean>(false);
  const syncControllerRef = useRef<DebouncedSingleflightSync | null>(null);

  const { session, participant } = snapshot;

  // Initialize server clock offset & monotonic timestamp from initial SSR snapshot
  useEffect(() => {
    const parsedServerNow = Date.parse(initialSnapshot.serverNow);
    if (!Number.isNaN(parsedServerNow)) {
      clockOffsetMsRef.current = parsedServerNow - Date.now();
      lastServerNowMsRef.current = parsedServerNow;
    }
  }, [initialSnapshot.serverNow]);

  const performSnapshotFetch = useCallback(async () => {
    try {
      const response = await fetchSessionSnapshot(session.id, "student", {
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
          // Drop stale out-of-order response
          return;
        }
        if (!Number.isNaN(incomingMs)) {
          lastServerNowMsRef.current = incomingMs;
        }
        etagRef.current = response.etag;
        setSnapshot(response.result.data);
      }
    } catch {
      // Transient network errors are handled gracefully on the next poll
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

  // Reset response timer whenever the active live question changes
  const activeLiveQuestionId = snapshot.activeQuestion?.question_id ?? null;
  useEffect(() => {
    questionRenderedAtRef.current = Date.now();
  }, [activeLiveQuestionId, session.currentQuestionIndex]);

  // Subscribe to student-scoped Realtime channel (no O(N^2) participant update storms)
  useEffect(() => {
    const syncController = createDebouncedSingleflightSync(
      performSnapshotFetch,
      200
    );
    syncControllerRef.current = syncController;

    let channel: RealtimeChannel | null = null;
    try {
      const supabase = createClient();
      channel = createGameSessionChannel(
        supabase,
        session.id,
        {
          onSessionStateChange: (broadcast: GameSessionStateBroadcast) => {
            // Apply immediate optimistic phase transition before authoritative snapshot arrives
            setSnapshot((prev) => ({
              ...prev,
              session: {
                ...prev.session,
                status: broadcast.status ?? prev.session.status,
                questionPhase:
                  broadcast.questionPhase ?? prev.session.questionPhase,
                currentQuestionIndex:
                  typeof broadcast.currentQuestionIndex === "number"
                    ? broadcast.currentQuestionIndex
                    : prev.session.currentQuestionIndex,
                questionDeadlineAt:
                  broadcast.questionDeadlineAt !== undefined
                    ? broadcast.questionDeadlineAt
                    : prev.session.questionDeadlineAt,
                examDeadlineAt:
                  broadcast.examDeadlineAt !== undefined
                    ? broadcast.examDeadlineAt
                    : prev.session.examDeadlineAt,
              },
            }));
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
        participant.id,
        { role: "student" }
      );

      channel.subscribe(async (status) => {
        if (status === "SUBSCRIBED" && channel) {
          realtimeConnectedRef.current = true;
          await channel.track({
            participantId: participant.id,
            nickname: participant.nickname,
            joinedAt: participant.joinedAt,
            isConnected: true,
          });
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          realtimeConnectedRef.current = false;
        }
      });

      channelRef.current = channel;
    } catch {
      realtimeConnectedRef.current = false;
    }

    // Adaptive jittered polling: slow heartbeat when Realtime is healthy, faster fallback when disconnected
    let disposed = false;
    let pollTimeout: ReturnType<typeof setTimeout> | null = null;
    const scheduleNextPoll = () => {
      if (disposed) return;
      const baseMs = realtimeConnectedRef.current ? 14_000 : 4_000;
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
      channelRef.current = null;
    };
  }, [
    session.id,
    participant.id,
    participant.nickname,
    participant.joinedAt,
    performSnapshotFetch,
  ]);

  // Synchronized countdown timer + Exam auto-submit on expiration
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
      const secs = computeRemainingSeconds(
        activeDeadline,
        clockOffsetMsRef.current
      );
      setRemainingSeconds(secs);

      // Auto-submit exam if timer expires and student hasn't submitted yet
      if (
        secs <= 0 &&
        session.sessionType === "exam" &&
        !participant.hasSubmittedExam &&
        !autoSubmittedExamRef.current
      ) {
        autoSubmittedExamRef.current = true;
        const answers = snapshot.examQuestions
          .filter((q) => q.savedSelectedOptionId !== null)
          .map((q) => ({
            questionId: q.question_id,
            selectedOptionId: q.savedSelectedOptionId!,
          }));
        void submitExamApi({
          sessionId: session.id,
          answers,
        }).then(() => {
          etagRef.current = null;
          return performSnapshotFetch();
        });
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 500);
    return () => clearInterval(interval);
  }, [
    activeDeadline,
    session.status,
    session.sessionType,
    session.id,
    participant.hasSubmittedExam,
    snapshot.examQuestions,
    performSnapshotFetch,
  ]);

  const activeQ = snapshot.activeQuestion;
  const submittedForActiveQ =
    snapshot.submittedAnswerForCurrentQuestion ??
    (activeQ ? localAnsweredByQuestionId[activeQ.question_id] ?? null : null);

  function handleSelectLiveOption(optionId: string) {
    if (
      !activeQ ||
      submittedForActiveQ !== null ||
      submittingQuestionIdRef.current === activeQ.question_id ||
      session.questionPhase !== "question_open" ||
      remainingSeconds <= 0
    ) {
      return;
    }

    submittingQuestionIdRef.current = activeQ.question_id;
    setErrorMessage(null);

    startTransition(async () => {
      try {
        const startedMs = questionRenderedAtRef.current;
        const elapsedMs =
          startedMs > 0 ? Math.max(0, Date.now() - startedMs) : 1000;
        const res = await submitLiveAnswerApi({
          sessionId: session.id,
          questionId: activeQ.question_id,
          selectedOptionId: optionId,
          responseTimeMs: elapsedMs,
        });

        if (!res.success) {
          setErrorMessage(res.error.message);
          submittingQuestionIdRef.current = null;
          etagRef.current = null;
          await performSnapshotFetch();
          return;
        }

        setLocalAnsweredByQuestionId((prev) => ({
          ...prev,
          [activeQ.question_id]: {
            selectedOptionId: res.data.selectedOptionId,
            isCorrect: null,
            pointsAwarded: null,
          },
        }));

        if (channelRef.current) {
          void channelRef.current.send({
            type: "broadcast",
            event: REALTIME_EVENTS.PARTICIPANT_ANSWERED,
            payload: {
              sessionId: session.id,
              participantId: participant.id,
            },
          });
        }

        etagRef.current = null;
        await performSnapshotFetch();
      } finally {
        submittingQuestionIdRef.current = null;
      }
    });
  }

  function handleSelectExamDraftOption(questionId: string, optionId: string) {
    if (participant.hasSubmittedExam || session.status !== "active") return;
    setErrorMessage(null);
    setSavingDraftQuestionId(questionId);

    // Optimistically update local draft state for snappy mobile UX
    setSnapshot((prev) => ({
      ...prev,
      examQuestions: prev.examQuestions.map((item) =>
        item.question_id === questionId
          ? { ...item, savedSelectedOptionId: optionId }
          : item
      ),
    }));

    startTransition(async () => {
      const res = await saveExamDraftApi({
        sessionId: session.id,
        questionId,
        selectedOptionId: optionId,
      });
      setSavingDraftQuestionId(null);

      if (!res.success) {
        setErrorMessage(res.error.message);
        etagRef.current = null;
        await performSnapshotFetch();
      }
    });
  }

  function handleSubmitFinalExam() {
    if (participant.hasSubmittedExam || autoSubmittedExamRef.current) return;
    autoSubmittedExamRef.current = true;
    setErrorMessage(null);

    const answers = snapshot.examQuestions
      .filter((q) => q.savedSelectedOptionId !== null)
      .map((q) => ({
        questionId: q.question_id,
        selectedOptionId: q.savedSelectedOptionId!,
      }));

    startTransition(async () => {
      const res = await submitExamApi({
        sessionId: session.id,
        answers,
      });

      if (!res.success) {
        autoSubmittedExamRef.current = false;
        setErrorMessage(res.error.message);
        return;
      }

      if (channelRef.current) {
        void channelRef.current.send({
          type: "broadcast",
          event: REALTIME_EVENTS.PARTICIPANT_ANSWERED,
          payload: {
            sessionId: session.id,
            participantId: participant.id,
          },
        });
      }

      etagRef.current = null;
      await performSnapshotFetch();
    });
  }

  const myLeaderboardEntry = snapshot.leaderboard.find(
    (entry) => entry.participantId === participant.id
  );

  const currentExamItem = snapshot.examQuestions[examQuestionIdx] ?? null;
  const answeredExamCount = snapshot.examQuestions.filter(
    (q) => q.savedSelectedOptionId !== null
  ).length;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 py-2 sm:py-4">
      {/* Top Participant Status Pill */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200/90 bg-indigo-950 px-4 py-3 text-white shadow-xs">
        <div className="flex items-center gap-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
          <div>
            <p className="text-sm font-bold leading-tight">
              {participant.nickname}
            </p>
            <p className="text-[11px] text-indigo-200">
              PIN <span className="font-mono font-bold">{session.gamePin}</span>{" "}
              •{" "}
              {session.sessionType === "live_competition"
                ? "Live Competition"
                : "Exam Mode"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-white/10 px-3 py-1 text-right">
            <span className="block text-[10px] uppercase tracking-wider text-indigo-200">
              Score
            </span>
            <span className="font-mono text-sm font-extrabold text-amber-300">
              {session.sessionType === "live_competition" &&
              session.questionPhase === "question_open" &&
              submittedForActiveQ !== null
                ? "Locked In"
                : `${participant.score} pts${myLeaderboardEntry ? ` (#${myLeaderboardEntry.rank})` : ""}`}
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void refreshSnapshot()}
            className="h-8 px-2.5"
            title="Refresh session state"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
        >
          {errorMessage}
        </div>
      ) : null}

      {/* 1. Lobby Waiting State */}
      {session.status === "lobby" ? (
        <Card className="border-indigo-200/80 text-center">
          <CardHeader className="space-y-2 pb-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-950 text-amber-400">
              {session.sessionType === "live_competition" ? (
                <Gamepad2 className="h-7 w-7" />
              ) : (
                <FileCheck2 className="h-7 w-7" />
              )}
            </div>
            <CardTitle className="text-xl font-extrabold text-slate-900">
              You&apos;re in the Lobby, {participant.nickname}!
            </CardTitle>
            <CardDescription className="text-xs text-slate-600">
              Quiz: <span className="font-semibold">{session.quizTitle}</span> (
              {session.totalQuestions} questions)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pb-8">
            <div className="mx-auto max-w-sm rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-xs text-indigo-950">
              <p className="font-semibold">
                Waiting for your teacher to start the session...
              </p>
              <p className="mt-1 text-indigo-800">
                Keep this screen open. Questions will appear automatically the
                moment the game begins.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* 2. Paused State */}
      {session.status === "paused" ? (
        <Card className="border-amber-300 bg-amber-50/50 text-center">
          <CardContent className="py-10">
            <Clock className="mx-auto h-8 w-8 text-amber-600" />
            <h2 className="mt-3 text-lg font-bold text-slate-900">
              Session Paused by Teacher
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Hold tight — your progress and score ({participant.score} pts) are
              safely saved.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* 3. Mode A: Live Competition Gameplay */}
      {session.status === "active" &&
      session.sessionType === "live_competition" ? (
        <div className="space-y-4">
          {/* Phase 3a: Question Open */}
          {session.questionPhase === "question_open" && activeQ ? (
            <Card className="border-indigo-200/90 shadow-xs">
              <CardHeader className="border-b border-slate-100 pb-4">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="default">
                    Question {session.currentQuestionIndex + 1} of{" "}
                    {session.totalQuestions}
                  </Badge>
                  <div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 font-mono text-sm font-extrabold text-amber-950">
                    <Clock className="h-4 w-4 text-amber-600" />
                    {remainingSeconds}s
                  </div>
                </div>
                <CardTitle className="pt-3 text-lg leading-snug text-slate-900">
                  {activeQ.question_text}
                </CardTitle>
                <CardDescription className="text-xs">
                  {activeQ.points} base points
                  {session.speedBonusEnabled ? " + speed bonus" : ""}
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-3 pt-5">
                {submittedForActiveQ !== null ? (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-6 text-center">
                    <Lock className="mx-auto h-7 w-7 text-indigo-900" />
                    <h3 className="mt-2 text-base font-bold text-slate-900">
                      Answer Locked In!
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      Waiting for the timer or teacher to reveal the results...
                    </p>
                  </div>
                ) : remainingSeconds <= 0 ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-6 text-center">
                    <Clock className="mx-auto h-7 w-7 text-amber-600" />
                    <h3 className="mt-2 text-base font-bold text-slate-900">
                      Time&apos;s Up!
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      Waiting for the teacher to reveal the answer...
                    </p>
                  </div>
                ) : (
                  <div className="grid gap-3">
                    {activeQ.options.map((option, idx) => {
                      const label = String.fromCharCode(65 + idx);
                      return (
                        <button
                          key={option.id}
                          type="button"
                          disabled={isPending}
                          onClick={() => handleSelectLiveOption(option.id)}
                          className="flex w-full items-center gap-3.5 rounded-xl border-2 border-slate-200 bg-white p-4 text-left transition-all hover:border-indigo-900 hover:bg-indigo-50/40 active:scale-[0.99] disabled:opacity-60"
                        >
                          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-950 text-sm font-extrabold text-white">
                            {label}
                          </span>
                          <span className="text-sm font-semibold text-slate-900">
                            {option.text}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          ) : null}

          {/* Phase 3b: Question Closed — Answer Reveal & Points Earned */}
          {session.questionPhase === "question_closed" && activeQ ? (
            <Card className="border-slate-200/90">
              <CardHeader className="border-b border-slate-100 pb-4">
                <Badge variant="secondary" className="w-fit">
                  Question {session.currentQuestionIndex + 1} Results
                </Badge>
                <CardTitle className="pt-2 text-base text-slate-900">
                  {activeQ.question_text}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                {submittedForActiveQ ? (
                  submittedForActiveQ.isCorrect === true ? (
                    <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                      <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600" />
                      <div>
                        <p className="text-sm font-extrabold">
                          Correct Answer! +
                          {submittedForActiveQ.pointsAwarded ?? 0} pts
                        </p>
                        <p className="text-xs text-emerald-800">
                          Total Score: {participant.score} pts
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-950">
                      <XCircle className="h-6 w-6 shrink-0 text-red-600" />
                      <div>
                        <p className="text-sm font-extrabold">
                          Incorrect Answer (0 pts)
                        </p>
                        <p className="text-xs text-red-800">
                          Total Score: {participant.score} pts
                        </p>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-900">
                    Question closed. Total Score: {participant.score} pts.
                  </div>
                )}

                {/* Highlight correct option */}
                <div className="space-y-2">
                  {activeQ.options.map((opt, idx) => {
                    const isCorrectOpt =
                      snapshot.closedReveal?.correctOptionId === opt.id;
                    const isSelectedOpt =
                      submittedForActiveQ?.selectedOptionId === opt.id;
                    const label = String.fromCharCode(65 + idx);
                    return (
                      <div
                        key={opt.id}
                        className={`flex items-center justify-between rounded-xl border p-3 text-xs ${
                          isCorrectOpt
                            ? "border-emerald-400 bg-emerald-50 font-bold text-emerald-950"
                            : isSelectedOpt
                              ? "border-red-300 bg-red-50 text-red-900"
                              : "border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        <span>
                          <strong className="mr-2">{label}.</strong>
                          {opt.text}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {isSelectedOpt ? (
                            <Badge variant="outline">Your Choice</Badge>
                          ) : null}
                          {isCorrectOpt ? (
                            <Badge variant="success">Correct Answer</Badge>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {snapshot.closedReveal?.explanation ? (
                  <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 p-3.5 text-xs text-indigo-950">
                    <span className="font-bold">Explanation: </span>
                    {snapshot.closedReveal.explanation}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {/* Phase 3c: Live Leaderboard Between Questions */}
          {session.questionPhase === "leaderboard" ? (
            <Card className="border-indigo-200/90">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base text-slate-900">
                  <Trophy className="h-4 w-4 text-amber-500" />
                  Live Standings After Question{" "}
                  {session.currentQuestionIndex + 1}
                </CardTitle>
                <CardDescription>
                  {myLeaderboardEntry
                    ? `You are currently ranked #${myLeaderboardEntry.rank} with ${participant.score} points!`
                    : "Waiting for next question..."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {snapshot.leaderboard.slice(0, 8).map((entry) => (
                  <div
                    key={entry.participantId}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs ${
                      entry.participantId === participant.id
                        ? "border-indigo-900 bg-indigo-50/80 font-bold"
                        : "border-slate-100 bg-white"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white">
                        {entry.rank}
                      </span>
                      <span className="text-slate-900">
                        {entry.nickname}
                        {entry.participantId === participant.id ? " (You)" : ""}
                      </span>
                    </div>
                    <span className="font-mono font-extrabold text-indigo-950">
                      {entry.score} pts
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* 4. Mode B: Exam Mode Gameplay */}
      {session.status === "active" && session.sessionType === "exam" ? (
        participant.hasSubmittedExam ? (
          <Card className="border-emerald-300 bg-white shadow-xs">
            <CardHeader className="border-b border-slate-100 bg-emerald-50/60 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
              <CardTitle className="mt-2 text-xl font-extrabold text-slate-900">
                Exam Submitted Successfully!
              </CardTitle>
              <CardDescription className="text-xs text-slate-600">
                Your answers have been automatically graded by the server.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 pt-6">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <span className="text-[11px] text-slate-500">Final Score</span>
                  <p className="mt-1 font-mono text-xl font-black text-indigo-950">
                    {participant.score} pts
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                  <span className="text-[11px] text-emerald-800">
                    Correct Answers
                  </span>
                  <p className="mt-1 font-mono text-xl font-black text-emerald-950">
                    {participant.correctCount} / {session.totalQuestions}
                  </p>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                  <span className="text-[11px] text-amber-800">
                    Current Rank
                  </span>
                  <p className="mt-1 font-mono text-xl font-black text-amber-950">
                    #{myLeaderboardEntry?.rank ?? "-"}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {/* Exam Countdown & Question Navigator Header */}
            <Card className="border-slate-200/90">
              <CardContent className="space-y-4 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Answered:{" "}
                    <span className="font-bold text-indigo-950">
                      {answeredExamCount} / {snapshot.examQuestions.length}
                    </span>{" "}
                    questions
                  </div>

                  <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 font-mono text-sm font-extrabold text-amber-950">
                    <Clock className="h-4 w-4 text-amber-600" />
                    {Math.floor(remainingSeconds / 60)}m {remainingSeconds % 60}s
                  </div>
                </div>

                {/* Question Number Pills */}
                <div className="flex flex-wrap gap-1.5">
                  {snapshot.examQuestions.map((item, idx) => {
                    const isCurrent = idx === examQuestionIdx;
                    const isAnswered = item.savedSelectedOptionId !== null;
                    return (
                      <button
                        key={item.question_id}
                        type="button"
                        onClick={() => setExamQuestionIdx(idx)}
                        className={`h-8 min-w-8 rounded-lg px-2 text-xs font-bold transition-all ${
                          isCurrent
                            ? "bg-indigo-950 text-white ring-2 ring-indigo-900/30"
                            : isAnswered
                              ? "border border-emerald-300 bg-emerald-50 text-emerald-900"
                              : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            {/* Current Selected Exam Question */}
            {currentExamItem ? (
              <Card className="border-indigo-200/90">
                <CardHeader className="border-b border-slate-100 pb-4">
                  <div className="flex items-center justify-between">
                    <Badge variant="default">
                      Question {examQuestionIdx + 1} of{" "}
                      {snapshot.examQuestions.length}
                    </Badge>
                    <span className="text-xs font-semibold text-slate-500">
                      {currentExamItem.points} points
                    </span>
                  </div>
                  <CardTitle className="pt-2 text-base leading-snug text-slate-900">
                    {currentExamItem.question_text}
                  </CardTitle>
                </CardHeader>

                <CardContent className="space-y-3 pt-5">
                  {currentExamItem.options.map((opt, idx) => {
                    const isSelected =
                      currentExamItem.savedSelectedOptionId === opt.id;
                    const label = String.fromCharCode(65 + idx);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          handleSelectExamDraftOption(
                            currentExamItem.question_id,
                            opt.id
                          )
                        }
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border-2 p-3.5 text-left transition-all ${
                          isSelected
                            ? "border-indigo-900 bg-indigo-50/70"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold ${
                              isSelected
                                ? "bg-indigo-950 text-white"
                                : "bg-slate-100 text-slate-800"
                            }`}
                          >
                            {label}
                          </span>
                          <span className="text-sm font-semibold text-slate-900">
                            {opt.text}
                          </span>
                        </div>
                        {isSelected ? (
                          <Badge variant="default">Selected</Badge>
                        ) : null}
                      </button>
                    );
                  })}

                  {savingDraftQuestionId === currentExamItem.question_id ? (
                    <p className="text-right text-[11px] text-slate-500">
                      Saving draft answer...
                    </p>
                  ) : null}

                  {/* Navigation & Final Submit */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={examQuestionIdx === 0}
                      onClick={() =>
                        setExamQuestionIdx((i) => Math.max(0, i - 1))
                      }
                      className="gap-1.5"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Previous
                    </Button>

                    <div className="flex items-center gap-2">
                      {examQuestionIdx + 1 < snapshot.examQuestions.length ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setExamQuestionIdx((i) =>
                              Math.min(snapshot.examQuestions.length - 1, i + 1)
                            )
                          }
                          className="gap-1.5"
                        >
                          Next
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      ) : null}

                      <Button
                        type="button"
                        onClick={handleSubmitFinalExam}
                        disabled={isPending}
                        className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {isPending ? "Submitting Exam..." : "Submit Final Exam"}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : null}
          </div>
        )
      ) : null}

      {/* 5. Completed Session Final Summary */}
      {session.status === "completed" ? (
        <Card className="border-indigo-200/90 bg-white shadow-xs">
          <CardHeader className="border-b border-slate-100 bg-gradient-to-br from-indigo-950 via-indigo-900 to-slate-900 text-center text-white rounded-t-xl">
            <Trophy className="mx-auto h-10 w-10 text-amber-400" />
            <CardTitle className="mt-2 text-2xl font-black text-white">
              Session Complete!
            </CardTitle>
            <CardDescription className="text-xs text-indigo-200">
              {session.quizTitle} • Final Standings
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5 pt-6">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <span className="text-[11px] text-slate-500">Your Score</span>
                <p className="mt-1 font-mono text-xl font-black text-indigo-950">
                  {participant.score} pts
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                <span className="text-[11px] text-emerald-800">Correct</span>
                <p className="mt-1 font-mono text-xl font-black text-emerald-950">
                  {participant.correctCount} / {session.totalQuestions}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                <span className="text-[11px] text-amber-800">Final Rank</span>
                <p className="mt-1 font-mono text-xl font-black text-amber-950">
                  #{myLeaderboardEntry?.rank ?? "-"}
                </p>
              </div>
            </div>

            {snapshot.leaderboard.length > 0 ? (
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Final Leaderboard
                </h4>
                {snapshot.leaderboard.slice(0, 10).map((entry) => (
                  <div
                    key={entry.participantId}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs ${
                      entry.participantId === participant.id
                        ? "border-indigo-900 bg-indigo-50 font-bold"
                        : "border-slate-100 bg-white"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white">
                        {entry.rank}
                      </span>
                      <span>
                        {entry.nickname}
                        {entry.participantId === participant.id ? " (You)" : ""}
                      </span>
                    </div>
                    <span className="font-mono font-extrabold text-indigo-950">
                      {entry.score} pts
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex justify-center pt-2">
              <Link href="/join">
                <Button variant="outline" size="sm" className="gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                  Join Another Game Session
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
