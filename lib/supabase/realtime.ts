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

/**
 * Configures a Supabase Realtime channel for a multiplayer MariaQuiz game session.
 * Supports:
 * 1. Live Presence synchronization (students joining, connected status, leaving).
 * 2. Broadcast events for low-latency question state transitions and leaderboard updates.
 * 3. PostgreSQL Changes (`postgres_changes`) on `game_sessions` and `game_participants`
 *    for authoritative database synchronization across teacher, student, and projector screens.
 */
export function createGameSessionChannel(
  supabase: BrowserSupabaseClient,
  sessionId: string,
  handlers: GameSessionRealtimeHandlers,
  presenceKey?: string
): RealtimeChannel {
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

  // 1. Presence: Synchronize active student participants in the game lobby/session
  channel.on("presence", { event: "sync" }, () => {
    if (!handlers.onParticipantsSync) return;

    const presenceState = channel.presenceState<RealtimeParticipantPresence>();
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
      const candidate = entry as unknown as Partial<RealtimeParticipantPresence>;
      if (candidate.participantId && candidate.nickname && candidate.joinedAt) {
        handlers.onParticipantJoined?.({
          participantId: candidate.participantId,
          nickname: candidate.nickname,
          joinedAt: candidate.joinedAt,
          isConnected: true,
        });
      }
    }
    handlers.onDatabaseSyncRequested?.("presence:join");
  });

  channel.on("presence", { event: "leave" }, ({ leftPresences }) => {
    for (const entry of leftPresences) {
      const candidate = entry as unknown as Partial<RealtimeParticipantPresence>;
      if (candidate.participantId && candidate.nickname && candidate.joinedAt) {
        handlers.onParticipantLeft?.({
          participantId: candidate.participantId,
          nickname: candidate.nickname,
          joinedAt: candidate.joinedAt,
          isConnected: false,
        });
      }
    }
  });

  // 2. Broadcast: Live game state transitions & leaderboard updates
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

  channel.on(
    "broadcast",
    { event: REALTIME_EVENTS.PARTICIPANT_ANSWERED },
    () => {
      handlers.onDatabaseSyncRequested?.("broadcast:participant_answered");
    }
  );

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

  channel.on(
    "postgres_changes",
    {
      event: "*",
      schema: "public",
      table: "game_participants",
      filter: `session_id=eq.${sessionId}`,
    },
    () => {
      handlers.onDatabaseSyncRequested?.("postgres:game_participants");
    }
  );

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
