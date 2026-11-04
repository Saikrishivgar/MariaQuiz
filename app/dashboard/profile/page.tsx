import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ProfileForm } from "@/components/auth/profile-form";
import { getTeacherProfile } from "@/lib/services/profile.service";

export const metadata: Metadata = {
  title: "Educator Profile",
  description: "Manage your MariaQuiz educator profile.",
};

export default async function DashboardProfilePage() {
  const result = await getTeacherProfile();

  if (!result.success) {
    redirect("/login");
  }

  return <ProfileForm profile={result.data} />;
}

