# MariaQuiz — Backend Service Architecture (Next.js 16 + Supabase)

## Overview

MariaQuiz uses **Next.js 16 (App Router)** together with **Supabase** as its unified, serverless-ready backend infrastructure. All application logic runs natively through Next.js Server Components, Server Actions, Route Handlers, and Supabase managed services—without requiring separate Python/FastAPI or Express.js servers.

---

## Core Backend Responsibilities

| Capability | Primary Technology | Architectural Role |
| :--- | :--- | :--- |
| **Web UI & Hybrid Rendering (RSC / SSR / SSG)** | Next.js 16 (App Router) | Hosted on Vercel Serverless |
| **Primary Relational Database** | Supabase PostgreSQL | Managed PostgreSQL with Row Level Security (RLS) |
| **Authentication & Session Management** | Supabase Auth (`@supabase/ssr`) | Cookie-based Teacher auth + isolated Student PIN sessions |
| **Multiplayer Live Game Engine** | Supabase Realtime | Presence tracking (join/leave), state broadcasts, live leaderboards |
| **Document & Media Assets** | Supabase Storage | Bucket-scoped storage with RLS access policies |
| **Answer Verification & Privileged Logic** | Next.js Server Actions / Route Handlers | Server-side grading using protected credentials (`SUPABASE_SECRET_KEY`) |

---

## Security Boundaries

1. **Browser Client (`lib/supabase/client.ts`):** Uses only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Subject to strict PostgreSQL Row Level Security (RLS) policies and used for Realtime multiplayer subscriptions.
2. **Server Client (`lib/supabase/server.ts`):** Uses `@supabase/ssr` with Next.js `cookies()` for authenticated Server Components, Server Actions, and Route Handlers.
3. **Privileged Server Role (`createServiceRoleClient` in `lib/supabase/server.ts`):** Uses `SUPABASE_SECRET_KEY` strictly on the server (guarded against browser imports) for grading student answers and managing isolated student participant sessions without exposing answer keys to clients.
