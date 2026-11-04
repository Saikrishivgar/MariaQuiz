"use server";

import { revalidatePath } from "next/cache";

import {
  advanceToNextQuestion,
  createGameSession,
  endGameSession,
  getProjectorSessionSnapshot,
  getStudentGameplaySnapshot,
  getTeacherHostedSessionDetail,
  removeParticipantFromSession,
  saveStudentExamDraftAnswer,
  startGameSession,
  submitLiveCompetitionAnswer,
  submitStudentExam,
  togglePauseGameSession,
  updateLiveQuestionPhase,
} from "@/lib/services/game-session.service";
import {
  clearStudentParticipantSession,
  registerStudentParticipantSession,
} from "@/lib/services/student-session.service";
import type {
  CreateGameSessionInput,
  SaveExamDraftAnswerInput,
  SubmitExamSessionInput,
  SubmitLiveAnswerInput,
} from "@/lib/validations/game-session.schema";
import type { StudentJoinSessionInput } from "@/lib/validations/student.schema";
import type {
  ExamSubmissionResult,
  GameSessionRecord,
  LiveAnswerSubmissionAck,
  ProjectorSessionSnapshot,
  ServiceResult,
  StudentGameplaySnapshot,
  StudentParticipantSession,
  TeacherHostedSessionDetail,
} from "@/types";

export async function createGameSessionAction(
  input: CreateGameSessionInput
): Promise<ServiceResult<GameSessionRecord>> {
  const result = await createGameSession(input);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/sessions");
    revalidatePath(`/dashboard/sessions/${result.data.id}`);
  }
  return result;
}

export async function getTeacherHostedSessionDetailAction(
  sessionId: string
): Promise<ServiceResult<TeacherHostedSessionDetail>> {
  return getTeacherHostedSessionDetail(sessionId);
}

export async function startGameSessionAction(
  sessionId: string
): Promise<ServiceResult<GameSessionRecord>> {
  const result = await startGameSession(sessionId);
  if (result.success) {
    revalidatePath("/dashboard/sessions");
    revalidatePath(`/dashboard/sessions/${sessionId}`);
    revalidatePath(`/projector/${sessionId}`);
    revalidatePath(`/play/${sessionId}`);
  }
  return result;
}

export async function updateLiveQuestionPhaseAction(
  sessionId: string,
  targetPhase: "question_closed" | "leaderboard"
): Promise<ServiceResult<GameSessionRecord>> {
  const result = await updateLiveQuestionPhase(sessionId, targetPhase);
  if (result.success) {
    revalidatePath(`/dashboard/sessions/${sessionId}`);
    revalidatePath(`/projector/${sessionId}`);
    revalidatePath(`/play/${sessionId}`);
  }
  return result;
}

export async function advanceToNextQuestionAction(
  sessionId: string
): Promise<ServiceResult<GameSessionRecord>> {
  const result = await advanceToNextQuestion(sessionId);
  if (result.success) {
    revalidatePath(`/dashboard/sessions/${sessionId}`);
    revalidatePath(`/projector/${sessionId}`);
    revalidatePath(`/play/${sessionId}`);
  }
  return result;
}

export async function togglePauseGameSessionAction(
  sessionId: string,
  pause: boolean
): Promise<ServiceResult<GameSessionRecord>> {
  const result = await togglePauseGameSession(sessionId, pause);
  if (result.success) {
    revalidatePath(`/dashboard/sessions/${sessionId}`);
    revalidatePath(`/projector/${sessionId}`);
    revalidatePath(`/play/${sessionId}`);
  }
  return result;
}

export async function endGameSessionAction(
  sessionId: string
): Promise<ServiceResult<GameSessionRecord>> {
  const result = await endGameSession(sessionId);
  if (result.success) {
    revalidatePath("/dashboard/sessions");
    revalidatePath(`/dashboard/sessions/${sessionId}`);
    revalidatePath(`/projector/${sessionId}`);
    revalidatePath(`/play/${sessionId}`);
  }
  return result;
}

export async function removeParticipantFromSessionAction(
  sessionId: string,
  participantId: string
): Promise<ServiceResult<{ readonly removedParticipantId: string }>> {
  const result = await removeParticipantFromSession(sessionId, participantId);
  if (result.success) {
    revalidatePath(`/dashboard/sessions/${sessionId}`);
    revalidatePath(`/projector/${sessionId}`);
    revalidatePath(`/play/${sessionId}`);
  }
  return result;
}

export async function getProjectorSessionSnapshotAction(
  sessionId: string
): Promise<ServiceResult<ProjectorSessionSnapshot>> {
  return getProjectorSessionSnapshot(sessionId);
}

export async function joinGameSessionByPinAction(
  input: StudentJoinSessionInput
): Promise<ServiceResult<StudentParticipantSession>> {
  const result = await registerStudentParticipantSession(input);
  if (result.success) {
    revalidatePath(`/dashboard/sessions/${result.data.sessionId}`);
    revalidatePath(`/projector/${result.data.sessionId}`);
    revalidatePath(`/play/${result.data.sessionId}`);
  }
  return result;
}

export async function leaveStudentSessionAction(): Promise<void> {
  await clearStudentParticipantSession();
}

export async function getStudentGameplaySnapshotAction(
  sessionId: string
): Promise<ServiceResult<StudentGameplaySnapshot>> {
  return getStudentGameplaySnapshot(sessionId);
}

export async function submitLiveCompetitionAnswerAction(
  input: SubmitLiveAnswerInput
): Promise<ServiceResult<LiveAnswerSubmissionAck>> {
  const result = await submitLiveCompetitionAnswer(input);
  if (!result.success) {
    return result;
  }

  revalidatePath(`/dashboard/sessions/${input.sessionId}`);
  revalidatePath(`/projector/${input.sessionId}`);
  revalidatePath(`/play/${input.sessionId}`);

  return {
    success: true,
    data: {
      questionId: input.questionId,
      selectedOptionId: input.selectedOptionId,
      locked: true,
    },
  };
}

export async function saveStudentExamDraftAnswerAction(
  input: SaveExamDraftAnswerInput
): Promise<
  ServiceResult<{
    readonly questionId: string;
    readonly selectedOptionId: string;
    readonly savedAt: string;
  }>
> {
  return saveStudentExamDraftAnswer(input);
}

export async function submitStudentExamAction(
  input: SubmitExamSessionInput
): Promise<ServiceResult<ExamSubmissionResult>> {
  const result = await submitStudentExam(input);
  if (result.success) {
    revalidatePath(`/dashboard/sessions/${input.sessionId}`);
    revalidatePath(`/projector/${input.sessionId}`);
    revalidatePath(`/play/${input.sessionId}`);
  }
  return result;
}
