"use server";

import { revalidatePath } from "next/cache";

import {
  createClassroom,
  deleteClassroom,
  updateClassroom,
} from "@/lib/services/classroom.service";
import type {
  CreateClassroomInput,
  UpdateClassroomInput,
} from "@/lib/validations/classroom.schema";
import type { ClassroomRecord, ServiceResult } from "@/types";

export async function createClassroomAction(
  input: CreateClassroomInput
): Promise<ServiceResult<ClassroomRecord>> {
  const result = await createClassroom(input);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/classrooms");
    revalidatePath("/dashboard/quizzes");
  }
  return result;
}

export async function updateClassroomAction(
  classroomId: string,
  input: UpdateClassroomInput
): Promise<ServiceResult<ClassroomRecord>> {
  const result = await updateClassroom(classroomId, input);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/classrooms");
    revalidatePath(`/dashboard/classrooms/${classroomId}`);
    revalidatePath("/dashboard/quizzes");
  }
  return result;
}

export async function deleteClassroomAction(
  classroomId: string
): Promise<ServiceResult<{ readonly deletedClassroomId: string }>> {
  const result = await deleteClassroom(classroomId);
  if (result.success) {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/classrooms");
    revalidatePath("/dashboard/quizzes");
  }
  return result;
}

