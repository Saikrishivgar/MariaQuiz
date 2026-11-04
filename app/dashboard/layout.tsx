import Link from "next/link";
import { redirect } from "next/navigation";
import { BookOpen, GraduationCap, LayoutDashboard, Radio, User } from "lucide-react";

import { LogoutButton } from "@/components/auth/logout-button";
import { Badge } from "@/components/ui/badge";
import { getTeacherProfile } from "@/lib/services/profile.service";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const profileResult = await getTeacherProfile();

  if (!profileResult.success) {
    redirect("/login");
  }

  const teacher = profileResult.data;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8">
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
          >
            <LayoutDashboard className="h-3.5 w-3.5 text-indigo-900" />
            Overview
          </Link>
          <Link
            href="/dashboard/profile"
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
          >
            <User className="h-3.5 w-3.5 text-indigo-900" />
            Profile
          </Link>
          <Link
            href="/dashboard/classrooms"
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
          >
            <GraduationCap className="h-3.5 w-3.5 text-indigo-900" />
            Classrooms
          </Link>
          <Link
            href="/dashboard/quizzes"
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
          >
            <BookOpen className="h-3.5 w-3.5 text-indigo-900" />
            Quizzes
          </Link>
          <Link
            href="/dashboard/sessions"
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
          >
            <Radio className="h-3.5 w-3.5 text-indigo-900" />
            Live Sessions
          </Link>
        </div>

        <div className="flex items-center gap-3">
          <Badge variant="secondary" className="text-xs">
            {teacher.fullName ?? teacher.email}
          </Badge>
          <LogoutButton />
        </div>
      </div>

      <div>{children}</div>
    </div>
  );
}

