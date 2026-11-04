import { resolveApplicationBaseUrl } from "@/lib/qr/join-url";
import type { PlatformConfig } from "@/types";

function getSafeSiteUrl(): string {
  try {
    return resolveApplicationBaseUrl();
  } catch {
    return process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  }
}

/**
 * Centralized application metadata and environment configuration.
 * All external service endpoints and credentials are read from environment
 * variables at runtime to remain stateless and Vercel-compatible.
 */
export const siteConfig: PlatformConfig = {
  name: "MariaQuiz",
  shortName: "MariaQuiz",
  tagline: "Enterprise-Grade Online Quiz & Examination Management Platform",
  description:
    "A classic, high-integrity assessment platform engineered for structured examinations, live multiplayer quiz sessions, real-time leaderboards, and actionable analytics powered by Next.js 16 and Supabase.",
  version: "0.7.0",
  phase: "Phase 7 — Live Competition & Exam Mode Ready",
  url: getSafeSiteUrl(),
  architecture: {
    frontend: "Next.js 16 (App Router) + React 19 + TypeScript",
    styling: "Tailwind CSS + shadcn/ui Design System + Framer Motion",
    database: "Supabase PostgreSQL + Row Level Security (RLS)",
    auth: "Supabase Auth (Teacher Accounts & Student PIN Sessions)",
    realtime: "Supabase Realtime (Multiplayer Lobby & Live Leaderboards)",
    storage: "Supabase Storage (Assessment Assets & Documents)",
    deployment: "Vercel Serverless Architecture",
  },
};
