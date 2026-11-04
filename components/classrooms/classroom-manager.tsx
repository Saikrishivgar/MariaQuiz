"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  GraduationCap,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";

import {
  createClassroomAction,
  deleteClassroomAction,
  updateClassroomAction,
} from "@/app/actions/classroom.actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ClassroomRecord } from "@/types";

export interface ClassroomManagerProps {
  readonly initialClassrooms: readonly ClassroomRecord[];
  readonly initialError?: string | null;
}

export function ClassroomManager({
  initialClassrooms,
  initialError = null,
}: ClassroomManagerProps) {
  const router = useRouter();
  const [classrooms, setClassrooms] =
    React.useState<readonly ClassroomRecord[]>(initialClassrooms);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<
    "all" | "active" | "archived"
  >("all");

  // Create form state
  const [showCreateForm, setShowCreateForm] = React.useState(false);
  const [name, setName] = React.useState("");
  const [subject, setSubject] = React.useState("");
  const [gradeLevel, setGradeLevel] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [joinCode, setJoinCode] = React.useState("");

  // Edit form state
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editName, setEditName] = React.useState("");
  const [editSubject, setEditSubject] = React.useState("");
  const [editGradeLevel, setEditGradeLevel] = React.useState("");
  const [editDescription, setEditDescription] = React.useState("");
  const [editArchived, setEditArchived] = React.useState(false);

  // Delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null
  );

  // Feedback & loading states
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [feedbackError, setFeedbackError] = React.useState<string | null>(
    initialError
  );
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[]>
  >({});
  const [feedbackSuccess, setFeedbackSuccess] = React.useState<string | null>(
    null
  );

  const filteredClassrooms = React.useMemo(() => {
    return classrooms.filter((item) => {
      if (statusFilter === "active" && item.isArchived) return false;
      if (statusFilter === "archived" && !item.isArchived) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        (item.subject ?? "").toLowerCase().includes(q) ||
        (item.gradeLevel ?? "").toLowerCase().includes(q) ||
        item.joinCode.toLowerCase().includes(q)
      );
    });
  }, [classrooms, searchQuery, statusFilter]);

  function startEditing(classroom: ClassroomRecord) {
    setEditingId(classroom.id);
    setEditName(classroom.name);
    setEditSubject(classroom.subject ?? "");
    setEditGradeLevel(classroom.gradeLevel ?? "");
    setEditDescription(classroom.description ?? "");
    setEditArchived(classroom.isArchived);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setFieldErrors({});
  }

  function cancelEditing() {
    setEditingId(null);
    setFieldErrors({});
  }

  async function handleCreateClassroom(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setFieldErrors({});

    try {
      const result = await createClassroomAction({
        name,
        subject: subject || null,
        gradeLevel: gradeLevel || null,
        description: description || null,
        ...(joinCode.trim() ? { joinCode: joinCode.trim().toUpperCase() } : {}),
      });

      if (!result.success) {
        setFeedbackError(result.error.message);
        if (result.error.fieldErrors) {
          setFieldErrors(result.error.fieldErrors);
        }
        return;
      }

      setClassrooms((prev) => [result.data, ...prev]);
      setName("");
      setSubject("");
      setGradeLevel("");
      setDescription("");
      setJoinCode("");
      setShowCreateForm(false);
      setFeedbackSuccess(
        `Classroom "${result.data.name}" created with join code ${result.data.joinCode}.`
      );
      router.refresh();
    } catch {
      setFeedbackError(
        "An unexpected error occurred while creating the classroom."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleUpdateClassroom(
    e: React.FormEvent<HTMLFormElement>,
    classroomId: string
  ) {
    e.preventDefault();
    setIsSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setFieldErrors({});

    try {
      const result = await updateClassroomAction(classroomId, {
        name: editName,
        subject: editSubject || null,
        gradeLevel: editGradeLevel || null,
        description: editDescription || null,
        isArchived: editArchived,
      });

      if (!result.success) {
        setFeedbackError(result.error.message);
        if (result.error.fieldErrors) {
          setFieldErrors(result.error.fieldErrors);
        }
        return;
      }

      setClassrooms((prev) =>
        prev.map((item) =>
          item.id === classroomId
            ? { ...result.data, quizCount: item.quizCount }
            : item
        )
      );
      setEditingId(null);
      setFeedbackSuccess(`Classroom "${result.data.name}" updated.`);
      router.refresh();
    } catch {
      setFeedbackError("Failed to update classroom details.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDeleteClassroom(classroom: ClassroomRecord) {
    setIsSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const result = await deleteClassroomAction(classroom.id);
      if (!result.success) {
        setFeedbackError(result.error.message);
        return;
      }

      setClassrooms((prev) => prev.filter((item) => item.id !== classroom.id));
      setConfirmDeleteId(null);
      setFeedbackSuccess(`Classroom "${classroom.name}" was safely deleted.`);
      router.refresh();
    } catch {
      setFeedbackError("Failed to delete classroom.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="indigo">Cohort Management</Badge>
            <span className="text-xs text-slate-500">
              {classrooms.length}{" "}
              {classrooms.length === 1 ? "classroom" : "classrooms"}
            </span>
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
            Teacher Classrooms
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Organize academic cohorts, manage join codes, and group quizzes by
            subject or grade level.
          </p>
        </div>

        <Button
          type="button"
          variant={showCreateForm ? "outline" : "indigo"}
          onClick={() => {
            setShowCreateForm((prev) => !prev);
            setFeedbackError(null);
            setFieldErrors({});
          }}
        >
          {showCreateForm ? (
            <>
              <X className="h-4 w-4" />
              Close Form
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" />
              New Classroom
            </>
          )}
        </Button>
      </div>

      {/* Feedback Alerts */}
      {feedbackError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50/90 p-3.5 text-xs font-medium text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{feedbackError}</span>
        </div>
      )}

      {feedbackSuccess && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/90 p-3.5 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span>{feedbackSuccess}</span>
        </div>
      )}

      {/* Create Classroom Card */}
      {showCreateForm && (
        <Card className="border-indigo-200/80 bg-indigo-50/20">
          <CardHeader>
            <CardTitle className="text-lg">Create a New Classroom</CardTitle>
            <CardDescription>
              Define your classroom cohort details. Leave the join code blank to
              generate a unique 6-character code automatically.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateClassroom} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="classroom-name">Classroom Name *</Label>
                  <Input
                    id="classroom-name"
                    placeholder="e.g., AP Computer Science A — Period 2"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={isSubmitting}
                    required
                  />
                  {fieldErrors.name?.[0] && (
                    <p className="text-xs text-red-600">{fieldErrors.name[0]}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="classroom-subject">Subject</Label>
                  <Input
                    id="classroom-subject"
                    placeholder="e.g., Computer Science, Mathematics"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    disabled={isSubmitting}
                  />
                  {fieldErrors.subject?.[0] && (
                    <p className="text-xs text-red-600">
                      {fieldErrors.subject[0]}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="classroom-grade">Grade Level / Term</Label>
                  <Input
                    id="classroom-grade"
                    placeholder="e.g., Grade 11, Fall Semester"
                    value={gradeLevel}
                    onChange={(e) => setGradeLevel(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="classroom-code">
                    Custom Join Code (Optional, 6–8 chars)
                  </Label>
                  <Input
                    id="classroom-code"
                    placeholder="Auto-generated if left blank"
                    maxLength={8}
                    value={joinCode}
                    onChange={(e) =>
                      setJoinCode(e.target.value.toUpperCase())
                    }
                    disabled={isSubmitting}
                  />
                  {fieldErrors.joinCode?.[0] && (
                    <p className="text-xs text-red-600">
                      {fieldErrors.joinCode[0]}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="classroom-description">
                  Cohort Description (Optional)
                </Label>
                <textarea
                  id="classroom-description"
                  rows={2}
                  placeholder="Add syllabus notes, room number, or schedule details..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isSubmitting}
                  className="flex w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs transition-colors placeholder:text-slate-400 focus-visible:border-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-800/20 disabled:opacity-50"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowCreateForm(false)}
                  disabled={isSubmitting}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="indigo" disabled={isSubmitting}>
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Creating...
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" />
                      Create Classroom
                    </>
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Search & Status Filter Bar */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search classrooms by name, subject, grade, or join code..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex items-center gap-1.5">
          {(["all", "active", "archived"] as const).map((filter) => (
            <Button
              key={filter}
              type="button"
              size="sm"
              variant={statusFilter === filter ? "default" : "outline"}
              onClick={() => setStatusFilter(filter)}
              className="capitalize"
            >
              {filter}
            </Button>
          ))}
        </div>
      </div>

      {/* Empty State */}
      {filteredClassrooms.length === 0 ? (
        <Card className="border-dashed border-slate-300 bg-slate-50/50">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-900">
              <FolderOpen className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-slate-900">
              {classrooms.length === 0
                ? "No classrooms created yet"
                : "No classrooms match your current filter"}
            </h3>
            <p className="mt-1 max-w-md text-xs text-slate-600">
              {classrooms.length === 0
                ? "Create your first classroom cohort to organize quizzes by subject and track assessments."
                : "Try clearing your search query or switching the status filter."}
            </p>
            {classrooms.length === 0 && !showCreateForm && (
              <Button
                type="button"
                variant="indigo"
                size="sm"
                className="mt-4"
                onClick={() => setShowCreateForm(true)}
              >
                <Plus className="h-4 w-4" />
                Create Your First Classroom
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredClassrooms.map((classroom) => {
            const isEditing = editingId === classroom.id;
            const isConfirmingDelete = confirmDeleteId === classroom.id;

            return (
              <Card key={classroom.id} className="flex flex-col justify-between">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={classroom.isArchived ? "secondary" : "success"}
                      >
                        {classroom.isArchived ? (
                          <>
                            <Archive className="h-3 w-3" />
                            Archived
                          </>
                        ) : (
                          <>
                            <GraduationCap className="h-3 w-3" />
                            Active
                          </>
                        )}
                      </Badge>
                      <Badge variant="indigo">Code: {classroom.joinCode}</Badge>
                    </div>

                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => startEditing(classroom)}
                        disabled={isSubmitting}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-red-700 hover:bg-red-50 hover:text-red-800"
                        onClick={() => setConfirmDeleteId(classroom.id)}
                        disabled={isSubmitting}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  <CardTitle className="pt-2 text-lg">
                    <Link
                      href={`/dashboard/classrooms/${classroom.id}`}
                      className="hover:text-indigo-900 hover:underline"
                    >
                      {classroom.name}
                    </Link>
                  </CardTitle>
                  <CardDescription>
                    {[
                      classroom.subject ?? "General Subject",
                      classroom.gradeLevel,
                    ]
                      .filter(Boolean)
                      .join(" • ")}
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-4">
                  {classroom.description && !isEditing && (
                    <p className="line-clamp-2 text-xs text-slate-600">
                      {classroom.description}
                    </p>
                  )}

                  {/* Inline Edit Form */}
                  {isEditing && (
                    <form
                      onSubmit={(e) => handleUpdateClassroom(e, classroom.id)}
                      className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4"
                    >
                      <div className="space-y-1">
                        <Label htmlFor={`edit-name-${classroom.id}`}>
                          Classroom Name *
                        </Label>
                        <Input
                          id={`edit-name-${classroom.id}`}
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          disabled={isSubmitting}
                          required
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor={`edit-subject-${classroom.id}`}>
                            Subject
                          </Label>
                          <Input
                            id={`edit-subject-${classroom.id}`}
                            value={editSubject}
                            onChange={(e) => setEditSubject(e.target.value)}
                            disabled={isSubmitting}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`edit-grade-${classroom.id}`}>
                            Grade Level
                          </Label>
                          <Input
                            id={`edit-grade-${classroom.id}`}
                            value={editGradeLevel}
                            onChange={(e) => setEditGradeLevel(e.target.value)}
                            disabled={isSubmitting}
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor={`edit-desc-${classroom.id}`}>
                          Description
                        </Label>
                        <textarea
                          id={`edit-desc-${classroom.id}`}
                          rows={2}
                          value={editDescription}
                          onChange={(e) => setEditDescription(e.target.value)}
                          disabled={isSubmitting}
                          className="flex w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      </div>

                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={editArchived}
                          onChange={(e) => setEditArchived(e.target.checked)}
                          disabled={isSubmitting}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-900"
                        />
                        Mark classroom as archived
                      </label>

                      <div className="flex justify-end gap-2 pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={cancelEditing}
                          disabled={isSubmitting}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="indigo"
                          size="sm"
                          disabled={isSubmitting}
                        >
                          {isSubmitting ? "Saving..." : "Save Changes"}
                        </Button>
                      </div>
                    </form>
                  )}

                  {/* Safe Delete Confirmation */}
                  {isConfirmingDelete && (
                    <div className="rounded-lg border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
                      <p className="font-semibold">
                        Delete classroom &ldquo;{classroom.name}&rdquo;?
                      </p>
                      <p className="mt-1 text-red-700">
                        Quizzes assigned to this classroom will be preserved and
                        unlinked safely.
                      </p>
                      <div className="mt-3 flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={isSubmitting}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          className="bg-red-700 text-white hover:bg-red-800"
                          onClick={() => handleDeleteClassroom(classroom)}
                          disabled={isSubmitting}
                        >
                          {isSubmitting ? "Deleting..." : "Confirm Delete"}
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Footer Metadata & Detail Link */}
                  <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                      <BookOpen className="h-3.5 w-3.5 text-indigo-900" />
                      {classroom.quizCount}{" "}
                      {classroom.quizCount === 1 ? "quiz" : "quizzes"} assigned
                    </span>

                    <Button asChild variant="outline" size="sm">
                      <Link href={`/dashboard/classrooms/${classroom.id}`}>
                        View Details
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
