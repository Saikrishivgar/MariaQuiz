import type {
  GameMode,
  GameSessionStatus,
  QuestionOption,
  QuestionPhase,
  QuestionType,
  SanitizedQuestion,
  SessionType,
  UserRole,
} from "@/types/database";

export type {
  Database,
  GameMode,
  GameSessionStatus,
  Json,
  QuestionOption,
  QuestionPhase,
  QuestionType,
  SanitizedQuestion,
  SessionType,
  UserRole,
} from "@/types/database";

/**
 * Core platform configuration and architectural contracts for MariaQuiz.
 */
export interface PlatformArchitectureSummary {
  readonly frontend: string;
  readonly styling: string;
  readonly database: string;
  readonly auth: string;
  readonly realtime: string;
  readonly storage: string;
  readonly deployment: string;
}

export interface PlatformConfig {
  readonly name: string;
  readonly shortName: string;
  readonly tagline: string;
  readonly description: string;
  readonly version: string;
  readonly phase: string;
  readonly url: string;
  readonly architecture: PlatformArchitectureSummary;
}

export interface FoundationPillar {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly status: "Ready" | "Planned";
}

/**
 * Teacher authenticated identity contract (Supabase Auth).
 */
export interface AuthenticatedTeacher {
  readonly id: string;
  readonly email: string;
  readonly fullName: string | null;
  readonly role: Extract<UserRole, "teacher">;
  readonly institution: string | null;
  readonly avatarUrl?: string | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

/**
 * Service response envelope for centralized error and result handling.
 */
export type ServiceResult<T> =
  | {
      readonly success: true;
      readonly data: T;
    }
  | {
      readonly success: false;
      readonly error: {
        readonly code: string;
        readonly message: string;
        readonly fieldErrors?: Record<string, string[]>;
      };
    };

/**
 * Student PIN-based game participation session contract (No mandatory account).
 */
export interface StudentParticipantSession {
  readonly participantId: string;
  readonly sessionId: string;
  readonly gamePin: string;
  readonly nickname: string;
  readonly tokenHash: string;
  readonly role: Extract<UserRole, "student">;
  readonly joinedAt: string;
}

/**
 * Server-side answer validation & score calculation result.
 */
export interface AnswerEvaluationResult {
  readonly isCorrect: boolean;
  readonly pointsAwarded: number;
  readonly newTotalScore: number;
  readonly newStreak: number;
  readonly awardedAchievements: readonly string[];
}

/**
 * Realtime multiplayer payload contracts (Supabase Realtime).
 */
export interface RealtimeParticipantPresence {
  readonly participantId: string;
  readonly nickname: string;
  readonly joinedAt: string;
  readonly isConnected: boolean;
}

export interface LeaderboardEntry {
  readonly participantId: string;
  readonly nickname: string;
  readonly score: number;
  readonly streak: number;
  readonly correctCount?: number;
  readonly hasSubmittedExam?: boolean;
  readonly rank: number;
}

export interface ClosedQuestionReveal {
  readonly questionId: string;
  readonly orderIndex: number;
  readonly correctOptionId: string;
  readonly explanation: string | null;
  readonly optionCounts: Readonly<Record<string, number>>;
}

export interface GameSessionStateBroadcast {
  readonly sessionId: string;
  readonly sessionType?: SessionType;
  readonly mode?: GameMode;
  readonly status: GameSessionStatus;
  readonly questionPhase?: QuestionPhase;
  readonly currentQuestionIndex: number;
  readonly questionStartedAt?: string | null;
  readonly questionDeadlineAt?: string | null;
  readonly examDeadlineAt?: string | null;
  readonly activeQuestion?: SanitizedQuestion | null;
  readonly closedReveal?: ClosedQuestionReveal | null;
  readonly updatedAt: string;
}

export interface GameSessionRecord {
  readonly id: string;
  readonly quizId: string;
  readonly quizTitle: string;
  readonly totalQuestions: number;
  readonly classroomId: string | null;
  readonly hostTeacherId: string;
  readonly gamePin: string;
  readonly sessionType: SessionType;
  readonly mode: GameMode;
  readonly status: GameSessionStatus;
  readonly questionPhase: QuestionPhase;
  readonly currentQuestionIndex: number;
  readonly questionTimeLimitOverrideSeconds: number | null;
  readonly speedBonusEnabled: boolean;
  readonly examDurationSeconds: number;
  readonly questionStartedAt: string | null;
  readonly questionDeadlineAt: string | null;
  readonly examDeadlineAt: string | null;
  readonly allowLateJoin: boolean;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ParticipantRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly nickname: string;
  readonly score: number;
  readonly streak: number;
  readonly correctCount: number;
  readonly isConnected: boolean;
  readonly hasSubmittedExam: boolean;
  readonly submittedExamAt: string | null;
  readonly joinedAt: string;
  readonly lastSeenAt: string;
}

export interface TeacherHostedSessionDetail {
  readonly session: GameSessionRecord;
  readonly participants: readonly ParticipantRecord[];
  readonly leaderboard: readonly LeaderboardEntry[];
  readonly questions: readonly QuizQuestionRecord[];
  readonly currentQuestionAnsweredCount: number;
  readonly currentQuestionReveal: ClosedQuestionReveal | null;
}

export interface ProjectorSessionSnapshot {
  readonly session: GameSessionRecord;
  readonly participants: readonly ParticipantRecord[];
  readonly leaderboard: readonly LeaderboardEntry[];
  readonly activeQuestion: SanitizedQuestion | null;
  readonly closedReveal: ClosedQuestionReveal | null;
  readonly serverNow: string;
}

export interface StudentExamQuestionItem extends SanitizedQuestion {
  readonly savedSelectedOptionId: string | null;
}

export interface ExamSubmissionResult {
  readonly participantId: string;
  readonly totalScore: number;
  readonly maxPossibleScore: number;
  readonly correctCount: number;
  readonly totalQuestions: number;
  readonly submittedAt: string;
}

/**
 * Sanitized client acknowledgment returned over the Server Action wire
 * when a student submits an answer during an open Live Competition question.
 * Strictly omits correctness and points until `question_closed`.
 */
export interface LiveAnswerSubmissionAck {
  readonly questionId: string;
  readonly selectedOptionId: string;
  readonly locked: true;
}

export interface StudentGameplaySnapshot {
  readonly participant: ParticipantRecord;
  readonly session: GameSessionRecord;
  readonly leaderboard: readonly LeaderboardEntry[];
  readonly activeQuestion: SanitizedQuestion | null;
  readonly submittedAnswerForCurrentQuestion: {
    readonly selectedOptionId: string;
    readonly isCorrect: boolean | null;
    readonly pointsAwarded: number | null;
  } | null;
  readonly closedReveal: ClosedQuestionReveal | null;
  readonly examQuestions: readonly StudentExamQuestionItem[];
  readonly serverNow: string;
}

/**
 * Phase 6 — Classroom & Quiz Management Domain Contracts
 */
export interface ClassroomRecord {
  readonly id: string;
  readonly teacherId: string;
  readonly name: string;
  readonly subject: string | null;
  readonly gradeLevel: string | null;
  readonly description: string | null;
  readonly joinCode: string;
  readonly isArchived: boolean;
  readonly quizCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QuizQuestionRecord {
  readonly id: string;
  readonly quizId: string;
  readonly orderIndex: number;
  readonly questionType: QuestionType;
  readonly questionText: string;
  readonly mediaUrl: string | null;
  readonly options: readonly QuestionOption[];
  readonly correctOptionId: string;
  readonly explanation: string | null;
  readonly timeLimitSeconds: number;
  readonly points: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QuizSummaryRecord {
  readonly id: string;
  readonly teacherId: string;
  readonly classroomId: string | null;
  readonly classroomName: string | null;
  readonly title: string;
  readonly description: string | null;
  readonly category: string | null;
  readonly isPublished: boolean;
  readonly shuffleQuestions: boolean;
  readonly shuffleOptions: boolean;
  readonly defaultTimeLimitSeconds: number;
  readonly defaultPoints: number;
  readonly questionCount: number;
  readonly totalPoints: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ClassroomDetailRecord extends ClassroomRecord {
  readonly quizzes: readonly QuizSummaryRecord[];
}

export interface QuizDetailRecord extends QuizSummaryRecord {
  readonly questions: readonly QuizQuestionRecord[];
}

export interface QuizPreviewRecord {
  readonly quiz: QuizSummaryRecord;
  readonly teacherQuestions: readonly QuizQuestionRecord[];
  readonly sanitizedStudentQuestions: readonly SanitizedQuestion[];
}

export interface DashboardActivityItem {
  readonly id: string;
  readonly type: "classroom" | "quiz";
  readonly title: string;
  readonly subtitle: string;
  readonly statusLabel: string;
  readonly href: string;
  readonly updatedAt: string;
}

export interface TeacherDashboardSummary {
  readonly totalClassrooms: number;
  readonly activeClassrooms: number;
  readonly archivedClassrooms: number;
  readonly totalQuizzes: number;
  readonly publishedQuizzes: number;
  readonly draftQuizzes: number;
  readonly totalQuestions: number;
  readonly recentClassrooms: readonly ClassroomRecord[];
  readonly recentQuizzes: readonly QuizSummaryRecord[];
  readonly recentActivity: readonly DashboardActivityItem[];
}

