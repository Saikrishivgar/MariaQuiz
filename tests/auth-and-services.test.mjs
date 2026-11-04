import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  normalizeSupabaseAuthError,
  requestTeacherPasswordReset,
  signInTeacher,
  signOutTeacher,
  signUpTeacher,
} from "@/lib/services/auth.service";
import {
  getTeacherProfile,
  updateTeacherProfile,
} from "@/lib/services/profile.service";
import {
  buildStudentSessionCookieOptions,
  clearStudentParticipantSession,
  registerStudentParticipantSession,
  validateProtectedStudentOperation,
} from "@/lib/services/student-session.service";
import { hashStudentSessionToken, STUDENT_SESSION_COOKIE_NAME } from "@/lib/supabase/auth";
import {
  resolveAuthRouteDecision,
  sanitizeRedirectPath,
} from "@/lib/supabase/middleware";

const ROOT_DIR = process.cwd();
const PHASE5_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261103000200_phase5_auth_and_security_hardening.sql"
);

function createMemoryCookieStore() {
  const jar = new Map();
  const optionsJar = new Map();
  return {
    get(name) {
      const value = jar.get(name);
      return value !== undefined ? { value } : undefined;
    },
    set(name, value, options) {
      jar.set(name, value);
      optionsJar.set(name, options);
    },
    delete(name) {
      jar.delete(name);
      optionsJar.delete(name);
    },
    getOptions(name) {
      return optionsJar.get(name);
    },
  };
}

test("1. Signup Validation & Duplicate Account Handling (auth.service.ts)", async () => {
  // Reject invalid email, weak password, and mismatched confirmPassword
  const invalidResult = await signUpTeacher(
    {
      fullName: "A",
      email: "invalid-email",
      password: "weak",
      confirmPassword: "different",
    },
    { isConfigured: () => true }
  );

  assert.equal(invalidResult.success, false);
  assert.equal(invalidResult.error.code, "VALIDATION_ERROR");
  assert.ok(invalidResult.error.fieldErrors?.fullName);
  assert.ok(invalidResult.error.fieldErrors?.email);
  assert.ok(invalidResult.error.fieldErrors?.password);
  assert.ok(invalidResult.error.fieldErrors?.confirmPassword);

  // Handle duplicate account when Supabase returns empty identities array
  const duplicateResult = await signUpTeacher(
    {
      fullName: "Dr. Maria Laurent",
      email: "maria@institution.edu",
      password: "SecurePassword123",
      confirmPassword: "SecurePassword123",
    },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          signUp: async () => ({
            data: {
              user: {
                id: "11111111-1111-4111-8111-111111111111",
                email: "maria@institution.edu",
                identities: [],
              },
              session: null,
            },
            error: null,
          }),
        },
      }),
    }
  );

  assert.equal(duplicateResult.success, false);
  assert.equal(duplicateResult.error.code, "ACCOUNT_ALREADY_EXISTS");

  // Successful teacher signup
  const validSignup = await signUpTeacher(
    {
      fullName: "Dr. Maria Laurent",
      email: "maria@institution.edu",
      password: "SecurePassword123",
      confirmPassword: "SecurePassword123",
    },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          signUp: async () => ({
            data: {
              user: {
                id: "11111111-1111-4111-8111-111111111111",
                email: "maria@institution.edu",
                identities: [{ id: "id-1" }],
              },
              session: { access_token: "jwt-token" },
            },
            error: null,
          }),
        },
      }),
    }
  );

  assert.equal(validSignup.success, true);
  assert.equal(validSignup.data.redirectTo, "/dashboard");
  assert.equal(validSignup.data.requiresEmailConfirmation, false);

  // Verify DNS NXDOMAIN / ENOTFOUND wrapped in "fetch failed" produces SUPABASE_HOST_UNRESOLVED
  const dnsFailureSignup = await signUpTeacher(
    {
      fullName: "Dr. Maria Laurent",
      email: "maria@institution.edu",
      password: "SecurePassword123",
      confirmPassword: "SecurePassword123",
    },
    {
      isConfigured: () => true,
      supabaseUrl: "https://oyjiqqqbautpzculdbzm.supabase.co",
      checkHostReachability: async () => ({
        resolvable: false,
        errorCode: "ENOTFOUND",
      }),
      getSupabaseClient: async () => ({
        auth: {
          signUp: async () => ({
            data: { user: null, session: null },
            error: {
              name: "AuthRetryableFetchError",
              message: "fetch failed",
              status: 0,
            },
          }),
        },
      }),
    }
  );
  assert.equal(dnsFailureSignup.success, false);
  assert.equal(dnsFailureSignup.error.code, "SUPABASE_HOST_UNRESOLVED");
  assert.match(dnsFailureSignup.error.message, /ENOTFOUND/i);

  // Verify specific Supabase Auth error mappings
  const triggerErr = await normalizeSupabaseAuthError(
    new Error("Database error saving new user")
  );
  assert.equal(triggerErr.code, "DATABASE_TRIGGER_ERROR");

  const rateLimitErr = await normalizeSupabaseAuthError(
    new Error("over_email_send_rate_limit")
  );
  assert.equal(rateLimitErr.code, "RATE_LIMIT_EXCEEDED");

  const apiKeyErr = await normalizeSupabaseAuthError(
    new Error("Invalid API key")
  );
  assert.equal(apiKeyErr.code, "INVALID_SUPABASE_KEY");
});

test("2. Login Validation, Redirect Sanitization & Password Recovery (auth.service.ts)", async () => {
  // Reject invalid email or empty password
  const badLogin = await signInTeacher(
    {
      email: "not-an-email",
      password: "",
      rememberMe: true,
    },
    "/dashboard"
  );
  assert.equal(badLogin.success, false);
  assert.equal(badLogin.error.code, "VALIDATION_ERROR");

  // Reject invalid credentials from Supabase Auth
  const wrongPassword = await signInTeacher(
    {
      email: "maria@institution.edu",
      password: "WrongPassword123",
      rememberMe: true,
    },
    "/dashboard",
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          signInWithPassword: async () => ({
            data: { user: null, session: null },
            error: { message: "Invalid login credentials" },
          }),
        },
      }),
    }
  );
  assert.equal(wrongPassword.success, false);
  assert.equal(wrongPassword.error.code, "INVALID_CREDENTIALS");

  // Successful login sanitizes open-redirect attempts back to `/dashboard`
  const goodLogin = await signInTeacher(
    {
      email: "maria@institution.edu",
      password: "SecurePassword123",
      rememberMe: true,
    },
    "//malicious.example.com/phishing",
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          signInWithPassword: async () => ({
            data: {
              user: {
                id: "11111111-1111-4111-8111-111111111111",
                email: "maria@institution.edu",
              },
              session: { access_token: "jwt-token" },
            },
            error: null,
          }),
        },
      }),
    }
  );
  assert.equal(goodLogin.success, true);
  assert.equal(goodLogin.data.redirectTo, "/dashboard");

  // Password recovery validation
  const recovery = await requestTeacherPasswordReset(
    { email: "maria@institution.edu" },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          resetPasswordForEmail: async () => ({ data: {}, error: null }),
        },
      }),
    }
  );
  assert.equal(recovery.success, true);
});

test("3. Logout Behavior (auth.service.ts)", async () => {
  let signOutCalled = false;
  const logoutResult = await signOutTeacher({
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        signOut: async () => {
          signOutCalled = true;
          return { error: null };
        },
      },
    }),
  });

  assert.equal(signOutCalled, true);
  assert.equal(logoutResult.success, true);
  assert.equal(logoutResult.data.redirectTo, "/login");
});

test("4. Profile Access, Ownership & Role Escalation Prevention (profile.service.ts)", async () => {
  const teacherA = "11111111-1111-4111-8111-111111111111";
  const teacherB = "22222222-2222-4222-8222-222222222222";

  // Unauthenticated profile access is rejected
  const unauthProfile = await getTeacherProfile({
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({ data: { user: null }, error: null }),
      },
    }),
  });
  assert.equal(unauthProfile.success, false);
  assert.equal(unauthProfile.error.code, "UNAUTHORIZED");

  // Attempt to tamper with `role` in profile update is rejected immediately
  const roleTamperAttempt = await updateTeacherProfile(
    {
      fullName: "Dr. Maria Laurent",
      institution: "MIT",
      // @ts-expect-error Testing runtime privilege escalation defense
      role: "student",
    },
    {
      deps: { isConfigured: () => true },
    }
  );
  assert.equal(roleTamperAttempt.success, false);
  assert.equal(roleTamperAttempt.error.code, "FORBIDDEN_FIELD_MODIFICATION");

  // Cross-teacher ownership mismatch is rejected
  const crossTeacherUpdate = await updateTeacherProfile(
    {
      fullName: "Dr. Maria Laurent",
      institution: "Oxford University",
      avatarUrl: "https://example.edu/avatar.png",
    },
    {
      expectedTeacherId: teacherB,
      deps: {
        isConfigured: () => true,
        getSupabaseClient: async () => ({
          auth: {
            getUser: async () => ({
              data: {
                user: { id: teacherA, email: "maria@institution.edu" },
              },
              error: null,
            }),
          },
        }),
      },
    }
  );
  assert.equal(crossTeacherUpdate.success, false);
  assert.equal(crossTeacherUpdate.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");

  // Valid owner update succeeds and updates only mutable fields
  let updatedPayload = null;
  const validUpdate = await updateTeacherProfile(
    {
      fullName: "Dr. Maria Laurent",
      institution: "Oxford University",
      avatarUrl: "https://example.edu/avatar.png",
    },
    {
      expectedTeacherId: teacherA,
      deps: {
        isConfigured: () => true,
        getSupabaseClient: async () => ({
          auth: {
            getUser: async () => ({
              data: {
                user: { id: teacherA, email: "maria@institution.edu" },
              },
              error: null,
            }),
          },
          from: () => ({
            update: (payload) => {
              updatedPayload = payload;
              return {
                eq: () => ({
                  select: () => ({
                    single: async () => ({
                      data: {
                        id: teacherA,
                        email: "maria@institution.edu",
                        full_name: payload.full_name,
                        role: "teacher",
                        institution: payload.institution,
                        avatar_url: payload.avatar_url,
                        created_at: "2026-11-03T00:00:00Z",
                        updated_at: payload.updated_at,
                      },
                      error: null,
                    }),
                  }),
                }),
              };
            },
          }),
        }),
      },
    }
  );

  assert.equal(validUpdate.success, true);
  assert.equal(validUpdate.data.fullName, "Dr. Maria Laurent");
  assert.equal(validUpdate.data.institution, "Oxford University");
  assert.equal(validUpdate.data.avatarUrl, "https://example.edu/avatar.png");
  assert.equal("role" in updatedPayload, false);
  assert.equal("email" in updatedPayload, false);
});

test("5. Protected Route Redirects & Loop Prevention (middleware.ts)", () => {
  // Unauthenticated access to protected routes redirects to `/login`
  for (const protectedPath of [
    "/dashboard",
    "/dashboard/profile",
    "/dashboard/classrooms",
    "/dashboard/quizzes",
  ]) {
    const decision = resolveAuthRouteDecision({
      pathname: protectedPath,
      isAuthenticatedTeacher: false,
    });
    assert.deepEqual(decision, {
      action: "redirect",
      destination: "/login",
      redirectToParam: protectedPath,
    });
  }

  // Unauthenticated access to `/login`, `/signup`, `/` is allowed (no redirect loop!)
  for (const publicPath of ["/", "/login", "/signup"]) {
    const decision = resolveAuthRouteDecision({
      pathname: publicPath,
      isAuthenticatedTeacher: false,
    });
    assert.deepEqual(decision, { action: "allow" });
  }

  // Authenticated teacher accessing `/login` or `/signup` redirects to `/dashboard`
  for (const guestPath of ["/login", "/signup"]) {
    const decision = resolveAuthRouteDecision({
      pathname: guestPath,
      isAuthenticatedTeacher: true,
    });
    assert.deepEqual(decision, {
      action: "redirect",
      destination: "/dashboard",
    });
  }

  // Authenticated teacher accessing `/dashboard` is allowed (no redirect loop!)
  assert.deepEqual(
    resolveAuthRouteDecision({
      pathname: "/dashboard",
      isAuthenticatedTeacher: true,
    }),
    { action: "allow" }
  );

  // Redirect path sanitizer blocks `/login` loops and external open redirects
  assert.equal(sanitizeRedirectPath("/login"), "/dashboard");
  assert.equal(sanitizeRedirectPath("/signup"), "/dashboard");
  assert.equal(sanitizeRedirectPath("https://evil.com"), "/dashboard");
  assert.equal(
    sanitizeRedirectPath("/dashboard/quizzes"),
    "/dashboard/quizzes"
  );
});

test("6. Student Identity Service: PIN/Nickname Validation, Raw Cookie vs DB Hash & Impersonation Defense", async () => {
  const cookieStore = createMemoryCookieStore();

  // Reject invalid 5-digit or non-numeric game PIN
  const badPin = await registerStudentParticipantSession(
    { gamePin: "12345", nickname: "Alex" },
    { isConfigured: () => true }
  );
  assert.equal(badPin.success, false);
  assert.equal(badPin.error.code, "VALIDATION_ERROR");

  // Reject invalid student nickname (too short or containing HTML tags)
  const badNicknameShort = await registerStudentParticipantSession(
    { gamePin: "482910", nickname: "A" },
    { isConfigured: () => true }
  );
  assert.equal(badNicknameShort.success, false);
  assert.equal(badNicknameShort.error.code, "VALIDATION_ERROR");

  const badNicknameChars = await registerStudentParticipantSession(
    { gamePin: "482910", nickname: "<script>alert(1)</script>" },
    { isConfigured: () => true }
  );
  assert.equal(badNicknameChars.success, false);
  assert.equal(badNicknameChars.error.code, "VALIDATION_ERROR");

  // Handle duplicate nickname error cleanly
  const duplicateNickname = await registerStudentParticipantSession(
    { gamePin: "482910", nickname: "Alex" },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        rpc: async () => ({
          data: null,
          error: {
            code: "P0001",
            message: "Nickname is already taken in this game session.",
          },
        }),
      }),
    }
  );
  assert.equal(duplicateNickname.success, false);
  assert.equal(duplicateNickname.error.code, "DUPLICATE_NICKNAME");

  // Valid registration stores ONLY SHA-256 hash in DB and raw token in HTTP-only cookie
  let persistedDbHash = null;
  const sessionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const participantId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  const joinResult = await registerStudentParticipantSession(
    { gamePin: "482910", nickname: "  Alex   Mercer  " },
    {
      isConfigured: () => true,
      isProduction: true,
      getCookieStore: async () => cookieStore,
      getSupabaseClient: async () => ({
        rpc: async (_fn, args) => {
          persistedDbHash = args.p_token_hash;
          return {
            data: [
              {
                participant_id: participantId,
                session_id: sessionId,
                game_pin: args.p_game_pin,
                nickname: args.p_nickname,
                joined_at: "2026-11-03T12:00:00Z",
              },
            ],
            error: null,
          };
        },
      }),
    }
  );

  assert.equal(joinResult.success, true);
  assert.equal(joinResult.data.nickname, "Alex Mercer");

  const cookieRaw = cookieStore.get(STUDENT_SESSION_COOKIE_NAME)?.value;
  assert.ok(cookieRaw);
  const parsedCookie = JSON.parse(cookieRaw);
  const cookieOpts = cookieStore.getOptions(STUDENT_SESSION_COOKIE_NAME);

  // Verify cookie security flags
  assert.equal(cookieOpts.httpOnly, true);
  assert.equal(cookieOpts.secure, true);
  assert.equal(cookieOpts.sameSite, "lax");
  assert.deepEqual(buildStudentSessionCookieOptions(false).secure, false);

  // Verify raw token in cookie is NOT equal to DB hash, and SHA-256(rawToken) === DB hash
  assert.notEqual(parsedCookie.rawToken, persistedDbHash);
  assert.equal(hashStudentSessionToken(parsedCookie.rawToken), persistedDbHash);

  // Validate protected student operation succeeds for matching participant & session
  const validOp = await validateProtectedStudentOperation(
    {
      targetSessionId: sessionId,
      targetParticipantId: participantId,
    },
    {
      isConfigured: () => true,
      getCookieStore: async () => cookieStore,
      getPrivilegedClient: () => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: participantId,
                    session_id: sessionId,
                    nickname: "Alex Mercer",
                    session_token_hash: persistedDbHash,
                    joined_at: "2026-11-03T12:00:00Z",
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    }
  );
  assert.equal(validOp.success, true);

  // Reject impersonation of another participant ID
  const impersonationAttempt = await validateProtectedStudentOperation(
    {
      targetSessionId: sessionId,
      targetParticipantId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    },
    {
      isConfigured: () => true,
      getCookieStore: async () => cookieStore,
    }
  );
  assert.equal(impersonationAttempt.success, false);
  assert.equal(impersonationAttempt.error.code, "FORBIDDEN_IMPERSONATION");

  // Clear student session cookie and verify subsequent operation fails as unauthorized
  await clearStudentParticipantSession({
    getCookieStore: async () => cookieStore,
  });
  const afterLogoutOp = await validateProtectedStudentOperation(
    {
      targetSessionId: sessionId,
      targetParticipantId: participantId,
    },
    {
      isConfigured: () => true,
      getCookieStore: async () => cookieStore,
    }
  );
  assert.equal(afterLogoutOp.success, false);
  assert.equal(afterLogoutOp.error.code, "STUDENT_UNAUTHORIZED");
});

test("7. Phase 5 SQL Hardening Migration Verification", () => {
  const phase5Sql = fs.readFileSync(PHASE5_MIGRATION_PATH, "utf8");

  assert.match(
    phase5Sql,
    /create\s+or\s+replace\s+function\s+public\.prevent_profile_privilege_escalation/i
  );
  assert.match(
    phase5Sql,
    /grant\s+update\s*\(\s*full_name\s*,\s*institution\s*,\s*avatar_url\s*,\s*updated_at\s*\)\s+on\s+public\.profiles\s+to\s+authenticated/i
  );
  assert.match(
    phase5Sql,
    /create\s+or\s+replace\s+function\s+public\.register_student_participant/i
  );
  assert.match(
    phase5Sql,
    /revoke\s+all\s+on\s+function\s+public\.handle_new_teacher_user\(\)\s+from\s+public/i
  );
});

