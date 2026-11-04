import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  FileEdit,
  GraduationCap,
  Plus,
  Radio,
  ShieldCheck,
  UserCheck,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getTeacherDashboardSummary } from "@/lib/services/dashboard.service";
import { getTeacherProfile } from "@/lib/services/profile.service";

export const metadata: Metadata = {
  title: "Educator Dashboard",
  description:
    "MariaQuiz teacher dashboard for managing classrooms, quizzes, and academic assessments.",
};

function formatRelativeDate(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return "Recently updated";
  }
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default async function DashboardPage() {
  const [profileResult, summaryResult] = await Promise.all([
    getTeacherProfile(),
    getTeacherDashboardSummary(),
  ]);

  if (!profileResult.success) {
    redirect("/login");
  }

  const teacher = profileResult.data;
  const summary = summaryResult.success
    ? summaryResult.data
    : {
        totalClassrooms: 0,
        activeClassrooms: 0,
        archivedClassrooms: 0,
        totalQuizzes: 0,
        publishedQuizzes: 0,
        draftQuizzes: 0,
        totalQuestions: 0,
        recentClassrooms: [],
        recentQuizzes: [],
        recentActivity: [],
      };

  return (
    <div className="space-y-6">
      {/* Educator Welcome & Quick Actions Header */}
      <Card>
        <CardHeader className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="success">
                <ShieldCheck className="h-3.5 w-3.5" />
                Verified Educator Workspace
              </Badge>
              {teacher.institution && (
                <Badge variant="indigo">{teacher.institution}</Badge>
              )}
            </div>
            <CardTitle className="pt-2 text-2xl">
              Welcome back, {teacher.fullName ?? teacher.email}
            </CardTitle>
            <CardDescription>
              Manage your academic classrooms, author multiple-choice quizzes,
              and preview assessments before hosting live sessions.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="secondary" size="sm">
              <Link href="/dashboard/sessions">
                <Radio className="h-4 w-4 text-indigo-900" />
                Host Live / Exam
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/classrooms">
                <Plus className="h-4 w-4" />
                New Classroom
              </Link>
            </Button>
            <Button asChild variant="indigo" size="sm">
              <Link href="/dashboard/quizzes">
                <Plus className="h-4 w-4" />
                Create Quiz
              </Link>
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* 4 Core Dashboard KPI Metric Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Classrooms
              </span>
              <GraduationCap className="h-4 w-4 text-indigo-900" />
            </div>
            <CardTitle className="pt-1 text-3xl font-bold">
              {summary.totalClassrooms}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-600">
              {summary.activeClassrooms} active • {summary.archivedClassrooms}{" "}
              archived
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Quizzes
              </span>
              <BookOpen className="h-4 w-4 text-indigo-900" />
            </div>
            <CardTitle className="pt-1 text-3xl font-bold">
              {summary.totalQuizzes}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-600">
              {summary.totalQuestions}{" "}
              {summary.totalQuestions === 1
                ? "question authored"
                : "questions authored"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Published Quizzes
              </span>
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
            </div>
            <CardTitle className="pt-1 text-3xl font-bold text-emerald-900">
              {summary.publishedQuizzes}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-600">
              Ready for classroom assessments
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Draft Quizzes
              </span>
              <FileEdit className="h-4 w-4 text-amber-700" />
            </div>
            <CardTitle className="pt-1 text-3xl font-bold text-slate-900">
              {summary.draftQuizzes}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-slate-600">
              In authoring & question review
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Quick Actions & Recent Activity Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Quick Actions Panel */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Quick Actions</CardTitle>
            <CardDescription>
              Jump directly to key educator workflows.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Link
              href="/dashboard/classrooms"
              className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5 transition-colors hover:border-indigo-300 hover:bg-indigo-50/30"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-900">
                  <GraduationCap className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Manage Classrooms
                  </p>
                  <p className="text-xs text-slate-500">
                    Create cohorts, edit details & join codes
                  </p>
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-slate-400" />
            </Link>

            <Link
              href="/dashboard/quizzes"
              className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5 transition-colors hover:border-indigo-300 hover:bg-indigo-50/30"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-900">
                  <BookOpen className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Author & Preview Quizzes
                  </p>
                  <p className="text-xs text-slate-500">
                    Build MCQs, set timers, points & publish
                  </p>
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-slate-400" />
            </Link>

            <Link
              href="/dashboard/sessions"
              className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5 transition-colors hover:border-indigo-300 hover:bg-indigo-50/30"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                  <Radio className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Live Competitions &amp; Exams
                  </p>
                  <p className="text-xs text-slate-500">
                    Generate 6-digit PINs, projector view &amp; leaderboards
                  </p>
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-slate-400" />
            </Link>

            <Link
              href="/dashboard/profile"
              className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5 transition-colors hover:border-indigo-300 hover:bg-indigo-50/30"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-800">
                  <UserCheck className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Educator Profile
                  </p>
                  <p className="text-xs text-slate-500">
                    Update full name, institution & avatar
                  </p>
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-slate-400" />
            </Link>
          </CardContent>
        </Card>

        {/* Recent Activity Feed */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-indigo-900" />
                <CardTitle>Recent Activity</CardTitle>
              </div>
              <Badge variant="outline">
                {summary.recentActivity.length} recent updates
              </Badge>
            </div>
            <CardDescription>
              Latest updates across your classrooms and quizzes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {summary.recentActivity.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center">
                <p className="text-sm font-semibold text-slate-800">
                  No classroom or quiz activity yet
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Create your first classroom or quiz to see recent activity
                  tracked here automatically.
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link href="/dashboard/classrooms">Create Classroom</Link>
                  </Button>
                  <Button asChild variant="indigo" size="sm">
                    <Link href="/dashboard/quizzes">Create Quiz</Link>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {summary.recentActivity.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            item.type === "classroom" ? "indigo" : "secondary"
                          }
                        >
                          {item.type === "classroom" ? "Classroom" : "Quiz"}
                        </Badge>
                        <Link
                          href={item.href}
                          className="text-sm font-semibold text-slate-900 hover:text-indigo-900 hover:underline"
                        >
                          {item.title}
                        </Link>
                      </div>
                      <p className="text-xs text-slate-500">{item.subtitle}</p>
                    </div>

                    <div className="flex items-center gap-3">
                      <Badge
                        variant={
                          item.statusLabel === "Published" ||
                          item.statusLabel === "Active Cohort"
                            ? "success"
                            : "outline"
                        }
                      >
                        {item.statusLabel}
                      </Badge>
                      <span className="text-xs text-slate-400">
                        {formatRelativeDate(item.updatedAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
