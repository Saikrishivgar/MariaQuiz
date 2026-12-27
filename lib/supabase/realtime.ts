import type { RealtimeChannel } from "@supabase/supabase-js";

import type { createClient } from "@/lib/supabase/client";
import type {
  GameSessionStateBroadcast,
  LeaderboardEntry,
  RealtimeParticipantPresence,
} from "@/types";

export type BrowserSupabaseClient = ReturnType<typeof createClient>;

/**
 * Deterministic Supabase Realtime channel topic for a multiplayer game session.
 */
export function getGameSessionChannelName(sessionId: string): string {
  return `mariaquiz:session:${sessionId}`;
}

export const REALTIME_EVENTS = {
  SESSION_STATE_CHANGE: "session:state_change",
  PARTICIPANT_JOINED: "participant:joined",
  PARTICIPANT_LEFT: "participant:left",
  PARTICIPANT_ANSWERED: "participant:answered",
  LEADERBOARD_UPDATED: "leaderboard:updated",
} as const;

export interface GameSessionRealtimeHandlers {
  readonly onSessionStateChange?: (payload: GameSessionStateBroadcast) => void;
  readonly onParticipantsSync?: (
    participants: readonly RealtimeParticipantPresence[]
  ) => void;
  readonly onParticipantJoined?: (
    participant: RealtimeParticipantPresence
  ) => void;
  readonly onParticipantLeft?: (
    participant: RealtimeParticipantPresence
  ) => void;
  readonly onLeaderboardUpdated?: (
    leaderboard: readonly LeaderboardEntry[]
  ) => void;
  readonly onDatabaseSyncRequested?: (reason: string) => void;
}

export interface GameSessionChannelOptions {
  readonly role?: "student" | "projector" | "teacher";
  readonly onConnectionStateChange?: (connected: boolean) => void;
}

/**
 * Configures a Supabase Realtime channel for a multiplayer MariaQuiz game session.
 * Role-aware subscription eliminates O(N^2) DB/Realtime feedback storms:
 * - `"student"`: subscribes only to `broadcast` (`state_change`, `leaderboard`)
 *   and `postgres_changes` on `game_sessions` (`id=eq.${sessionId}`). Does NOT
 *   subscribe to `game_participants` updates or re-fetch on other students' events.
 * - `"teacher"` / `"projector"`: additionally listens to `presence`,
 *   `broadcast:participant_answered`, and `game_participants` INSERT/DELETE only
 *   (ignoring heartbeat `UPDATE` churn).
 */
export function createGameSessionChannel(
  supabase: BrowserSupabaseClient,
  sessionId: string,
  handlers: GameSessionRealtimeHandlers,
  presenceKey?: string,
  options: GameSessionChannelOptions = {}
): RealtimeChannel {
  const role = options.role ?? "projector";
  const isStudent = role === "student";
  const channelName = getGameSessionChannelName(sessionId);

  const channel = supabase.channel(channelName, {
    config: {
      presence: {
        key: presenceKey ?? "observer",
      },
      broadcast: {
        self: true,
      },
    },
  });

  // 1. Presence: Teacher & Projector monitor active student roster without DB read storms
  if (!isStudent) {
    channel.on("presence", { event: "sync" }, () => {
      if (!handlers.onParticipantsSync) return;

      const presenceState =
        channel.presenceState<RealtimeParticipantPresence>();
      const activeParticipants: RealtimeParticipantPresence[] = [];

      for (const entries of Object.values(presenceState)) {
        for (const entry of entries) {
          if (entry.participantId && entry.nickname) {
            activeParticipants.push({
              participantId: entry.participantId,
              nickname: entry.nickname,
              joinedAt: entry.joinedAt,
              isConnected: true,
            });
          }
        }
      }

      handlers.onParticipantsSync(activeParticipants);
    });

    channel.on("presence", { event: "join" }, ({ newPresences }) => {
      for (const entry of newPresences) {
        const candidate =
          entry as unknown as Partial<RealtimeParticipantPresence>;
        if (
          candidate.participantId &&
          candidate.nickname &&
          candidate.joinedAt
        ) {
          handlers.onParticipantJoined?.({
            participantId: candidate.participantId,
            nickname: candidate.nickname,
            joinedAt: candidate.joinedAt,
            isConnected: true,
          });
        }
      }
      // Do NOT trigger a DB snapshot fetch on every presence join event;
      // postgres_changes INSERT handles authoritative roster sync cleanly.
    });

    channel.on("presence", { event: "leave" }, ({ leftPresences }) => {
      for (const entry of leftPresences) {
        const candidate =
          entry as unknown as Partial<RealtimeParticipantPresence>;
        if (
          candidate.participantId &&
          candidate.nickname &&
          candidate.joinedAt
        ) {
          handlers.onParticipantLeft?.({
            participantId: candidate.participantId,
            nickname: candidate.nickname,
            joinedAt: candidate.joinedAt,
            isConnected: false,
          });
        }
      }
    });
  }

  // 2. Broadcast: Low-latency game state transitions & leaderboard updates
  channel.on(
    "broadcast",
    { event: REALTIME_EVENTS.SESSION_STATE_CHANGE },
    ({ payload }) => {
      if (handlers.onSessionStateChange && payload) {
        handlers.onSessionStateChange(payload as GameSessionStateBroadcast);
      }
      handlers.onDatabaseSyncRequested?.("broadcast:state_change");
    }
  );

  // Only teacher/projector need live answer count refreshes when students answer
  if (!isStudent) {
    channel.on(
      "broadcast",
      { event: REALTIME_EVENTS.PARTICIPANT_ANSWERED },
      () => {
        handlers.onDatabaseSyncRequested?.("broadcast:participant_answered");
      }
    );
  }

  channel.on(
    "broadcast",
    { event: REALTIME_EVENTS.LEADERBOARD_UPDATED },
    ({ payload }) => {
      if (
        handlers.onLeaderboardUpdated &&
        payload &&
        Array.isArray(payload.entries)
      ) {
        handlers.onLeaderboardUpdated(
          payload.entries as readonly LeaderboardEntry[]
        );
      }
      handlers.onDatabaseSyncRequested?.("broadcast:leaderboard_updated");
    }
  );

  // 3. Postgres Changes: Authoritative server-state synchronization
  channel.on(
    "postgres_changes",
    {
      event: "*",
      schema: "public",
      table: "game_sessions",
      filter: `id=eq.${sessionId}`,
    },
    () => {
      handlers.onDatabaseSyncRequested?.("postgres:game_sessions");
    }
  );

  // Only teacher/projector listen to participant INSERT/DELETE (never UPDATE heartbeat churn)
  if (!isStudent) {
    channel.on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "game_participants",
        filter: `session_id=eq.${sessionId}`,
      },
      () => {
        handlers.onDatabaseSyncRequested?.("postgres:game_participants:insert");
      }
    );

    channel.on(
      "postgres_changes",
      {
        event: "DELETE",
        schema: "public",
        table: "game_participants",
        filter: `session_id=eq.${sessionId}`,
      },
      () => {
        handlers.onDatabaseSyncRequested?.("postgres:game_participants:delete");
      }
    );
  }

  return channel;
}

/**
 * Computes remaining countdown seconds using the authoritative server deadline
 * and an optional server/client clock offset so all screens stay synchronized.
 */
export function computeRemainingSeconds(
  deadlineIso: string | null,
  clockOffsetMs = 0
): number {
  if (!deadlineIso) return 0;
  const deadlineMs = Date.parse(deadlineIso);
  if (Number.isNaN(deadlineMs)) return 0;
  const adjustedNow = Date.now() + clockOffsetMs;
  return Math.max(0, Math.ceil((deadlineMs - adjustedNow) / 1000));
}
