"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Pause,
  Play,
  Presentation,
  RefreshCw,
  Square,
  Trash2,
  Trophy,
  Users,
} from "lucide-react";

import {
  advanceToNextQuestionAction,
  endGameSessionAction,
  getTeacherHostedSessionDetailAction,
  removeParticipantFromSessionAction,
  startGameSessionAction,
  togglePauseGameSessionAction,
  updateLiveQuestionPhaseAction,
} from "@/app/actions/game-session.actions";
import { QrCodeSvg } from "@/components/shared/qr-code-svg";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { buildStudentJoinUrl } from "@/lib/qr/join-url";
import { createClient } from "@/lib/supabase/client";
import {
  computeRemainingSeconds,
  createGameSessionChannel,
  REALTIME_EVENTS,
} from "@/lib/supabase/realtime";
import type {
  RealtimeParticipantPresence,
  TeacherHostedSessionDetail,
} from "@/types";

interface TeacherSessionHostConsoleProps {
  readonly initialDetail: TeacherHostedSessionDetail;
  readonly appBaseUrl: string;
}

export function TeacherSessionHostConsole({
  initialDetail,
  appBaseUrl,
}: TeacherSessionHostConsoleProps) {
  const [detail, setDetail] = useState<TeacherHostedSessionDetail>(initialDetail);
  const [onlineParticipantIds, setOnlineParticipantIds] = useState<Set<string>>(
    new Set()
  );
  const [copiedPin, setCopiedPin] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [isPending, startTransition] = useTransition();

  const channelRef = useRef<RealtimeChannel | null>(null);
  const autoClosedQuestionIndexRef = useRef<number | null>(null);
  const session = detail.session;
  const questions = detail.questions;
  const currentQuestion = questions[session.currentQuestionIndex] ?? null;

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

  const refreshDetail = useCallback(async () => {
    const res = await getTeacherHostedSessionDetailAction(session.id);
    if (res.success) {
      setDetail(res.data);
    }
  }, [session.id]);

  // Subscribe to Supabase Realtime channel (Presence + Broadcast + Postgres changes)
  useEffect(() => {
    let channel: RealtimeChannel | null = null;
    try {
      const supabase = createClient();
      channel = createGameSessionChannel(
        supabase,
        session.id,
        {
          onParticipantsSync: (
            presences: readonly RealtimeParticipantPresence[]
          ) => {
            setOnlineParticipantIds(
              new Set(presences.map((p) => p.participantId))
            );
          },
          onDatabaseSyncRequested: () => {
            void refreshDetail();
          },
        },
        `teacher:${session.hostTeacherId}`
      );
      channel.subscribe();
      channelRef.current = channel;
    } catch {
      // Fallback polling handles environments where browser WebSocket is blocked
    }

    const pollInterval = setInterval(() => {
      void refreshDetail();
    }, 4000);

    return () => {
      clearInterval(pollInterval);
      if (channel) {
        void channel.unsubscribe();
      }
      channelRef.current = null;
    };
  }, [session.id, session.hostTeacherId, refreshDetail]);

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

    const updateTick = () => {
      const secs = computeRemainingSeconds(activeDeadline);
      setRemainingSeconds(secs);

      // Automatically close an open Live Competition question when countdown hits 0
      if (
        secs <= 0 &&
        session.sessionType === "live_competition" &&
        session.questionPhase === "question_open" &&
        autoClosedQuestionIndexRef.current !== session.currentQuestionIndex
      ) {
        autoClosedQuestionIndexRef.current = session.currentQuestionIndex;
        void updateLiveQuestionPhaseAction(
          session.id,
          "question_closed"
        ).then((res) => {
          if (res.success && channelRef.current) {
            void channelRef.current.send({
              type: "broadcast",
              event: REALTIME_EVENTS.SESSION_STATE_CHANGE,
              payload: {
                sessionId: session.id,
                status: res.data.status,
                currentQuestionIndex: res.data.currentQuestionIndex,
                updatedAt: new Date().toISOString(),
              },
            });
          }
          void refreshDetail();
        });
      }
    };

    updateTick();
    const timer = setInterval(updateTick, 500);
    return () => clearInterval(timer);
  }, [
    activeDeadline,
    session.status,
    session.sessionType,
    session.questionPhase,
    session.currentQuestionIndex,
    session.id,
    refreshDetail,
  ]);

  function broadcastStateChange(
    nextStatus: TeacherHostedSessionDetail["session"]["status"],
    nextQuestionIndex: number
  ) {
    if (!channelRef.current) return;
    void channelRef.current.send({
      type: "broadcast",
      event: REALTIME_EVENTS.SESSION_STATE_CHANGE,
      payload: {
        sessionId: session.id,
        status: nextStatus,
        currentQuestionIndex: nextQuestionIndex,
        updatedAt: new Date().toISOString(),
      },
    });
  }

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

  function handleStartSession() {
    setErrorMessage(null);
    startTransition(async () => {
      const res = await startGameSessionAction(session.id);
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      broadcastStateChange(res.data.status, res.data.currentQuestionIndex);
      await refreshDetail();
    });
  }

  function handleChangeQuestionPhase(
    targetPhase: "question_closed" | "leaderboard"
  ) {
    setErrorMessage(null);
    startTransition(async () => {
      const res = await updateLiveQuestionPhaseAction(session.id, targetPhase);
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      broadcastStateChange(res.data.status, res.data.currentQuestionIndex);
      await refreshDetail();
    });
  }

  function handleAdvanceNextQuestion() {
    setErrorMessage(null);
    startTransition(async () => {
      const res = await advanceToNextQuestionAction(session.id);
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      broadcastStateChange(res.data.status, res.data.currentQuestionIndex);
      await refreshDetail();
    });
  }

  function handleTogglePause() {
    setErrorMessage(null);
    const shouldPause = session.status !== "paused";
    startTransition(async () => {
      const res = await togglePauseGameSessionAction(session.id, shouldPause);
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      broadcastStateChange(res.data.status, res.data.currentQuestionIndex);
      await refreshDetail();
    });
  }

  function handleEndSession() {
    setErrorMessage(null);
    startTransition(async () => {
      const res = await endGameSessionAction(session.id);
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      broadcastStateChange("completed", res.data.currentQuestionIndex);
      await refreshDetail();
    });
  }

  function handleRemoveParticipant(participantId: string) {
    setErrorMessage(null);
    startTransition(async () => {
      const res = await removeParticipantFromSessionAction(
        session.id,
        participantId
      );
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      await refreshDetail();
    });
  }

  const optionCounts = detail.currentQuestionReveal?.optionCounts ?? {};
  const totalAnswersForCurrentQuestion = detail.currentQuestionAnsweredCount;

  const submittedExamCount = detail.participants.filter(
    (p) => p.hasSubmittedExam
  ).length;

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/sessions">
            <Button variant="outline" size="sm" className="gap-1.5">
              <ArrowLeft className="h-3.5 w-3.5" />
              All Sessions
            </Button>
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">
                {session.quizTitle}
              </h1>
              <Badge
                variant={
                  session.sessionType === "live_competition"
                    ? "default"
                    : "indigo"
                }
              >
                {session.sessionType === "live_competition"
                  ? "Live Competition Mode"
                  : "Exam Mode"}
              </Badge>
              <Badge
                variant={session.status === "active" ? "success" : "secondary"}
              >
                {session.status.toUpperCase()}
              </Badge>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refreshDetail()}
            className="gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync
          </Button>
          <Link
            href={`/projector/${session.id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="secondary" size="sm" className="gap-1.5">
              <Presentation className="h-4 w-4 text-indigo-900" />
              Open Projector View
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>

      {errorMessage ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          {errorMessage}
        </div>
      ) : null}

      {/* PIN, QR Code & Session Controls Banner */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Game PIN & QR Join Card */}
        <Card className="border-indigo-200/90 bg-gradient-to-br from-indigo-950 via-indigo-900 to-slate-900 text-white lg:col-span-1">
          <CardHeader className="pb-3">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
              Student Join Credentials
            </CardDescription>
            <div className="mt-1 flex items-baseline justify-between">
              <div>
                <span className="block text-[11px] text-indigo-200">
                  6-Digit Game PIN
                </span>
                <span className="font-mono text-4xl font-black tracking-widest text-amber-400">
                  {session.gamePin}
                </span>
              </div>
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
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="flex flex-col items-center gap-3 rounded-xl bg-white/10 p-4 text-center backdrop-blur-xs">
              <QrCodeSvg value={joinUrl} size={156} className="shrink-0" />
              <div className="w-full space-y-2">
                <p className="text-xs font-medium text-indigo-100">
                  Scan QR code with your phone camera to open MariaQuiz and
                  auto-fill PIN{" "}
                  <span className="font-mono font-bold text-amber-300">
                    {session.gamePin}
                  </span>
                  .
                </p>
                <p className="text-[11px] text-indigo-200/90">
                  Fallback: Visit{" "}
                  <span className="font-mono font-semibold text-white">
                    /join
                  </span>{" "}
                  and enter PIN{" "}
                  <span className="font-mono font-semibold text-white">
                    {session.gamePin}
                  </span>{" "}
                  manually if scanning fails.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleCopyUrl}
                  className="w-full gap-1.5 text-xs"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Copied Join Link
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

            {/* Session Lifecycle Actions */}
            <div className="flex flex-wrap gap-2 pt-1">
              {session.status === "lobby" ? (
                <Button
                  type="button"
                  onClick={handleStartSession}
                  disabled={isPending}
                  className="w-full gap-2 bg-amber-500 font-bold text-slate-950 hover:bg-amber-400"
                >
                  <Play className="h-4 w-4" />
                  {session.sessionType === "live_competition"
                    ? "Start Live Game Now"
                    : "Start Timed Exam Now"}
                </Button>
              ) : null}

              {session.status === "active" || session.status === "paused" ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleTogglePause}
                    disabled={isPending}
                    className="flex-1 gap-1.5"
                  >
                    {session.status === "paused" ? (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        Resume
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleEndSession}
                    disabled={isPending}
                    className="flex-1 gap-1.5 border-red-300 bg-red-600 text-white hover:bg-red-700 hover:text-white"
                  >
                    <Square className="h-3.5 w-3.5" />
                    End Session
                  </Button>
                </>
              ) : null}
            </div>
          </CardContent>
        </Card>

        {/* Live Gameplay / Exam Stage Controller */}
        <Card className="border-slate-200/90 lg:col-span-2">
          <CardHeader className="border-b border-slate-100 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base text-slate-900">
                  {session.status === "lobby"
                    ? "Waiting in Lobby for Students"
                    : session.status === "completed"
                      ? "Session Completed — Final Results"
                      : session.sessionType === "live_competition"
                        ? `Question ${session.currentQuestionIndex + 1} of ${questions.length}`
                        : "Exam Mode in Progress"}
                </CardTitle>
                <CardDescription>
                  {session.status === "lobby"
                    ? "Share the 6-digit Game PIN or open the Projector View. Start when ready."
                    : session.status === "completed"
                      ? "All questions and scores have been finalized."
                      : session.sessionType === "live_competition"
                        ? `Current Phase: ${session.questionPhase.replace("_", " ").toUpperCase()}`
                        : `${submittedExamCount} of ${detail.participants.length} students have submitted their exam.`}
                </CardDescription>
              </div>

              {session.status === "active" && activeDeadline ? (
                <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-amber-950">
                  <Clock className="h-4 w-4 text-amber-600" />
                  <span className="font-mono text-lg font-extrabold">
                    {Math.floor(remainingSeconds / 60) > 0
                      ? `${Math.floor(remainingSeconds / 60)}m ${remainingSeconds % 60}s`
                      : `${remainingSeconds}s`}
                  </span>
                </div>
              ) : null}
            </div>
          </CardHeader>

          <CardContent className="pt-5">
            {session.status === "lobby" ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center">
                <Users className="mx-auto h-8 w-8 text-indigo-900" />
                <p className="mt-2 text-sm font-semibold text-slate-900">
                  {detail.participants.length}{" "}
                  {detail.participants.length === 1
                    ? "Student Connected"
                    : "Students Connected"}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {questions.length} questions ready •{" "}
                  {session.sessionType === "live_competition"
                    ? `Speed Bonus: ${session.speedBonusEnabled ? "Enabled" : "Off"}`
                    : `Exam Duration: ${Math.round(session.examDurationSeconds / 60)} mins`}
                </p>
              </div>
            ) : null}

            {/* Live Competition Active Question Control */}
            {(session.status === "active" || session.status === "paused") &&
            session.sessionType === "live_competition" &&
            currentQuestion ? (
              <div className="space-y-5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>
                      Question {session.currentQuestionIndex + 1} •{" "}
                      {currentQuestion.points} pts
                    </span>
                    <span>
                      {totalAnswersForCurrentQuestion} /{" "}
                      {detail.participants.length} answered
                    </span>
                  </div>
                  <p className="mt-1.5 text-base font-bold text-slate-900">
                    {currentQuestion.questionText}
                  </p>
                </div>

                {/* Option Distribution & Correct Option Indicator */}
                <div className="grid gap-3 sm:grid-cols-2">
                  {currentQuestion.options.map((opt, idx) => {
                    const count = optionCounts[opt.id] ?? 0;
                    const pct =
                      totalAnswersForCurrentQuestion > 0
                        ? Math.round(
                            (count / totalAnswersForCurrentQuestion) * 100
                          )
                        : 0;
                    const isCorrect = opt.id === currentQuestion.correctOptionId;
                    const label = String.fromCharCode(65 + idx);
                    return (
                      <div
                        key={opt.id}
                        className={`rounded-xl border p-3 text-xs ${
                          isCorrect
                            ? "border-emerald-300 bg-emerald-50/70"
                            : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-md bg-slate-900 text-[11px] font-bold text-white">
                              {label}
                            </span>
                            {opt.text}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {isCorrect ? (
                              <Badge variant="success">Correct</Badge>
                            ) : null}
                            <span className="font-mono font-bold text-slate-700">
                              {count} ({pct}%)
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className={`h-full transition-all duration-300 ${
                              isCorrect ? "bg-emerald-600" : "bg-indigo-600"
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Phase Progression Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                  <div className="text-xs text-slate-600">
                    {session.questionPhase === "question_open"
                      ? "Students can currently submit answers on their devices."
                      : session.questionPhase === "question_closed"
                        ? "Question closed! Answer statistics & correct option are revealed."
                        : "Leaderboard is currently displayed on student & projector screens."}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {session.questionPhase === "question_open" ? (
                      <Button
                        type="button"
                        onClick={() =>
                          handleChangeQuestionPhase("question_closed")
                        }
                        disabled={isPending}
                        className="gap-1.5"
                      >
                        <BarChart3 className="h-4 w-4" />
                        Close Question & Reveal Stats
                      </Button>
                    ) : null}

                    {session.questionPhase === "question_closed" ? (
                      <Button
                        type="button"
                        onClick={() => handleChangeQuestionPhase("leaderboard")}
                        disabled={isPending}
                        className="gap-1.5"
                      >
                        <Trophy className="h-4 w-4" />
                        Show Leaderboard
                      </Button>
                    ) : null}

                    {session.questionPhase === "question_closed" ||
                    session.questionPhase === "leaderboard" ? (
                      <Button
                        type="button"
                        variant={
                          session.questionPhase === "leaderboard"
                            ? "default"
                            : "outline"
                        }
                        onClick={handleAdvanceNextQuestion}
                        disabled={isPending}
                        className="gap-1.5"
                      >
                        {session.currentQuestionIndex + 1 < questions.length ? (
                          <>
                            Next Question ({session.currentQuestionIndex + 2}/
                            {questions.length})
                            <ArrowRight className="h-4 w-4" />
                          </>
                        ) : (
                          <>
                            Finish & Show Final Podium
                            <Trophy className="h-4 w-4" />
                          </>
                        )}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Exam Mode Live Monitor */}
            {(session.status === "active" || session.status === "paused") &&
            session.sessionType === "exam" ? (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <span className="text-xs text-slate-500">
                      Total Joined Students
                    </span>
                    <p className="mt-1 text-2xl font-bold text-slate-900">
                      {detail.participants.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                    <span className="text-xs text-emerald-800">
                      Submitted Exams
                    </span>
                    <p className="mt-1 text-2xl font-bold text-emerald-950">
                      {submittedExamCount} / {detail.participants.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
                    <span className="text-xs text-amber-800">In Progress</span>
                    <p className="mt-1 text-2xl font-bold text-amber-950">
                      {Math.max(
                        0,
                        detail.participants.length - submittedExamCount
                      )}
                    </p>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Completed Session Summary */}
            {session.status === "completed" ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  <div>
                    <p className="text-sm font-bold">
                      Session Completed Successfully
                    </p>
                    <p className="text-xs text-emerald-800">
                      {detail.participants.length} students participated across{" "}
                      {questions.length} questions.
                    </p>
                  </div>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* Bottom Grid: Live Participant Lobby/Roster & Leaderboard */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Live Student Roster & Moderation */}
        <Card className="border-slate-200/90">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base text-slate-900">
                  <Users className="h-4 w-4 text-indigo-900" />
                  Student Participants ({detail.participants.length})
                </CardTitle>
                <CardDescription>
                  Monitor joined students and remove inappropriate nicknames.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {detail.participants.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No students have joined yet. Students can join at{" "}
                <span className="font-mono font-semibold">/join</span> with PIN{" "}
                <span className="font-mono font-bold">{session.gamePin}</span>.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {detail.participants.map((p) => {
                  const isOnline =
                    onlineParticipantIds.has(p.id) || p.isConnected;
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            isOnline ? "bg-emerald-500" : "bg-slate-300"
                          }`}
                          title={isOnline ? "Connected live" : "Joined"}
                        />
                        <span className="text-sm font-semibold text-slate-900">
                          {p.nickname}
                        </span>
                        {session.sessionType === "exam" &&
                        p.hasSubmittedExam ? (
                          <Badge variant="success">Submitted Exam</Badge>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="font-mono text-xs font-bold text-slate-700">
                          {p.score} pts ({p.correctCount} correct)
                        </span>
                        {session.status !== "completed" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => handleRemoveParticipant(p.id)}
                            disabled={isPending}
                            className="h-7 px-2 text-red-600 hover:bg-red-50 hover:text-red-700"
                            title={`Remove ${p.nickname}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Live Leaderboard */}
        <Card className="border-slate-200/90">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-slate-900">
              <Trophy className="h-4 w-4 text-amber-500" />
              Leaderboard Standings
            </CardTitle>
            <CardDescription>
              Automatic server-calculated rankings and cumulative points.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {detail.leaderboard.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Rankings will appear as soon as students join and submit
                answers.
              </p>
            ) : (
              <div className="space-y-2">
                {detail.leaderboard.map((entry) => (
                  <div
                    key={entry.participantId}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${
                      entry.rank === 1
                        ? "border-amber-300 bg-amber-50/70"
                        : entry.rank === 2
                          ? "border-slate-300 bg-slate-100/70"
                          : entry.rank === 3
                            ? "border-amber-200 bg-amber-50/30"
                            : "border-slate-100 bg-white"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-extrabold ${
                          entry.rank === 1
                            ? "bg-amber-500 text-slate-950"
                            : entry.rank === 2
                              ? "bg-slate-400 text-white"
                              : entry.rank === 3
                                ? "bg-amber-700 text-white"
                                : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {entry.rank}
                      </span>
                      <span className="text-sm font-bold text-slate-900">
                        {entry.nickname}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-slate-500">
                        {entry.correctCount ?? 0} correct
                      </span>
                      <span className="font-mono text-sm font-extrabold text-indigo-950">
                        {entry.score} pts
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
