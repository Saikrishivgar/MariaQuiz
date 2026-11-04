import type { Metadata } from "next";

import { SignupForm } from "@/components/auth/signup-form";

export const metadata: Metadata = {
  title: "Create Teacher Account",
  description: "Register a new MariaQuiz educator account.",
};

export default function SignupPage() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center justify-center py-6">
      <SignupForm />
    </div>
  );
}

