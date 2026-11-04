# MariaQuiz

**MariaQuiz** is a premium, enterprise-grade online quiz and examination management platform engineered for high-integrity classroom assessments, Kahoot-style live multiplayer competitions, timed examinations, real-time projector displays, and automated grading.

---

## Project Description

MariaQuiz provides educators, academic institutions, and organizations with a secure, modern SaaS platform for managing classrooms, authoring multiple-choice quizzes (individually or via bulk formatted text import), hosting live PIN-based multiplayer game sessions, and conducting self-paced timed exams. Built on **Next.js 16 (App Router)** and **Supabase**, the platform combines classic academic visual clarity with real-time WebSocket synchronization and strict PostgreSQL Row Level Security (RLS).

---

## Technology Stack

### Core Application & UI Foundation
- **Framework:** [Next.js 16](https://nextjs.org/) (App Router, Server Components, Server Actions)
- **UI Library:** [React 19](https://react.dev/)
- **Language:** [TypeScript 5](https://www.typescriptlang.org/) (Strict Mode)
- **Styling & Design System:** [Tailwind CSS v4](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/) conventions (`class-variance-authority`, `clsx`, `tailwind-merge`, `@radix-ui/react-slot`)
- **Validation:** [Zod](https://zod.dev/)
- **Animations & Icons:** [Framer Motion](https://www.framer.com/motion/) + [Lucide React](https://lucide.dev/)

### Supabase Backend Infrastructure
- **Database:** **Supabase PostgreSQL** with mandatory Row Level Security (RLS) and `SECURITY DEFINER` RPCs
- **Authentication:** **Supabase Auth** via `@supabase/ssr` for educators, plus isolated HTTP-only SHA-256 session tokens for accountless student participants
- **Multiplayer & Live Updates:** **Supabase Realtime** (Presence for live lobby tracking + Broadcast for low-latency state changes + `postgres_changes` for authoritative state synchronization)
- **File & Asset Storage:** **Supabase Storage**

---

## Prerequisites

- **Node.js:** `>= 20.9.0` (verified on Node.js `v24.x`)
- **npm:** `>= 10.0.0`
- **Git:** `>= 2.30.0`
- **Supabase Project:** A Supabase project configured with PostgreSQL, Auth, and Realtime

---

## Local Setup Instructions

1. **Clone the repository:**
   ```bash
   git clone https://github.com/Saikrishivgar/MariaQuiz.git
   cd MariaQuiz
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**
   ```bash
   cp .env.example .env.local
   ```
   Update `.env.local` with your Supabase project credentials.

4. **Apply database migrations:**
   Run the SQL migration files in `supabase/migrations/` in chronological order (see **Database Migration Instructions** below).

5. **Start the development server:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` in your browser.

---

## Environment Variables

All credentials and endpoints are configured in `.env.local` (which is gitignored). `.env.example` documents all variables:

| Variable | Exposure | Purpose |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_APP_URL` | Public | Canonical base URL of the MariaQuiz web application (e.g., `http://localhost:3000`) |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Supabase project URL (`https://<project-ref>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public | Supabase publishable/anon API key enforcing PostgreSQL RLS |
| `SUPABASE_SECRET_KEY` | **Server-Only (Optional)** | Optional privileged server key. Normal teacher authentication, quiz management, and student gameplay use RLS and `SECURITY DEFINER` RPCs without requiring this key. |

---

## Database Migration Instructions

Execute the SQL migrations located in `supabase/migrations/` in chronological order inside the **Supabase Dashboard SQL Editor** (or via `supabase db push`):

1. `supabase/migrations/20261103000000_phase2_foundation_and_rls.sql` — Phase 2 baseline foundation, helper triggers, and initial RLS setup.
2. `supabase/migrations/20261103000100_phase3_complete_database_architecture.sql` — Complete 10-table MariaQuiz production schema (`profiles`, `classrooms`, `quizzes`, `questions`, `game_sessions`, `game_participants`, `teams`, `team_members`, `answers`, `achievements`), indexes, RLS policies, and core `SECURITY DEFINER` RPCs (`get_active_session_question`, `submit_participant_answer`, `register_student_participant`).
3. `supabase/migrations/20261103000200_phase5_auth_and_security_hardening.sql` — Phase 5 teacher profile synchronization trigger hardening, case-insensitive nickname uniqueness per session, and privilege lockdown.
4. `supabase/migrations/20261103000300_phase6_classroom_and_quiz_management.sql` — Phase 6 classroom join-code uniqueness and teacher quiz/question authoring indexes.
5. `supabase/migrations/20261103000400_phase7_live_multiplayer_and_exam_engine.sql` — Phase 7 Live Competition & Exam Mode columns (`session_type`, `question_phase`, `question_time_limit_override_seconds`, `speed_bonus_enabled`, `exam_duration_seconds`, `question_deadline_at`, `exam_deadline_at`, `has_submitted_exam`, `submitted_exam_at`), column-level `game_participants` token-hash protection, `SECURITY DEFINER` RPCs (`verify_student_participant_token`, `submit_participant_answer`, `save_exam_draft_answer`, `submit_exam_session`, `get_student_exam_questions`, `get_closed_question_reveal`, `get_public_session_overview`, `get_student_current_question_submission`), and `NOTIFY pgrst, 'reload schema';`.

---

## How Both Game Modes Work

MariaQuiz supports two distinct gameplay modes from any published quiz:

### Mode A: Live Competition (`live_competition` — Kahoot-Style)
1. **Lobby & PIN Generation:** The teacher hosts a published quiz, generating a unique 6-digit Game PIN and scannable QR code.
2. **Projector & Mobile Sync:** Questions are displayed on the classroom Projector Screen (`/projector/[sessionId]`), while students answer from their phones or laptops (`/play/[sessionId]`).
3. **Question Countdown & Speed Bonus:** Each question runs an authoritative server countdown timer (`question_deadline_at`). Correct answers earn base points plus an optional speed bonus (up to +50% for rapid responses).
4. **Answer Statistics & Reveal:** When the question closes (`question_closed`), the correct answer, explanation, and option distribution bar chart are revealed on the teacher, student, and projector screens.
5. **Leaderboard Progression:** After each question, the live leaderboard (`leaderboard` phase) updates rankings before the teacher advances to the next question, culminating in the final podium and winner announcement.

### Mode B: Exam Mode (`exam` — Self-Paced Timed Examination)
1. **Exam Initialization:** The teacher creates an Exam Mode session from a published quiz and configures the total exam duration (in minutes).
2. **Full Question Navigation:** Once started, students can navigate freely across all questions (`1..N`) and select or change draft answers (`save_exam_draft_answer`) before final submission.
3. **Early or Automatic Submission:** A synchronized countdown timer tracks `exam_deadline_at`. Students can click **Submit Final Exam** early, or the exam auto-submits when the timer reaches `0`.
4. **Server-Side Grading:** All draft answers are graded atomically on the server (`submit_exam_session`) without exposing answer keys during the exam. Both the student and the teacher immediately see the final score and accuracy summary.

---

## How to Host a Live Quiz or Exam (Teacher Workflow)

1. Sign in as a teacher at `/login` (or register at `/signup`).
2. Navigate to **Quizzes** (`/dashboard/quizzes`), create a quiz, add multiple-choice questions (using the individual builder or **Bulk Import Questions from Text**), and click **Publish Quiz**.
3. Click **Host Live / Exam** on the quiz card or open **Live Sessions** (`/dashboard/sessions`).
4. Select your published quiz, choose **Mode A: Live Competition** or **Mode B: Exam Mode**, configure timer/scoring options, and click **Generate PIN & Open Live Lobby**.
5. In the **Host Console** (`/dashboard/sessions/[sessionId]`):
   - Share the **6-digit Game PIN**, **QR code**, or join link with students.
   - Click **Open Projector View** (`/projector/[sessionId]`) to display the classroom presentation screen.
   - Monitor connected students in the lobby (and remove any inappropriate nicknames if needed).
   - Click **Start Live Game Now** (or **Start Timed Exam Now**) and control question progression, pause/resume, or end the session at any time.

---

## How to Join as a Student

1. Open `/join` on any phone, tablet, or laptop (or scan the classroom QR code, which pre-fills the PIN).
2. Enter the **6-digit Game PIN** and choose a **Nickname** (no student account registration is required).
3. Click **Join Game Session** to enter `/play/[sessionId]`:
   - Wait in the lobby until the teacher starts the session.
   - Answer questions as they appear in **Live Competition Mode**, or navigate through all questions and submit in **Exam Mode**.

---

## Verification & Testing Commands

```bash
# Run strict TypeScript typecheck
npm run typecheck

# Run ESLint code quality checks
npm run lint

# Run automated unit & integration tests (Phases 5, 6, and 7)
npm test

# Build production bundle
npm run build
```
