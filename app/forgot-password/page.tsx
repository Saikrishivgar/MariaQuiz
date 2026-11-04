import type { Metadata } from "next";

import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";

export const metadata: Metadata = {
  title: "Reset Password",
  description: "Recover access to your MariaQuiz educator account.",
};

export default function ForgotPasswordPage() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center justify-center py-6">
      <ForgotPasswordForm />
    </div>
  );
}

