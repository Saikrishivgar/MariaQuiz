"use server";

import { revalidatePath } from "next/cache";

import {
  requestTeacherPasswordReset,
  signInTeacher,
  signOutTeacher,
  signUpTeacher,
  type PasswordResetResult,
  type TeacherLoginResult,
  type TeacherLogoutResult,
  type TeacherSignupResult,
} from "@/lib/services/auth.service";
import { updateTeacherProfile } from "@/lib/services/profile.service";
import type {
  ForgotPasswordInput,
  TeacherLoginInput,
  TeacherSignupInput,
} from "@/lib/validations/auth.schema";
import type { UpdateTeacherProfileInput } from "@/lib/validations/profile.schema";
import type { AuthenticatedTeacher, ServiceResult } from "@/types";

export async function signupTeacherAction(
  input: TeacherSignupInput
): Promise<ServiceResult<TeacherSignupResult>> {
  const result = await signUpTeacher(input);
  if (result.success) {
    revalidatePath("/", "layout");
  }
  return result;
}

export async function loginTeacherAction(
  input: TeacherLoginInput,
  redirectTo?: string | null
): Promise<ServiceResult<TeacherLoginResult>> {
  const result = await signInTeacher(input, redirectTo);
  if (result.success) {
    revalidatePath("/", "layout");
  }
  return result;
}

export async function logoutTeacherAction(): Promise<
  ServiceResult<TeacherLogoutResult>
> {
  const result = await signOutTeacher();
  revalidatePath("/", "layout");
  return result;
}

export async function requestPasswordResetAction(
  input: ForgotPasswordInput
): Promise<ServiceResult<PasswordResetResult>> {
  return requestTeacherPasswordReset(input);
}

export async function updateTeacherProfileAction(
  input: UpdateTeacherProfileInput
): Promise<ServiceResult<AuthenticatedTeacher>> {
  const result = await updateTeacherProfile(input);
  if (result.success) {
    revalidatePath("/dashboard", "layout");
    revalidatePath("/dashboard/profile");
  }
  return result;
}

