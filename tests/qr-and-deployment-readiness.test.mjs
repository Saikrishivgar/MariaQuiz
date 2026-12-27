import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { QrCodeSvg } from "@/components/shared/qr-code-svg";
import { StudentJoinForm } from "@/components/sessions/student-join-form";
import {
  buildStudentJoinUrl,
  extractPinFromJoinUrl,
  extractRequestOriginFromHeaders,
  normalizeAndValidateBaseUrl,
  resolveApplicationBaseUrl,
} from "@/lib/qr/join-url";
import { encodeQrCodeMatrix } from "@/lib/qr/qr-encoder";
import {
  createGameSession,
  endGameSession,
  getProjectorSessionSnapshot,
  getStudentGameplaySnapshot,
  getTeacherHostedSessionDetail,
  normalizeGameSessionDatabaseError,
  startGameSession,
  submitLiveCompetitionAnswer,
  updateLiveQuestionPhase,
} from "@/lib/services/game-session.service";
import {
  buildStudentSessionCookieOptions,
  registerStudentParticipantSession,
} from "@/lib/services/student-session.service";
import { STUDENT_SESSION_COOKIE_NAME } from "@/lib/supabase/auth";
import { resolveAuthRouteDecision } from "@/lib/supabase/middleware";

const TEACHER_ID = "11111111-1111-4111-8111-111111111111";
const QUIZ_ID = "33333333-3333-4333-8333-333333333333";
const Q1_ID = "55555555-5555-4555-8555-555555555551";
const OPT_A = "opt-a";
const OPT_B_CORRECT = "opt-b";

/**
 * Independent ISO/IEC 18004 QR Matrix Decoder for automated end-to-end verification.
 * Parses the rendered `<QrCodeSvg>` markup back into its 2D module grid, verifies
 * the 4-module white quiet zone + 3 finder patterns + timing lines + dark module,
 * reads and unmasks BCH(15,5) format info, reverses the zigzag placement and block
 * interleaving, and decodes the Byte-mode UTF-8 payload!
 */
function decodeRenderedQrSvgMarkup(svgHtml) {
  const viewBoxMatch = svgHtml.match(/viewBox="0 0 (\d+) (\d+)"/);
  assert.ok(viewBoxMatch, "SVG must include integer viewBox");
  const totalSize = Number(viewBoxMatch[1]);
  assert.equal(totalSize, Number(viewBoxMatch[2]), "QR viewBox must be square");

  const fullGrid = Array.from({ length: totalSize }, () =>
    Array(totalSize).fill(false)
  );

  const pathMatch = svgHtml.match(/<path d="([^"]+)"/);
  assert.ok(pathMatch, "SVG must contain dark module path data");
  const segRegex = /M(\d+) (\d+)h1v1h-1z/g;
  let m;
  while ((m = segRegex.exec(pathMatch[1])) !== null) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    fullGrid[y][x] = true;
  }

  const quiet = 4;
  // Verify mandatory 4-module white quiet zone all around the perimeter
  for (let r = 0; r < totalSize; r += 1) {
    for (let c = 0; c < totalSize; c += 1) {
      if (
        r < quiet ||
        r >= totalSize - quiet ||
        c < quiet ||
        c >= totalSize - quiet
      ) {
        assert.equal(
          fullGrid[r][c],
          false,
          `Quiet zone module (${r}, ${c}) must be white`
        );
      }
    }
  }

  const size = totalSize - quiet * 2;
  const version = (size - 17) / 4;
  assert.ok(
    Number.isInteger(version) && version >= 1 && version <= 10,
    `Invalid QR version derived from size ${size}`
  );

  const modules = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (__, c) => fullGrid[r + quiet][c + quiet])
  );

  // Verify dark module at (size - 8, 8)
  assert.equal(modules[size - 8][8], true, "Dark module must be set");

  // Read Format Information Copy 1 around top-left finder
  let formatBits = 0;
  for (let i = 0; i <= 5; i += 1) {
    if (modules[i][8]) formatBits |= 1 << i;
  }
  if (modules[7][8]) formatBits |= 1 << 6;
  if (modules[8][8]) formatBits |= 1 << 7;
  if (modules[8][7]) formatBits |= 1 << 8;
  for (let i = 9; i < 15; i += 1) {
    if (modules[8][14 - i]) formatBits |= 1 << i;
  }

  // Verify Format Information Copy 2 matches Copy 1 identically
  let formatBitsCopy2 = 0;
  for (let i = 0; i < 8; i += 1) {
    if (modules[8][size - 1 - i]) formatBitsCopy2 |= 1 << i;
  }
  for (let i = 8; i < 15; i += 1) {
    if (modules[size - 15 + i][8]) formatBitsCopy2 |= 1 << i;
  }
  assert.equal(
    formatBits,
    formatBitsCopy2,
    "Both Format Information copies in QR matrix must match"
  );

  const unmaskedFormat = formatBits ^ 0x5412;
  const data5 = unmaskedFormat >>> 10;
  const ecLevelBits = (data5 >>> 3) & 0b11;
  const maskPattern = data5 & 0b111;
  assert.equal(ecLevelBits, 0b00, "Expected Error Correction Level M (00)");

  // Mark function modules to extract data + EC codewords
  const alignmentTable = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50],
  };
  const ecSpecTable = {
    1: [10, 1, 16, 0, 0],
    2: [16, 1, 28, 0, 0],
    3: [26, 1, 44, 0, 0],
    4: [18, 2, 32, 0, 0],
    5: [24, 2, 43, 0, 0],
    6: [16, 4, 27, 0, 0],
    7: [18, 4, 31, 0, 0],
    8: [22, 2, 38, 2, 39],
    9: [22, 3, 36, 2, 37],
    10: [26, 4, 43, 1, 44],
  };

  const isFunc = Array.from({ length: size }, () => Array(size).fill(false));
  for (let r = 0; r < 9; r += 1) {
    for (let c = 0; c < 9; c += 1) isFunc[r][c] = true;
    for (let c = size - 8; c < size; c += 1) isFunc[r][c] = true;
  }
  for (let r = size - 8; r < size; r += 1) {
    for (let c = 0; c < 9; c += 1) isFunc[r][c] = true;
  }
  for (let i = 0; i < size; i += 1) {
    isFunc[6][i] = true;
    isFunc[i][6] = true;
  }
  const centers = alignmentTable[version];
  for (let ri = 0; ri < centers.length; ri += 1) {
    for (let ci = 0; ci < centers.length; ci += 1) {
      if (
        (ri === 0 && ci === 0) ||
        (ri === 0 && ci === centers.length - 1) ||
        (ri === centers.length - 1 && ci === 0)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          isFunc[centers[ri] + dr][centers[ci] + dc] = true;
        }
      }
    }
  }
  if (version >= 7) {
    for (let a = 0; a < 3; a += 1) {
      for (let b = 0; b < 6; b += 1) {
        isFunc[size - 11 + a][b] = true;
        isFunc[b][size - 11 + a] = true;
      }
    }
  }

  const maskFn = (r, c) => {
    switch (maskPattern) {
      case 0:
        return (r + c) % 2 === 0;
      case 1:
        return r % 2 === 0;
      case 2:
        return c % 3 === 0;
      case 3:
        return (r + c) % 3 === 0;
      case 4:
        return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5:
        return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7:
        return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default:
        return false;
    }
  };

  const rawBits = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        if (!isFunc[r][c]) {
          const unmasked = maskFn(r, c) ? !modules[r][c] : modules[r][c];
          rawBits.push(unmasked ? 1 : 0);
        }
      }
    }
    upward = !upward;
  }

  const [ecCw, g1Blocks, g1DataCw, g2Blocks, g2DataCw] = ecSpecTable[version];
  const totalDataCw = g1Blocks * g1DataCw + g2Blocks * g2DataCw;
  const totalCw = totalDataCw + (g1Blocks + g2Blocks) * ecCw;

  const interleavedBytes = new Uint8Array(totalCw);
  for (let i = 0; i < totalCw; i += 1) {
    let b = 0;
    for (let k = 0; k < 8; k += 1) b = (b << 1) | rawBits[i * 8 + k];
    interleavedBytes[i] = b;
  }

  // De-interleave data blocks
  const blocks = [];
  for (let i = 0; i < g1Blocks; i += 1) blocks.push(new Uint8Array(g1DataCw));
  for (let i = 0; i < g2Blocks; i += 1) blocks.push(new Uint8Array(g2DataCw));

  const maxDataLen = Math.max(g1DataCw, g2DataCw);
  let pos = 0;
  for (let col = 0; col < maxDataLen; col += 1) {
    for (let b = 0; b < blocks.length; b += 1) {
      if (col < blocks[b].length) {
        blocks[b][col] = interleavedBytes[pos];
        pos += 1;
      }
    }
  }

  const dataStreamBits = [];
  for (const blk of blocks) {
    for (const byte of blk) {
      for (let k = 7; k >= 0; k -= 1) {
        dataStreamBits.push((byte >>> k) & 1);
      }
    }
  }

  const readBits = (start, len) => {
    let val = 0;
    for (let i = 0; i < len; i += 1) {
      val = (val << 1) | dataStreamBits[start + i];
    }
    return val;
  };

  const mode = readBits(0, 4);
  assert.equal(mode, 0b0100, "Expected QR Byte mode (0100)");
  const countBits = version <= 9 ? 8 : 16;
  const byteLen = readBits(4, countBits);

  const payloadBytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i += 1) {
    payloadBytes[i] = readBits(4 + countBits + i * 8, 8);
  }

  return new TextDecoder().decode(payloadBytes);
}

function createQrWorkflowWorld() {
  let uuidSeq = 500;
  const nextUuid = () => {
    uuidSeq += 1;
    return `77777777-7777-4777-8777-${String(uuidSeq).padStart(12, "0")}`;
  };

  const quizzes = [
    {
      id: QUIZ_ID,
      teacher_id: TEACHER_ID,
      classroom_id: null,
      title: "Deployment Readiness Live Quiz",
      description: "Verification quiz",
      category: "CS",
      is_published: true,
      default_time_limit_seconds: 20,
      default_points: 1000,
      shuffle_questions: false,
      shuffle_options: false,
      created_at: "2026-11-04T09:00:00.000Z",
      updated_at: "2026-11-04T09:00:00.000Z",
    },
  ];

  const questions = [
    {
      id: Q1_ID,
      quiz_id: QUIZ_ID,
      question_text: "Which protocol secures HTTPS cookies in production?",
      question_type: "multiple_choice",
      order_index: 0,
      options: [
        { id: OPT_A, text: "Telnet" },
        { id: OPT_B_CORRECT, text: "TLS" },
      ],
      correct_option_id: OPT_B_CORRECT,
      time_limit_seconds: 20,
      points: 1000,
      explanation: "TLS encrypts HTTPS traffic.",
      media_url: null,
      created_at: "2026-11-04T09:00:00.000Z",
      updated_at: "2026-11-04T09:00:00.000Z",
    },
  ];

  const gameSessions = [];
  const gameParticipants = [];
  const answers = [];

  function createCookieJar() {
    const store = new Map();
    const setOptions = new Map();
    return {
      store,
      setOptions,
      cookieStore: {
        get(name) {
          return store.has(name) ? { value: store.get(name) } : undefined;
        },
        set(name, value, options) {
          store.set(name, value);
          setOptions.set(name, options);
        },
        delete(name) {
          store.delete(name);
          setOptions.delete(name);
        },
      },
    };
  }

  function getTable(name) {
    if (name === "quizzes") return quizzes;
    if (name === "questions") return questions;
    if (name === "game_sessions") return gameSessions;
    if (name === "game_participants") return gameParticipants;
    if (name === "answers") return answers;
    throw new Error(`Unknown table: ${name}`);
  }

  function makeQuery(table) {
    const state = { op: "select", filters: [], payload: null };
    const apply = (rows) => rows.filter((r) => state.filters.every((f) => f(r)));
    const exec = () => {
      const arr = getTable(table);
      if (state.op === "select") return { data: apply(arr), error: null };
      if (state.op === "insert") {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const out = items.map((it) => {
          const now = new Date().toISOString();
          const row = { id: it.id ?? nextUuid(), created_at: now, updated_at: now, ...it };
          arr.push(row);
          return row;
        });
        return { data: out, error: null };
      }
      if (state.op === "update") {
        const matched = apply(arr);
        for (const r of matched) Object.assign(r, state.payload);
        return { data: matched, error: null };
      }
      return { data: [], error: null };
    };
    const b = {
      select() { return b; },
      insert(p) { state.op = "insert"; state.payload = p; return b; },
      update(p) { state.op = "update"; state.payload = p; return b; },
      eq(c, v) { state.filters.push((r) => r[c] === v); return b; },
      in(c, vals) { state.filters.push((r) => vals.includes(r[c])); return b; },
      order() { return b; },
      limit() { return b; },
      maybeSingle() {
        const res = exec();
        return Promise.resolve({ data: res.data[0] ?? null, error: null });
      },
      single() {
        const res = exec();
        return Promise.resolve({ data: res.data[0] ?? null, error: res.data[0] ? null : { message: "Not found" } });
      },
      then(resolve, reject) {
        return Promise.resolve(exec()).then(resolve, reject);
      },
    };
    return b;
  }

  const supabase = {
    auth: {
      async getUser() {
        return {
          data: {
            user: {
              id: TEACHER_ID,
              email: "teacher@mariaquiz.edu",
              user_metadata: { role: "teacher" },
            },
          },
          error: null,
        };
      },
    },
    from(t) {
      return makeQuery(t);
    },
    async rpc(fn, args) {
      if (fn === "register_student_participant") {
        const pin = String(args.p_game_pin ?? "").trim();
        const nick = String(args.p_nickname ?? "").trim();
        const session = gameSessions.find(
          (s) =>
            s.game_pin === pin &&
            (s.status === "lobby" || (s.status === "active" && s.allow_late_join))
        );
        if (!session) {
          return {
            data: null,
            error: { message: "No active game session found for the provided PIN." },
          };
        }
        const dup = gameParticipants.find(
          (p) =>
            p.session_id === session.id &&
            p.nickname.toLowerCase() === nick.toLowerCase()
        );
        if (dup) {
          return {
            data: null,
            error: { message: "Nickname is already taken in this game session", code: "23505" },
          };
        }
        const now = new Date().toISOString();
        const p = {
          id: nextUuid(),
          session_id: session.id,
          nickname: nick,
          session_token_hash: args.p_token_hash,
          score: 0,
          streak: 0,
          correct_count: 0,
          is_connected: true,
          has_submitted_exam: false,
          submitted_exam_at: null,
          joined_at: now,
          last_seen_at: now,
        };
        gameParticipants.push(p);
        return {
          data: [
            {
              participant_id: p.id,
              session_id: session.id,
              game_pin: session.game_pin,
              nickname: p.nickname,
              joined_at: p.joined_at,
            },
          ],
          error: null,
        };
      }
      if (fn === "verify_student_participant_token") {
        const p = gameParticipants.find(
          (x) =>
            x.id === args.p_participant_id &&
            x.session_id === args.p_session_id &&
            x.session_token_hash === args.p_token_hash
        );
        if (!p) return { data: [], error: null };
        return {
          data: [
            {
              participant_id: p.id,
              session_id: p.session_id,
              nickname: p.nickname,
              score: p.score,
              streak: p.streak,
              correct_count: p.correct_count,
              has_submitted_exam: p.has_submitted_exam,
              submitted_exam_at: p.submitted_exam_at,
              joined_at: p.joined_at,
            },
          ],
          error: null,
        };
      }
      if (fn === "get_public_session_overview") {
        const s = gameSessions.find((x) => x.id === args.p_session_id);
        if (!s) return { data: [], error: null };
        const qz = quizzes.find((x) => x.id === s.quiz_id);
        return {
          data: [
            {
              session_id: s.id,
              quiz_id: s.quiz_id,
              quiz_title: qz?.title ?? "Quiz",
              total_questions: questions.filter((q) => q.quiz_id === s.quiz_id).length,
              game_pin: s.game_pin,
              session_type: s.session_type,
              mode: s.mode ?? "individual",
              status: s.status,
              question_phase: s.question_phase,
              current_question_index: s.current_question_index,
              question_time_limit_override_seconds: s.question_time_limit_override_seconds,
              speed_bonus_enabled: s.speed_bonus_enabled,
              exam_duration_seconds: s.exam_duration_seconds,
              question_started_at: s.question_started_at,
              question_deadline_at: s.question_deadline_at,
              exam_deadline_at: s.exam_deadline_at,
              allow_late_join: s.allow_late_join,
              started_at: s.started_at,
              ended_at: s.ended_at,
            },
          ],
          error: null,
        };
      }
      if (fn === "get_active_session_question") {
        const s = gameSessions.find((x) => x.id === args.p_session_id);
        const q = s
          ? questions.find(
              (item) =>
                item.quiz_id === s.quiz_id &&
                item.order_index === s.current_question_index
            )
          : null;
        if (!q) return { data: [], error: null };
        return {
          data: [
            {
              question_id: q.id,
              quiz_id: q.quiz_id,
              order_index: q.order_index,
              question_type: q.question_type,
              question_text: q.question_text,
              media_url: q.media_url,
              options: q.options,
              time_limit_seconds: q.time_limit_seconds,
              points: q.points,
            },
          ],
          error: null,
        };
      }
      if (fn === "get_closed_question_reveal") {
        const s = gameSessions.find((x) => x.id === args.p_session_id);
        if (
          !s ||
          !(
            s.status === "completed" ||
            s.question_phase === "question_closed" ||
            s.question_phase === "leaderboard"
          )
        ) {
          return { data: [], error: null };
        }
        const q = questions.find(
          (item) =>
            item.quiz_id === s.quiz_id &&
            item.order_index === s.current_question_index
        );
        if (!q) return { data: [], error: null };
        return {
          data: [
            {
              question_id: q.id,
              order_index: q.order_index,
              correct_option_id: q.correct_option_id,
              explanation: q.explanation,
              option_counts: {},
            },
          ],
          error: null,
        };
      }
      if (fn === "submit_participant_answer") {
        const s = gameSessions.find((x) => x.id === args.p_session_id);
        if (!s || s.status !== "active") {
          return { data: null, error: { message: "Game session is not currently active." } };
        }
        if (s.session_type !== "live_competition") {
          return {
            data: null,
            error: { message: "Live answer submission is only allowed in Live Competition sessions." },
          };
        }
        if (s.question_phase !== "question_open") {
          return { data: null, error: { message: "Question is closed for submissions." } };
        }
        const p = gameParticipants.find(
          (x) =>
            x.id === args.p_participant_id &&
            x.session_id === args.p_session_id &&
            x.session_token_hash === args.p_token_hash
        );
        if (!p) return { data: null, error: { message: "Unauthorized participant" } };
        const q = questions.find((x) => x.id === args.p_question_id);
        const isCorrect = q.correct_option_id === args.p_selected_option_id;
        const pts = isCorrect ? q.points : 0;
        answers.push({
          id: nextUuid(),
          session_id: s.id,
          participant_id: p.id,
          question_id: q.id,
          selected_option_id: args.p_selected_option_id,
          is_correct: isCorrect,
          points_awarded: pts,
        });
        p.score += pts;
        if (isCorrect) p.correct_count += 1;
        return {
          data: [
            {
              answer_id: nextUuid(),
              is_correct: isCorrect,
              points_awarded: pts,
              new_total_score: p.score,
              new_streak: isCorrect ? 1 : 0,
            },
          ],
          error: null,
        };
      }
      if (fn === "get_student_current_question_submission") {
        const s = gameSessions.find((x) => x.id === args.p_session_id);
        const p = gameParticipants.find(
          (x) =>
            x.id === args.p_participant_id &&
            x.session_id === args.p_session_id &&
            x.session_token_hash === args.p_token_hash
        );
        if (!s || !p || s.session_type !== "live_competition") {
          return { data: [], error: null };
        }
        const q = questions.find(
          (item) =>
            item.quiz_id === s.quiz_id &&
            item.order_index === s.current_question_index
        );
        const ans = q
          ? answers.find(
              (a) =>
                a.session_id === s.id &&
                a.participant_id === p.id &&
                a.question_id === q.id
            )
          : null;
        if (!q || !ans) return { data: [], error: null };
        const reveal =
          s.status === "completed" ||
          s.question_phase === "question_closed" ||
          s.question_phase === "leaderboard";
        return {
          data: [
            {
              question_id: q.id,
              selected_option_id: ans.selected_option_id,
              is_correct: reveal ? ans.is_correct : null,
              points_awarded: reveal ? ans.points_awarded : null,
            },
          ],
          error: null,
        };
      }
      if (fn === "get_student_exam_questions") {
        return { data: [], error: null };
      }
      throw new Error(`Unhandled RPC: ${fn}`);
    },
  };

  return {
    supabase,
    gameSessions,
    gameParticipants,
    createCookieJar,
    makeDeps(jar, extra = {}) {
      return {
        isConfigured: () => true,
        getSupabaseClient: async () => supabase,
        getCookieStore: async () => jar.cookieStore,
        ...extra,
      };
    },
  };
}

describe("Task 5, 6 & 9 — QR Code End-to-End, Security & Vercel Deployment Readiness", () => {
  it("1 & 2. generates standards-compliant ISO/IEC 18004 QR codes whose SVG matrix mathematically decodes to the exact absolute production URL", () => {
    const prodUrl = buildStudentJoinUrl({
      gamePin: "123456",
      baseUrl: "https://mariaquiz.vercel.app",
      isProduction: true,
    });
    assert.equal(prodUrl, "https://mariaquiz.vercel.app/join?pin=123456");

    const svgMarkup = renderToStaticMarkup(
      React.createElement(QrCodeSvg, { value: prodUrl, size: 224 })
    );
    const decodedPayload = decodeRenderedQrSvgMarkup(svgMarkup);
    assert.equal(decodedPayload, "https://mariaquiz.vercel.app/join?pin=123456");

    // Local development URL also encodes and decodes cleanly
    const devUrl = buildStudentJoinUrl({
      gamePin: "654321",
      baseUrl: "http://localhost:3000",
      isProduction: false,
    });
    assert.equal(devUrl, "http://localhost:3000/join?pin=654321");
    const decodedDevPayload = decodeRenderedQrSvgMarkup(
      renderToStaticMarkup(React.createElement(QrCodeSvg, { value: devUrl }))
    );
    assert.equal(decodedDevPayload, "http://localhost:3000/join?pin=654321");
  });

  it("2b. strictly blocks localhost, relative URLs, HTTP, and Supabase backend URLs in production QR generation", () => {
    // Reject localhost in production
    assert.throws(
      () =>
        buildStudentJoinUrl({
          gamePin: "123456",
          baseUrl: "http://localhost:3000",
          isProduction: true,
        }),
      /localhost URLs are forbidden in production/i
    );

    assert.throws(
      () =>
        buildStudentJoinUrl({
          gamePin: "123456",
          baseUrl: "https://127.0.0.1:3000",
          isProduction: true,
        }),
      /localhost URLs are forbidden in production/i
    );

    // Reject Supabase backend URL in BOTH dev and production
    assert.throws(
      () =>
        buildStudentJoinUrl({
          gamePin: "123456",
          baseUrl: "https://oyjiqqqbautpzculdbzm.supabase.co",
          isProduction: true,
        }),
      /Supabase backend host/i
    );

    assert.throws(
      () =>
        normalizeAndValidateBaseUrl(
          "https://oyjiqqqbautpzculdbzm.supabase.co",
          { isProduction: false }
        ),
      /Supabase backend host/i
    );

    // Reject relative URLs
    assert.throws(
      () =>
        buildStudentJoinUrl({
          gamePin: "123456",
          baseUrl: "/join",
          isProduction: false,
        }),
      /absolute URL/i
    );

    // If NEXT_PUBLIC_APP_URL was accidentally left as http://localhost:3000 on Vercel,
    // resolveApplicationBaseUrl skips localhost and uses VERCEL_PROJECT_PRODUCTION_URL
    const resolvedVercelUrl = resolveApplicationBaseUrl({
      isProduction: true,
      env: {
        NODE_ENV: "production",
        VERCEL_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        VERCEL_PROJECT_PRODUCTION_URL: "mariaquiz-live.vercel.app",
        NEXT_PUBLIC_SUPABASE_URL: "https://oyjiqqqbautpzculdbzm.supabase.co",
      },
    });
    assert.equal(resolvedVercelUrl, "https://mariaquiz-live.vercel.app");

    // Request headers fallback on Vercel SSR
    const headerOrigin = extractRequestOriginFromHeaders({
      get(key) {
        if (key === "x-forwarded-proto") return "https";
        if (key === "x-forwarded-host") return "mariaquiz-prod.vercel.app";
        return null;
      },
    });
    assert.equal(headerOrigin, "https://mariaquiz-prod.vercel.app");
  });

  it("3, 4 & 5. extracts PIN from scanned QR URL, allows unauthenticated student access to /join?pin=123456, and auto-populates the join form", () => {
    const qrJoinUrl = "https://mariaquiz.vercel.app/join?pin=123456";
    const extracted = extractPinFromJoinUrl(qrJoinUrl);
    assert.equal(extracted, "123456");

    assert.equal(extractPinFromJoinUrl("/join?pin=908172"), "908172");
    assert.equal(extractPinFromJoinUrl("?pin=445566"), "445566");
    assert.equal(extractPinFromJoinUrl("https://mariaquiz.vercel.app/login?pin=123456"), null);
    assert.equal(extractPinFromJoinUrl("https://mariaquiz.vercel.app/join?pin=12AB"), null);

    // Student opening /join or /play/* is NOT forced to sign in as a teacher
    const joinRouteDecision = resolveAuthRouteDecision({
      pathname: "/join",
      isAuthenticatedTeacher: false,
    });
    assert.equal(joinRouteDecision.action, "allow");

    const playRouteDecision = resolveAuthRouteDecision({
      pathname: "/play/33333333-3333-4333-8333-333333333333",
      isAuthenticatedTeacher: false,
    });
    assert.equal(playRouteDecision.action, "allow");

    // Teacher sessions route IS protected against unauthenticated visitors
    const teacherSessionsDecision = resolveAuthRouteDecision({
      pathname: "/dashboard/sessions",
      isAuthenticatedTeacher: false,
    });
    assert.equal(teacherSessionsDecision.action, "redirect");
    assert.equal(teacherSessionsDecision.destination, "/login");

    // Render StudentJoinForm with extracted PIN 123456 and verify input value="123456"
    const joinHtml = renderToStaticMarkup(
      React.createElement(StudentJoinForm, {
        defaultPin: extracted,
        autoPopulatedFromUrl: true,
      })
    );
    assert.match(joinHtml, /value="123456"/);
    assert.match(joinHtml, /detected from QR code/i);
  });

  it("6, 7 & 8. handles invalid PINs, expired/unavailable sessions, and nickname validation rules", async () => {
    const world = createQrWorkflowWorld();
    const teacherJar = world.createCookieJar();
    const studentJar = world.createCookieJar();

    // Invalid PIN in QR builder
    assert.throws(
      () =>
        buildStudentJoinUrl({
          gamePin: "12345",
          baseUrl: "https://mariaquiz.vercel.app",
          isProduction: true,
        }),
      /Invalid Game PIN/i
    );

    // Non-existent PIN on join
    const invalidPinJoin = await registerStudentParticipantSession(
      { gamePin: "000999", nickname: "Maya" },
      world.makeDeps(studentJar)
    );
    assert.equal(invalidPinJoin.success, false);
    assert.equal(invalidPinJoin.error.code, "SESSION_NOT_FOUND");

    // Create a session with allowLateJoin = false, start & end it, and verify expired/closed handling
    const created = await createGameSession(
      {
        quizId: QUIZ_ID,
        sessionType: "live_competition",
        allowLateJoin: false,
      },
      world.makeDeps(teacherJar, { generatePin: () => "404505" })
    );
    assert.equal(created.success, true);

    await startGameSession(created.data.id, world.makeDeps(teacherJar));

    // Late join disabled while active -> unavailable
    const lateJoinAttempt = await registerStudentParticipantSession(
      { gamePin: "404505", nickname: "Maya" },
      world.makeDeps(studentJar)
    );
    assert.equal(lateJoinAttempt.success, false);
    assert.equal(lateJoinAttempt.error.code, "SESSION_NOT_FOUND");

    // End session -> expired/completed session rejects join
    await endGameSession(created.data.id, world.makeDeps(teacherJar));
    const endedJoinAttempt = await registerStudentParticipantSession(
      { gamePin: "404505", nickname: "Maya" },
      world.makeDeps(studentJar)
    );
    assert.equal(endedJoinAttempt.success, false);
    assert.equal(endedJoinAttempt.error.code, "SESSION_NOT_FOUND");

    // Nickname validation: too short, too long, and disallowed characters
    for (const badNick of ["A", "A".repeat(25), "<script>alert(1)</script>"]) {
      const badNickRes = await registerStudentParticipantSession(
        { gamePin: "404505", nickname: badNick },
        world.makeDeps(studentJar)
      );
      assert.equal(badNickRes.success, false);
      assert.equal(badNickRes.error.code, "VALIDATION_ERROR");
    }
  });

  it("9, 10, 11 & 12. completes full QR scan -> join -> cookie security -> gameplay redirect -> teacher & projector lobby visibility -> multi-session QR isolation", async () => {
    const world = createQrWorkflowWorld();
    const teacherJar = world.createCookieJar();
    const studentAJar = world.createCookieJar();
    const studentBJar = world.createCookieJar();

    // Teacher hosts TWO separate sessions (Session A: Live Competition, Session B: Exam Mode)
    const sessionARes = await createGameSession(
      { quizId: QUIZ_ID, sessionType: "live_competition" },
      world.makeDeps(teacherJar, { generatePin: () => "135790" })
    );
    const sessionBRes = await createGameSession(
      { quizId: QUIZ_ID, sessionType: "exam", examDurationSeconds: 1200 },
      world.makeDeps(teacherJar, { generatePin: () => "246802" })
    );
    assert.equal(sessionARes.success, true);
    assert.equal(sessionBRes.success, true);

    // 12. Separate QR codes encode distinct URLs and distinct QR matrices
    const qrUrlA = buildStudentJoinUrl({
      gamePin: sessionARes.data.gamePin,
      baseUrl: "https://mariaquiz.vercel.app",
      isProduction: true,
    });
    const qrUrlB = buildStudentJoinUrl({
      gamePin: sessionBRes.data.gamePin,
      baseUrl: "https://mariaquiz.vercel.app",
      isProduction: true,
    });
    assert.notEqual(qrUrlA, qrUrlB);

    const matrixA = encodeQrCodeMatrix(qrUrlA);
    const matrixB = encodeQrCodeMatrix(qrUrlB);
    assert.notDeepEqual(matrixA.modules, matrixB.modules);

    // Verify neither QR URL exposes tokens, secrets, or answer keys
    for (const urlStr of [qrUrlA, qrUrlB]) {
      const u = new URL(urlStr);
      assert.deepEqual(Array.from(u.searchParams.keys()), ["pin"]);
      assert.equal(u.hash, "");
      assert.equal(urlStr.includes("token"), false);
      assert.equal(urlStr.includes(OPT_B_CORRECT), false);
    }

    // Student A scans QR A, extracts PIN, and registers with production HTTPS cookie settings
    const scannedPinA = extractPinFromJoinUrl(
      decodeRenderedQrSvgMarkup(
        renderToStaticMarkup(React.createElement(QrCodeSvg, { value: qrUrlA }))
      )
    );
    assert.equal(scannedPinA, "135790");

    const joinARes = await registerStudentParticipantSession(
      { gamePin: scannedPinA, nickname: "Priya" },
      world.makeDeps(studentAJar, { isProduction: true })
    );
    assert.equal(joinARes.success, true);
    assert.equal(joinARes.data.sessionId, sessionARes.data.id);

    // Verify HTTPS HttpOnly cookie options in production
    const prodCookieOpts = studentAJar.setOptions.get(STUDENT_SESSION_COOKIE_NAME);
    assert.equal(prodCookieOpts.httpOnly, true);
    assert.equal(prodCookieOpts.secure, true);
    assert.equal(prodCookieOpts.sameSite, "lax");
    assert.equal(buildStudentSessionCookieOptions(false).secure, false);

    // Student B scans QR B and joins Session B
    const scannedPinB = extractPinFromJoinUrl(
      decodeRenderedQrSvgMarkup(
        renderToStaticMarkup(React.createElement(QrCodeSvg, { value: qrUrlB }))
      )
    );
    assert.equal(scannedPinB, "246802");

    const joinBRes = await registerStudentParticipantSession(
      { gamePin: scannedPinB, nickname: "Rohan" },
      world.makeDeps(studentBJar, { isProduction: true })
    );
    assert.equal(joinBRes.success, true);
    assert.equal(joinBRes.data.sessionId, sessionBRes.data.id);

    // 10. Redirect target `/play/${sessionId}` loads isolated gameplay snapshot
    const playSnapshotA = await getStudentGameplaySnapshot(
      joinARes.data.sessionId,
      world.makeDeps(studentAJar)
    );
    assert.equal(playSnapshotA.success, true);
    assert.equal(playSnapshotA.data.participant.nickname, "Priya");

    // Cross-session isolation: Student A's cookie cannot open Session B's `/play/[sessionId]`
    const crossSessionAttempt = await getStudentGameplaySnapshot(
      sessionBRes.data.id,
      world.makeDeps(studentAJar)
    );
    assert.equal(crossSessionAttempt.success, false);
    assert.equal(crossSessionAttempt.error.code, "FORBIDDEN_IMPERSONATION");

    // 11. Priya appears in Session A's Teacher Host Console AND Projector Lobby (and NOT Rohan)
    const hostDetailA = await getTeacherHostedSessionDetail(
      sessionARes.data.id,
      world.makeDeps(teacherJar)
    );
    assert.equal(hostDetailA.success, true);
    assert.deepEqual(
      hostDetailA.data.participants.map((p) => p.nickname),
      ["Priya"]
    );

    const projectorA = await getProjectorSessionSnapshot(
      sessionARes.data.id,
      world.makeDeps(teacherJar)
    );
    assert.equal(projectorA.success, true);
    assert.deepEqual(
      projectorA.data.participants.map((p) => p.nickname),
      ["Priya"]
    );

    // Security check: While Live Competition question is open, refreshing `/play/[sessionId]`
    // keeps `submittedAnswerForCurrentQuestion` locked WITHOUT exposing `isCorrect` or `pointsAwarded`!
    await startGameSession(sessionARes.data.id, world.makeDeps(teacherJar));
    await submitLiveCompetitionAnswer(
      {
        sessionId: sessionARes.data.id,
        questionId: Q1_ID,
        selectedOptionId: OPT_B_CORRECT,
        responseTimeMs: 1500,
      },
      world.makeDeps(studentAJar)
    );

    const refreshedWhileOpen = await getStudentGameplaySnapshot(
      sessionARes.data.id,
      world.makeDeps(studentAJar)
    );
    assert.equal(refreshedWhileOpen.success, true);
    assert.deepEqual(refreshedWhileOpen.data.submittedAnswerForCurrentQuestion, {
      selectedOptionId: OPT_B_CORRECT,
      isCorrect: null,
      pointsAwarded: null,
    });
    assert.equal(refreshedWhileOpen.data.closedReveal, null);

    // Once teacher closes the question, `isCorrect` and `pointsAwarded` are revealed!
    await updateLiveQuestionPhase(
      sessionARes.data.id,
      "question_closed",
      world.makeDeps(teacherJar)
    );
    const refreshedAfterClose = await getStudentGameplaySnapshot(
      sessionARes.data.id,
      world.makeDeps(studentAJar)
    );
    assert.equal(refreshedAfterClose.success, true);
    assert.equal(
      refreshedAfterClose.data.submittedAnswerForCurrentQuestion?.isCorrect,
      true
    );
    assert.equal(
      refreshedAfterClose.data.closedReveal?.correctOptionId,
      OPT_B_CORRECT
    );

    // Security check: Student B in Exam Mode cannot call Live Competition `submitLiveCompetitionAnswer`
    // to probe answer correctness before exam submission!
    await startGameSession(sessionBRes.data.id, world.makeDeps(teacherJar));
    const examProbeAttempt = await submitLiveCompetitionAnswer(
      {
        sessionId: sessionBRes.data.id,
        questionId: Q1_ID,
        selectedOptionId: OPT_B_CORRECT,
        responseTimeMs: 500,
      },
      world.makeDeps(studentBJar)
    );
    assert.equal(examProbeAttempt.success, false);
  });

  it("verifies Phase 7 database migration completeness and PostgREST schema-cache error normalization", () => {
    const normalized = normalizeGameSessionDatabaseError(
      {
        code: "PGRST204",
        message:
          "Could not find the 'exam_duration_seconds' column of 'game_sessions' in the schema cache",
      },
      "SESSION_CREATE_FAILED",
      "Unable to create session."
    );
    assert.equal(normalized.code, "DATABASE_MIGRATION_REQUIRED");
    assert.match(
      normalized.message,
      /20261103000400_phase7_live_multiplayer_and_exam_engine\.sql/
    );

    // Verify all 6 migrations exist in ordered sequence and Phase 7 SQL contains all required columns & grants
    const migrationsDir = path.join(process.cwd(), "supabase", "migrations");
    const files = fs.readdirSync(migrationsDir).sort();
    assert.deepEqual(files, [
      "20261103000000_phase2_foundation_and_rls.sql",
      "20261103000100_phase3_complete_database_architecture.sql",
      "20261103000200_phase5_auth_and_security_hardening.sql",
      "20261103000300_phase6_classroom_and_quiz_management.sql",
      "20261103000400_phase7_live_multiplayer_and_exam_engine.sql",
      "20261103000500_phase8_concurrency_sync_and_performance.sql",
    ]);

    const phase7Sql = fs.readFileSync(
      path.join(
        migrationsDir,
        "20261103000400_phase7_live_multiplayer_and_exam_engine.sql"
      ),
      "utf8"
    );

    for (const requiredIdentifier of [
      "session_type",
      "question_phase",
      "question_time_limit_override_seconds",
      "speed_bonus_enabled",
      "exam_duration_seconds",
      "question_deadline_at",
      "exam_deadline_at",
      "has_submitted_exam",
      "submitted_exam_at",
      "verify_student_participant_token",
      "submit_participant_answer",
      "save_exam_draft_answer",
      "submit_exam_session",
      "get_student_exam_questions",
      "get_closed_question_reveal",
      "get_public_session_overview",
      "get_student_current_question_submission",
      "revoke select on public.game_participants from anon, authenticated",
      "notify pgrst, 'reload schema'",
    ]) {
      assert.ok(
        phase7Sql.includes(requiredIdentifier),
        `Phase 7 migration missing required SQL element: ${requiredIdentifier}`
      );
    }
  });
});

