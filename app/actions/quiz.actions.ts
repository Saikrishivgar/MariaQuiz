"use server";

import { revalidatePath } from "next/cache";

import {
  addQuizQuestion,
  bulkAddQuizQuestions,
  createQuiz,
  deleteQuiz,
  deleteQuizQuestion,
  setQuizPublishStatus,
  updateQuiz,
  updateQuizQuestion,
} from "@/lib/services/quiz.service";
import type {
  CreateQuizInput,
  QuizQuestionInput,
  UpdateQuizInput,
} from "@/lib/validations/quiz.schema";
import type {
  QuizQuestionRecord,
  QuizSummaryRecord,
  ServiceResult,
} from "@/types";

export async function createQuizAction(
  input: CreateQuizInput
): Promise<ServiceResult<QuizSummaryRecord>> {
  const result = await createQuiz(input);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/quizzes");
    revalidatePath("/dashboard/classrooms");
  }
  return result;
}

export async function updateQuizAction(
  quizId: string,
  input: UpdateQuizInput
): Promise<ServiceResult<QuizSummaryRecord>> {
  const result = await updateQuiz(quizId, input);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/quizzes");
    revalidatePath(`/dashboard/quizzes/${quizId}`);
    revalidatePath(`/dashboard/quizzes/${quizId}/preview`);
    revalidatePath("/dashboard/classrooms");
  }
  return result;
}

export async function setQuizPublishStatusAction(
  quizId: string,
  isPublished: boolean
): Promise<ServiceResult<QuizSummaryRecord>> {
  const result = await setQuizPublishStatus(quizId, isPublished);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/quizzes");
    revalidatePath(`/dashboard/quizzes/${quizId}`);
    revalidatePath(`/dashboard/quizzes/${quizId}/preview`);
    revalidatePath("/dashboard/classrooms");
  }
  return result;
}

export async function deleteQuizAction(
  quizId: string
): Promise<ServiceResult<{ readonly deletedQuizId: string }>> {
  const result = await deleteQuiz(quizId);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/quizzes");
    revalidatePath("/dashboard/classrooms");
  }
  return result;
}

export async function addQuizQuestionAction(
  quizId: string,
  input: QuizQuestionInput
): Promise<ServiceResult<QuizQuestionRecord>> {
  const result = await addQuizQuestion(quizId, input);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/quizzes");
    revalidatePath(`/dashboard/quizzes/${quizId}`);
    revalidatePath(`/dashboard/quizzes/${quizId}/preview`);
  }
  return result;
}

export async function updateQuizQuestionAction(
  quizId: string,
  questionId: string,
  input: QuizQuestionInput
): Promise<ServiceResult<QuizQuestionRecord>> {
  const result = await updateQuizQuestion(quizId, questionId, input);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/quizzes");
    revalidatePath(`/dashboard/quizzes/${quizId}`);
    revalidatePath(`/dashboard/quizzes/${quizId}/preview`);
  }
  return result;
}

export async function deleteQuizQuestionAction(
  quizId: string,
  questionId: string
): Promise<ServiceResult<{ readonly deletedQuestionId: string }>> {
  const result = await deleteQuizQuestion(quizId, questionId);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/quizzes");
    revalidatePath(`/dashboard/quizzes/${quizId}`);
    revalidatePath(`/dashboard/quizzes/${quizId}/preview`);
  }
  return result;
}

export async function bulkAddQuizQuestionsAction(
  quizId: string,
  params: {
    readonly rawText: string;
    readonly defaultTimeLimitSeconds?: number;
    readonly defaultPoints?: number;
  }
): Promise<ServiceResult<readonly QuizQuestionRecord[]>> {
  const result = await bulkAddQuizQuestions(quizId, params);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/quizzes");
    revalidatePath(`/dashboard/quizzes/${quizId}`);
    revalidatePath(`/dashboard/quizzes/${quizId}/preview`);
  }
  return result;
}

