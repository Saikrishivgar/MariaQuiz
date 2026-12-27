import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import {
  getSupabasePublicEnv,
  isSupabaseConfigured,
} from "@/lib/supabase/env";
import type { Database } from "@/types/database";

/**
 * Public routes accessible without authentication.
 * Includes `/join` and `/play/*` so students never need a teacher account.
 */
export const PUBLIC_ROUTES = [
  "/",
  "/login",
  "/signup",
  "/forgot-password",
  "/join",
  "/play",
  "/projector",
] as const;

/**
 * Auth entry routes that should redirect already-authenticated teachers to `/dashboard`.
 */
export const AUTH_GUEST_ONLY_ROUTES = ["/login", "/signup"] as const;

/**
 * Protected teacher route prefixes requiring a verified Supabase Auth teacher session.
 */
export const PROTECTED_TEACHER_PREFIXES = [
  "/dashboard",
  "/dashboard/profile",
  "/dashboard/classrooms",
  "/dashboard/quizzes",
  "/dashboard/sessions",
  "/teacher",
  "/quizzes/manage",
] as const;

export function isProtectedTeacherRoute(pathname: string): boolean {
  return PROTECTED_TEACHER_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isGuestOnlyAuthRoute(pathname: string): boolean {
  return AUTH_GUEST_ONLY_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

/**
 * Fast-path prefixes that never require a Supabase Auth JWT verification
 * round-trip inside request middleware (`proxy.ts`).
 * Protected teacher API endpoints verify Supabase Auth explicitly inside their handlers.
 */
const MIDDLEWARE_AUTH_BYPASS_PREFIXES = [
  "/api",
  "/join",
  "/play",
  "/projector",
] as const;

/**
 * Determines whether incoming request middleware should perform a remote
 * `supabase.auth.getUser()` validation call.
 *
 * - Always `false` for `/api/*`, `/join/*`, `/play/*`, `/projector/*`
 *   (accountless student traffic & JSON API routes).
 * - Always `true` for protected teacher routes (fail closed).
 * - For guest-only (`/login`, `/signup`) or other public routes: `true` ONLY
 *   when a Supabase Auth cookie (`sb-*`) is actually present.
 */
export function shouldValidateSupabaseAuthSession(
  pathname: string,
  cookieNames: readonly string[]
): boolean {
  if (
    MIDDLEWARE_AUTH_BYPASS_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )
  ) {
    return false;
  }

  if (isProtectedTeacherRoute(pathname)) {
    return true;
  }

  return cookieNames.some((name) => name.startsWith("sb-"));
}

/**
 * Prevents open-redirect vulnerabilities and `/login` <-> `/signup` redirect loops.
 */
export function sanitizeRedirectPath(
  rawRedirect: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!rawRedirect) return fallback;
  const trimmed = rawRedirect.trim();

  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return fallback;
  }

  if (isGuestOnlyAuthRoute(trimmed)) {
    return fallback;
  }

  return trimmed;
}

/**
 * Pure route guard decision function.
 * Returns `{ action: "allow" }` or `{ action: "redirect", destination, preserveRedirectTo }`.
 */
export function resolveAuthRouteDecision(params: {
  readonly pathname: string;
  readonly isAuthenticatedTeacher: boolean;
}):
  | { readonly action: "allow" }
  | {
      readonly action: "redirect";
      readonly destination: string;
      readonly redirectToParam?: string;
    } {
  const { pathname, isAuthenticatedTeacher } = params;

  if (!isAuthenticatedTeacher && isProtectedTeacherRoute(pathname)) {
    return {
      action: "redirect",
      destination: "/login",
      redirectToParam: pathname,
    };
  }

  if (isAuthenticatedTeacher && isGuestOnlyAuthRoute(pathname)) {
    return {
      action: "redirect",
      destination: "/dashboard",
    };
  }

  return { action: "allow" };
}

/**
 * Refreshes the user's Supabase Auth session token and synchronizes cookies
 * across incoming requests and outgoing responses.
 * Invoked by Next.js 16's root `proxy.ts` request interceptor.
 */
export async function updateSession(
  request: NextRequest
): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;
  const cookieNames = request.cookies.getAll().map((c) => c.name);

  // Fast-path: Skip Supabase Auth client instantiation and remote JWT round-trip
  // for accountless student routes, API handlers, and cookie-less public pages.
  if (!shouldValidateSupabaseAuthSession(pathname, cookieNames)) {
    return NextResponse.next({
      request,
    });
  }

  let supabaseResponse = NextResponse.next({
    request,
  });

  // If Supabase credentials are not configured yet, still enforce unauthenticated
  // protection on protected teacher routes to fail closed.
  if (!isSupabaseConfigured()) {
    const decision = resolveAuthRouteDecision({
      pathname,
      isAuthenticatedTeacher: false,
    });

    if (decision.action === "redirect") {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = decision.destination;
      if (decision.redirectToParam) {
        loginUrl.searchParams.set("redirectTo", decision.redirectToParam);
      }
      return NextResponse.redirect(loginUrl);
    }

    return supabaseResponse;
  }

  const { url: supabaseUrl, publishableKey: supabasePublishableKey } =
    getSupabasePublicEnv();

  const supabase = createServerClient<Database>(
    supabaseUrl,
    supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(
          cookiesToSet: {
            name: string;
            value: string;
            options: CookieOptions;
          }[]
        ) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // IMPORTANT: Always use `auth.getUser()` to validate the JWT signature with
  // the Supabase Auth server rather than trusting unverified cookie payloads.
  let isAuthenticatedTeacher = false;
  try {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (!error && user) {
      const userRole = user.user_metadata?.role;
      isAuthenticatedTeacher = !userRole || userRole === "teacher";
    }
  } catch {
    // If upstream Auth verification fails (e.g. network/DNS error), fail closed
    isAuthenticatedTeacher = false;
  }

  const decision = resolveAuthRouteDecision({
    pathname: request.nextUrl.pathname,
    isAuthenticatedTeacher,
  });

  if (decision.action === "redirect") {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = decision.destination;
    redirectUrl.search = "";
    if (decision.redirectToParam) {
      redirectUrl.searchParams.set("redirectTo", decision.redirectToParam);
    }

    const redirectResponse = NextResponse.redirect(redirectUrl);
    // Preserve any refreshed auth cookies on the redirect response
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      redirectResponse.cookies.set(cookie);
    });
    return redirectResponse;
  }

  return supabaseResponse;
}
