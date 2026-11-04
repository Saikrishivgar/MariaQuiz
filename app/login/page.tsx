import type { Metadata } from "next";

import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = {
  title: "Teacher Sign In",
  description: "Sign in to your MariaQuiz educator account.",
};

export interface LoginPageProps {
  readonly searchParams: Promise<{ redirectTo?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center justify-center py-6">
      <LoginForm redirectTo={params.redirectTo ?? null} />
    </div>
  );
}

