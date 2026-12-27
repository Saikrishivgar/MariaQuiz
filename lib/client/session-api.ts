import type {
  ExamSubmissionResult,
  GameSessionRecord,
  LiveAnswerSubmissionAck,
  ProjectorSessionSnapshot,
  ServiceResult,
  StudentGameplaySnapshot,
  StudentParticipantSession,
  TeacherHostedSessionDetail,
} from "@/types";

export type SnapshotView = "student" | "projector" | "teacher";

export type SnapshotDataForView<V extends SnapshotView> = V extends "student"
  ? StudentGameplaySnapshot
  : V extends "teacher"
    ? TeacherHostedSessionDetail
    : ProjectorSessionSnapshot;

export type SnapshotFetchResult<T> =
  | {
      readonly notModified: true;
      readonly etag: string | null;
      readonly serverNow: string | null;
    }
  | {
      readonly notModified: false;
      readonly etag: string | null;
      readonly serverNow: string | null;
      readonly result: ServiceResult<T>;
    };

export type SessionControlPayload =
  | { readonly action: "start" }
  | {
      readonly action: "phase";
      readonly targetPhase: "question_closed" | "leaderboard";
      readonly expectedQuestionIndex?: number;
    }
  | {
      readonly action: "next";
      readonly expectedQuestionIndex?: number;
    }
  | { readonly action: "pause" }
  | { readonly action: "resume" }
  | { readonly action: "end" }
  | {
      readonly action: "remove_participant";
      readonly participantId: string;
    };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientHttpStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

async function fetchWithTransientRetry(
  input: string,
  init: RequestInit,
  maxRetries = 1
): Promise<Response> {
  let attempt = 0;
  while (true) {
    try {
      const response = await fetch(input, init);
      if (isTransientHttpStatus(response.status) && attempt < maxRetries) {
        attempt += 1;
        await sleep(120 + Math.floor(Math.random() * 180));
        continue;
      }
      return response;
    } catch (err) {
      if (
        err instanceof DOMException &&
        err.name === "AbortError"
      ) {
        throw err;
      }
      if (attempt < maxRetries) {
        attempt += 1;
        await sleep(120 + Math.floor(Math.random() * 180));
        continue;
      }
      throw err;
    }
  }
}

async function parseJsonEnvelope<T>(
  response: Response,
  fallbackMessage: string
): Promise<ServiceResult<T>> {
  try {
    const json = (await response.json()) as ServiceResult<T>;
    if (json && typeof json === "object" && "success" in json) {
      return json;
    }
  } catch {
    // Fallback below
  }

  return {
    success: false,
    error: {
      code: `HTTP_${response.status}`,
      message: fallbackMessage,
    },
  };
}

/**
 * Fetches a session snapshot via `/api/v1/sessions/[sessionId]/snapshot`
 * with ETag (`If-None-Match`) support so unchanged polls return `304 Not Modified`.
 */
export async function fetchSessionSnapshot<V extends SnapshotView>(
  sessionId: string,
  view: V,
  options: { readonly etag?: string | null; readonly signal?: AbortSignal } = {}
): Promise<SnapshotFetchResult<SnapshotDataForView<V>>> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.etag) {
    headers["If-None-Match"] = options.etag;
  }

  const response = await fetchWithTransientRetry(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/snapshot?view=${view}`,
    {
      method: "GET",
      headers,
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
    },
    1
  );

  const nextEtag = response.headers.get("etag") ?? options.etag ?? null;
  const serverNow = response.headers.get("x-server-now");

  if (response.status === 304) {
    return {
      notModified: true,
      etag: nextEtag,
      serverNow,
    };
  }

  const result = await parseJsonEnvelope<SnapshotDataForView<V>>(
    response,
    "Unable to load latest session state."
  );

  return {
    notModified: false,
    etag: nextEtag,
    serverNow,
    result,
  };
}

export async function joinSessionApi(input: {
  readonly gamePin: string;
  readonly nickname: string;
}): Promise<ServiceResult<StudentParticipantSession>> {
  try {
    const response = await fetchWithTransientRetry(
      "/api/v1/sessions/join",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify(input),
      },
      1
    );
    return parseJsonEnvelope<StudentParticipantSession>(
      response,
      "Unable to join game session. Please try again."
    );
  } catch (err) {
    return {
      success: false,
      error: {
        code: "NETWORK_ERROR",
        message:
          err instanceof Error
            ? err.message
            : "Network error while joining session.",
      },
    };
  }
}

export async function submitLiveAnswerApi(input: {
  readonly sessionId: string;
  readonly questionId: string;
  readonly selectedOptionId: string;
  readonly responseTimeMs: number;
}): Promise<ServiceResult<LiveAnswerSubmissionAck>> {
  try {
    const response = await fetchWithTransientRetry(
      `/api/v1/sessions/${encodeURIComponent(input.sessionId)}/answer`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify({
          questionId: input.questionId,
          selectedOptionId: input.selectedOptionId,
          responseTimeMs: input.responseTimeMs,
        }),
      },
      1
    );
    return parseJsonEnvelope<LiveAnswerSubmissionAck>(
      response,
      "Unable to submit answer. Please try again."
    );
  } catch (err) {
    return {
      success: false,
      error: {
        code: "NETWORK_ERROR",
        message:
          err instanceof Error
            ? err.message
            : "Network error while submitting answer.",
      },
    };
  }
}

export async function saveExamDraftApi(input: {
  readonly sessionId: string;
  readonly questionId: string;
  readonly selectedOptionId: string;
}): Promise<
  ServiceResult<{
    readonly questionId: string;
    readonly selectedOptionId: string;
    readonly savedAt: string;
  }>
> {
  try {
    const response = await fetchWithTransientRetry(
      `/api/v1/sessions/${encodeURIComponent(input.sessionId)}/exam/draft`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify({
          questionId: input.questionId,
          selectedOptionId: input.selectedOptionId,
        }),
      },
      1
    );
    return parseJsonEnvelope(response, "Unable to save draft answer.");
  } catch (err) {
    return {
      success: false,
      error: {
        code: "NETWORK_ERROR",
        message:
          err instanceof Error
            ? err.message
            : "Network error while saving draft answer.",
      },
    };
  }
}

export async function submitExamApi(input: {
  readonly sessionId: string;
  readonly answers: readonly {
    readonly questionId: string;
    readonly selectedOptionId: string;
  }[];
}): Promise<ServiceResult<ExamSubmissionResult>> {
  try {
    const response = await fetchWithTransientRetry(
      `/api/v1/sessions/${encodeURIComponent(input.sessionId)}/exam/submit`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify({ answers: input.answers }),
      },
      1
    );
    return parseJsonEnvelope<ExamSubmissionResult>(
      response,
      "Unable to submit exam. Please try again."
    );
  } catch (err) {
    return {
      success: false,
      error: {
        code: "NETWORK_ERROR",
        message:
          err instanceof Error
            ? err.message
            : "Network error while submitting exam.",
      },
    };
  }
}

export async function controlSessionApi<
  T = GameSessionRecord | { readonly removedParticipantId: string },
>(
  sessionId: string,
  payload: SessionControlPayload
): Promise<ServiceResult<T>> {
  try {
    const response = await fetchWithTransientRetry(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/control`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      },
      0
    );
    return parseJsonEnvelope<T>(
      response,
      "Unable to update session state. Please try again."
    );
  } catch (err) {
    return {
      success: false,
      error: {
        code: "NETWORK_ERROR",
        message:
          err instanceof Error
            ? err.message
            : "Network error while controlling session.",
      },
    };
  }
}

export interface DebouncedSingleflightSync {
  readonly trigger: (immediate?: boolean) => void;
  readonly cancel: () => void;
}

/**
 * Coalesces bursts of Realtime events and polls so at most one snapshot fetch
 * runs at a time, and at most one trailing fetch is queued if events arrive
 * while a request is already in flight.
 */
export function createDebouncedSingleflightSync(
  fn: () => Promise<void>,
  debounceMs = 200
): DebouncedSingleflightSync {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let queued = false;
  let cancelled = false;

  const run = async () => {
    if (cancelled) return;
    if (inFlight) {
      queued = true;
      return;
    }

    inFlight = true;
    try {
      await fn();
    } finally {
      inFlight = false;
      if (queued && !cancelled) {
        queued = false;
        timer = setTimeout(() => {
          timer = null;
          void run();
        }, Math.max(50, Math.floor(debounceMs / 2)));
      }
    }
  };

  return {
    trigger(immediate = false) {
      if (cancelled) return;
      if (immediate) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        void run();
        return;
      }

      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, debounceMs);
    },
    cancel() {
      cancelled = true;
      queued = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
