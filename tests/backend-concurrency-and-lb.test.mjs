import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { GET as healthGet } from "@/app/api/v1/health/route";
import { GET as snapshotGet } from "@/app/api/v1/sessions/[sessionId]/snapshot/route";
import { POST as joinPost } from "@/app/api/v1/sessions/join/route";
import { RoundRobinLoadBalancer } from "@/lib/backend/load-balancer";
import {
  KeyedMutex,
  SingleflightCoalescer,
  VersionedTtlCache,
  withConcurrencyRetry,
} from "@/lib/backend/synchronization";
import {
  advanceToNextQuestion,
  updateLiveQuestionPhase,
} from "@/lib/services/game-session.service";
import { registerStudentParticipantSession } from "@/lib/services/student-session.service";
import {
  getSupabasePoolSize,
  getSupabaseReadReplicaUrls,
} from "@/lib/supabase/env";
import { shouldValidateSupabaseAuthSession } from "@/lib/supabase/middleware";

const ROOT_DIR = process.cwd();
const PHASE8_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261103000500_phase8_concurrency_sync_and_performance.sql"
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("Phase 8 — Round-Robin Load Balancer, Synchronization & Concurrency", () => {
  it("1. RoundRobinLoadBalancer distributes reads across primary+replicas and writes strictly to primary", () => {
    const lb = new RoundRobinLoadBalancer([
      { id: "p1", role: "primary", url: "https://primary-1.example.com", client: "p1" },
      { id: "p2", role: "primary", url: "https://primary-2.example.com", client: "p2" },
      { id: "r1", role: "replica", url: "https://replica-1.example.com", client: "r1" },
      { id: "r2", role: "replica", url: "https://replica-2.example.com", client: "r2" },
    ]);

    const readOrder = Array.from({ length: 8 }, () => lb.selectNode("read").id);
    assert.deepEqual(readOrder, [
      "p1",
      "p2",
      "r1",
      "r2",
      "p1",
      "p2",
      "r1",
      "r2",
    ]);

    const writeOrder = Array.from({ length: 6 }, () => lb.selectNode("write").id);
    assert.deepEqual(writeOrder, ["p1", "p2", "p1", "p2", "p1", "p2"]);
  });

  it("2. RoundRobinLoadBalancer circuit breaker trips on transient failures, fails over, and recovers after cooldown", async () => {
    let clock = 1_000;
    const lb = new RoundRobinLoadBalancer(
      [
        { id: "p1", role: "primary", url: "https://p1.example.com", client: "p1" },
        { id: "p2", role: "primary", url: "https://p2.example.com", client: "p2" },
      ],
      {
        failureThreshold: 2,
        cooldownMs: 5_000,
        now: () => clock,
      }
    );

    let p1Failing = true;
    const op = async (node) => {
      if (node.id === "p1" && p1Failing) {
        const err = new Error("503 Service Unavailable");
        err.status = 503;
        throw err;
      }
      return `served-by:${node.id}`;
    };

    // Fail p1 twice -> circuit opens
    const res1 = await lb.execute("write", op, { retries: 1 });
    assert.equal(res1, "served-by:p2");
    const res2 = await lb.execute("write", op, { retries: 1 });
    assert.equal(res2, "served-by:p2");

    let health = lb.getHealthSnapshot();
    const p1Before = health.nodes.find((n) => n.id === "p1");
    assert.equal(p1Before.circuitOpen, true);
    assert.equal(health.healthyNodes, 1);

    // While circuit is open, requests route straight to p2 without touching p1
    const res3 = await lb.execute("write", op, { retries: 0 });
    assert.equal(res3, "served-by:p2");

    // Recover p1 and advance clock past cooldown
    p1Failing = false;
    clock += 6_000;

    const res4 = await lb.execute("write", op, { retries: 0 });
    assert.equal(res4, "served-by:p1");

    health = lb.getHealthSnapshot();
    const p1After = health.nodes.find((n) => n.id === "p1");
    assert.equal(p1After.circuitOpen, false);
    assert.equal(p1After.healthy, true);
    assert.equal(p1After.consecutiveFailures, 0);
  });

  it("3. KeyedMutex serializes concurrent updates on same key and runs distinct keys in parallel", async () => {
    const mutex = new KeyedMutex();
    let sharedCounter = 0;

    // 15 concurrent read-modify-write ops on same key -> zero lost updates
    await Promise.all(
      Array.from({ length: 15 }, () =>
        mutex.runExclusive("same-key", async () => {
          const snapshot = sharedCounter;
          await sleep(5);
          sharedCounter = snapshot + 1;
        })
      )
    );
    assert.equal(sharedCounter, 15);
    assert.equal(mutex.stats().activeLocks, 0);
    assert.ok(mutex.stats().totalWaited >= 14);

    // Distinct keys execute concurrently
    let inFlight = 0;
    let peakConcurrency = 0;
    await Promise.all(
      ["k1", "k2", "k3", "k4"].map((key) =>
        mutex.runExclusive(key, async () => {
          inFlight += 1;
          peakConcurrency = Math.max(peakConcurrency, inFlight);
          await sleep(25);
          inFlight -= 1;
        })
      )
    );
    assert.ok(peakConcurrency >= 2);
    assert.equal(mutex.stats().activeLocks, 0);
  });

  it("4. SingleflightCoalescer executes loader exactly once for 50 concurrent calls", async () => {
    const sf = new SingleflightCoalescer();
    let executions = 0;

    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        sf.do("projector:sess-1", async () => {
          executions += 1;
          await sleep(30);
          return { ok: true, count: executions };
        })
      )
    );

    assert.equal(executions, 1);
    assert.equal(results.length, 50);
    assert.ok(results.every((r) => r.ok && r.count === 1));
    assert.equal(sf.stats().coalescedCount, 49);
    assert.equal(sf.stats().inFlightKeys, 0);
  });

  it("5. VersionedTtlCache supports hits, expiry, and prefix invalidation", async () => {
    const cache = new VersionedTtlCache(3);
    cache.set("projector:s1", { a: 1 }, 60);
    cache.set("student:s1:p1", { a: 2 }, 60);
    cache.set("student:s1:p2", { a: 3 }, 60);

    assert.deepEqual(cache.get("projector:s1")?.value, { a: 1 });
    assert.equal(cache.invalidatePrefix("student:s1:"), 2);
    assert.equal(cache.get("student:s1:p1"), null);

    // Wait for TTL expiration
    await sleep(75);
    assert.equal(cache.get("projector:s1"), null);
  });

  it("6. withConcurrencyRetry retries transient PostgreSQL 40001 and 40P01 errors", async () => {
    let attempts = 0;
    const result = await withConcurrencyRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) throw { code: "40001", message: "could not serialize access" };
        if (attempts === 2) throw { code: "40P01", message: "deadlock detected" };
        return "committed";
      },
      { maxAttempts: 4, baseDelayMs: 5, maxDelayMs: 20 }
    );
    assert.equal(result, "committed");
    assert.equal(attempts, 3);
  });

  it("7. Concurrent student joins: 12 simultaneous joins with 4 colliding nicknames yield 1 winner + 3 DUPLICATE_NICKNAME", async () => {
    const participants = new Map(); // lowerNickname -> row
    let seq = 0;

    const mockSupabase = {
      async rpc(fnName, args) {
        if (fnName === "register_student_participant") {
          await sleep(10 + Math.floor(Math.random() * 15));
          const key = args.p_nickname.trim().toLowerCase();
          if (participants.has(key)) {
            return {
              data: null,
              error: {
                code: "23505",
                message: "Nickname is already taken in this game session.",
              },
            };
          }
          seq += 1;
          const row = {
            participant_id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
            session_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            game_pin: args.p_game_pin,
            nickname: args.p_nickname,
            joined_at: new Date().toISOString(),
          };
          participants.set(key, row);
          return { data: [row], error: null };
        }
        return { data: null, error: { message: "Unexpected RPC" } };
      },
    };

    const nicknames = [
      "Student1",
      "Student2",
      "Student3",
      "Student4",
      "Student5",
      "Student6",
      "Student7",
      "Student8",
      "Racer",
      "racer",
      "RACER",
      "Racer",
    ];

    const results = await Promise.all(
      nicknames.map((nickname) => {
        const jar = new Map();
        return registerStudentParticipantSession(
          { gamePin: "777888", nickname },
          {
            isConfigured: () => true,
            getSupabaseClient: async () => mockSupabase,
            getCookieStore: async () => ({
              get: (k) => (jar.has(k) ? { value: jar.get(k) } : undefined),
              set: (k, v) => jar.set(k, v),
              delete: (k) => jar.delete(k),
            }),
          }
        );
      })
    );

    const successes = results.filter((r) => r.success);
    const duplicates = results.filter(
      (r) => !r.success && r.error.code === "DUPLICATE_NICKNAME"
    );

    assert.equal(successes.length, 9);
    assert.equal(duplicates.length, 3);
  });

  it("8. Concurrent teacher controls: double-click advance never skips a question and double-close is idempotent", async () => {
    const TEACHER_ID = "11111111-1111-4111-8111-111111111111";
    const SESSION_ID = "22222222-2222-4222-8222-222222222222";
    const QUIZ_ID = "33333333-3333-4333-8333-333333333333";

    const session = {
      id: SESSION_ID,
      quiz_id: QUIZ_ID,
      classroom_id: null,
      host_teacher_id: TEACHER_ID,
      game_pin: "123456",
      session_type: "live_competition",
      mode: "individual",
      status: "active",
      question_phase: "question_open",
      current_question_index: 0,
      question_time_limit_override_seconds: null,
      speed_bonus_enabled: true,
      exam_duration_seconds: 1800,
      question_started_at: new Date().toISOString(),
      question_deadline_at: new Date(Date.now() + 20_000).toISOString(),
      exam_deadline_at: null,
      allow_late_join: true,
      started_at: new Date().toISOString(),
      ended_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const questions = [0, 1, 2].map((idx) => ({
      id: `44444444-4444-4444-8444-00000000000${idx}`,
      order_index: idx,
      time_limit_seconds: 20,
    }));

    const supabase = {
      auth: {
        async getUser() {
          return {
            data: { user: { id: TEACHER_ID, user_metadata: { role: "teacher" } } },
            error: null,
          };
        },
      },
      from(table) {
        const filters = [];
        let patch = null;
        const b = {
          select() { return b; },
          update(p) { patch = p; return b; },
          eq(c, v) { filters.push((r) => r[c] === v); return b; },
          order() { return b; },
          async maybeSingle() {
            await sleep(8);
            const ok = filters.every((fn) => fn(session));
            return { data: ok ? { ...session } : null, error: null };
          },
          async single() {
            await sleep(8);
            const ok = filters.every((fn) => fn(session));
            if (!ok) return { data: null, error: { message: "Conflict" } };
            if (patch) Object.assign(session, patch);
            return { data: { ...session }, error: null };
          },
          then(resolve, reject) {
            if (table === "questions") {
              return Promise.resolve({ data: questions, error: null }).then(
                resolve,
                reject
              );
            }
            return Promise.resolve({ data: [], error: null }).then(
              resolve,
              reject
            );
          },
        };
        return b;
      },
    };

    const deps = {
      isConfigured: () => true,
      getSupabaseClient: async () => supabase,
    };

    // Simultaneous auto-close timer + manual close click -> both succeed idempotently
    const [closeA, closeB] = await Promise.all([
      updateLiveQuestionPhase(SESSION_ID, "question_closed", deps, {
        expectedQuestionIndex: 0,
      }),
      updateLiveQuestionPhase(SESSION_ID, "question_closed", deps, {
        expectedQuestionIndex: 0,
      }),
    ]);
    assert.equal(closeA.success, true);
    assert.equal(closeB.success, true);
    assert.equal(session.question_phase, "question_closed");

    // Simultaneous double-click Next Question -> advances from 0 -> 1 exactly ONCE
    const [advA, advB] = await Promise.all([
      advanceToNextQuestion(SESSION_ID, deps, { expectedQuestionIndex: 0 }),
      advanceToNextQuestion(SESSION_ID, deps, { expectedQuestionIndex: 0 }),
    ]);
    const advSuccesses = [advA, advB].filter((r) => r.success);
    const advConflicts = [advA, advB].filter(
      (r) => !r.success && r.error.code === "STALE_STATE_CONFLICT"
    );
    assert.equal(advSuccesses.length, 1);
    assert.equal(advConflicts.length, 1);
    assert.equal(session.current_question_index, 1);
  });

  it("9. Middleware fast-path skips Auth JWT verification for student/API/cookie-less public routes", () => {
    assert.equal(shouldValidateSupabaseAuthSession("/api/v1/health", []), false);
    assert.equal(
      shouldValidateSupabaseAuthSession("/api/v1/sessions/join", ["sb-abc-auth"]),
      false
    );
    assert.equal(shouldValidateSupabaseAuthSession("/join", ["sb-abc-auth"]), false);
    assert.equal(
      shouldValidateSupabaseAuthSession("/play/123", ["sb-abc-auth"]),
      false
    );
    assert.equal(
      shouldValidateSupabaseAuthSession("/projector/123", ["sb-abc-auth"]),
      false
    );
    assert.equal(shouldValidateSupabaseAuthSession("/", []), false);
    assert.equal(shouldValidateSupabaseAuthSession("/login", []), false);

    // Must validate when sb-* cookie exists on /login or on any protected teacher route
    assert.equal(
      shouldValidateSupabaseAuthSession("/login", ["sb-proj-auth-token"]),
      true
    );
    assert.equal(shouldValidateSupabaseAuthSession("/dashboard", []), true);
    assert.equal(
      shouldValidateSupabaseAuthSession("/dashboard/sessions", []),
      true
    );
  });

  it("10. Environment helpers parse read replicas and clamp pool size safely", () => {
    const prevReplicas = process.env.SUPABASE_READ_REPLICA_URLS;
    const prevPool = process.env.SUPABASE_CLIENT_POOL_SIZE;
    try {
      process.env.SUPABASE_READ_REPLICA_URLS =
        "https://rep1.supabase.co/, not-a-url, https://rep2.supabase.co, https://rep1.supabase.co";
      assert.deepEqual(getSupabaseReadReplicaUrls(), [
        "https://rep1.supabase.co",
        "https://rep2.supabase.co",
      ]);

      process.env.SUPABASE_CLIENT_POOL_SIZE = "99";
      assert.equal(getSupabasePoolSize(), 16);
      process.env.SUPABASE_CLIENT_POOL_SIZE = "0";
      assert.equal(getSupabasePoolSize(), 1);
      process.env.SUPABASE_CLIENT_POOL_SIZE = "invalid";
      assert.equal(getSupabasePoolSize(), 4);
    } finally {
      if (prevReplicas === undefined) delete process.env.SUPABASE_READ_REPLICA_URLS;
      else process.env.SUPABASE_READ_REPLICA_URLS = prevReplicas;
      if (prevPool === undefined) delete process.env.SUPABASE_CLIENT_POOL_SIZE;
      else process.env.SUPABASE_CLIENT_POOL_SIZE = prevPool;
    }
  });

  it("11. REST API Route Handlers respond with proper status codes and telemetry", async () => {
    const healthRes = await healthGet();
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, "ok");
    assert.equal(healthJson.loadBalancer.strategy, "round-robin");
    assert.ok(healthJson.synchronization.mutex);
    assert.ok(healthJson.synchronization.singleflight);
    assert.ok(healthJson.synchronization.cache);

    const badJoinRes = await joinPost(
      new Request("http://localhost:3000/api/v1/sessions/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gamePin: "123", nickname: "A" }),
      })
    );
    assert.equal(badJoinRes.status, 400);

    const badViewRes = await snapshotGet(
      new Request(
        "http://localhost:3000/api/v1/sessions/11111111-1111-4111-8111-111111111111/snapshot?view=invalid"
      ),
      { params: Promise.resolve({ sessionId: "11111111-1111-4111-8111-111111111111" }) }
    );
    assert.equal(badViewRes.status, 400);
  });

  it("12. Phase 8 SQL migration contains advisory lock, state_version, atomic exam finalizer, and indexes", () => {
    const sql = fs.readFileSync(PHASE8_MIGRATION_PATH, "utf8");
    assert.match(sql, /add\s+column\s+if\s+not\s+exists\s+state_version\s+bigint/i);
    assert.match(sql, /pg_advisory_xact_lock/i);
    assert.match(sql, /interval\s+'45\s+seconds'/i);
    assert.match(sql, /function\s+public\.finalize_exam_session_participants/i);
    assert.match(sql, /idx_answers_session_question_option/i);
    assert.match(sql, /idx_game_participants_session_connected/i);
    assert.match(sql, /idx_game_sessions_pin_active_lookup/i);
    assert.match(sql, /notify\s+pgrst,\s*'reload\s+schema'/i);
  });
});
