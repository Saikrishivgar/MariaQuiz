# MariaQuiz — Supabase Database & Security Architecture (`supabase/`)

This directory contains the incremental PostgreSQL schema migrations, Row Level Security (RLS) policies, server-side answer evaluation RPCs, and Realtime publication setup for **MariaQuiz**.

---

## Migration History

```text
supabase/
├── migrations/
│   ├── 20261103000000_phase2_foundation_and_rls.sql
│   └── 20261103000100_phase3_complete_database_architecture.sql
└── README.md
```

1. **`20261103000000_phase2_foundation_and_rls.sql` (Phase 2):**
   * Enables `pgcrypto`.
   * Creates `public.user_role` (`teacher`, `student`) and `public.game_session_status` (`lobby`, `active`, `paused`, `completed`) enums.
   * Creates `public.profiles` linked to `auth.users(id)` (`ON DELETE CASCADE`) with automatic teacher signup trigger `handle_new_teacher_user()` and RLS policies.
2. **`20261103000100_phase3_complete_database_architecture.sql` (Phase 3):**
   * Creates `public.question_type` (`multiple_choice`, `true_false`) and `public.game_mode` (`individual`, `team`) enums.
   * Extends `public.profiles` and creates `public.classrooms`, `public.quizzes`, `public.questions`, `public.game_sessions`, `public.game_participants`, `public.teams`, `public.team_members`, `public.answers`, and `public.achievements`.
   * Enforces strict Row Level Security (RLS) across all 10 tables, revokes public read access to `game_participants.session_token_hash`, blocks public access to `questions.correct_option_id`, and provides server-side `SECURITY DEFINER` RPCs `get_active_session_question` and `submit_participant_answer`.

---

## Entity-Relationship Diagram (Mermaid)

```mermaid
erDiagram
    PROFILES ||--o{ CLASSROOMS : "owns (teacher_id)"
    PROFILES ||--o{ QUIZZES : "authors (teacher_id)"
    PROFILES ||--o{ GAME_SESSIONS : "hosts (host_teacher_id)"
    CLASSROOMS ||--o{ QUIZZES : "categorizes (classroom_id)"
    CLASSROOMS ||--o{ GAME_SESSIONS : "scopes (classroom_id)"
    QUIZZES ||--|{ QUESTIONS : "contains (quiz_id)"
    QUIZZES ||--o{ GAME_SESSIONS : "runs_in (quiz_id)"
    GAME_SESSIONS ||--o{ GAME_PARTICIPANTS : "enrolls (session_id)"
    GAME_SESSIONS ||--o{ TEAMS : "organizes (session_id)"
    GAME_SESSIONS ||--o{ TEAM_MEMBERS : "scopes (session_id)"
    GAME_SESSIONS ||--o{ ANSWERS : "records (session_id)"
    GAME_SESSIONS ||--o{ ACHIEVEMENTS : "awards (session_id)"
    TEAMS ||--o{ TEAM_MEMBERS : "includes (team_id)"
    GAME_PARTICIPANTS ||--o| TEAM_MEMBERS : "assigned_to (participant_id)"
    GAME_PARTICIPANTS ||--o{ ANSWERS : "submits (participant_id)"
    GAME_PARTICIPANTS ||--o{ ACHIEVEMENTS : "earns (participant_id)"
    QUESTIONS ||--o{ ANSWERS : "evaluated_against (question_id)"

    PROFILES {
        uuid id PK
        text email UK
        text full_name
        user_role role
        text institution
        text avatar_url
        timestamptz created_at
        timestamptz updated_at
    }

    CLASSROOMS {
        uuid id PK
        uuid teacher_id FK
        text name
        text subject
        text grade_level
        text join_code UK
        boolean is_archived
        timestamptz created_at
        timestamptz updated_at
    }

    QUIZZES {
        uuid id PK
        uuid teacher_id FK
        uuid classroom_id FK
        text title
        text description
        text category
        boolean is_published
        boolean shuffle_questions
        boolean shuffle_options
        integer default_time_limit_seconds
        integer default_points
        timestamptz created_at
        timestamptz updated_at
    }

    QUESTIONS {
        uuid id PK
        uuid quiz_id FK
        integer order_index
        question_type question_type
        text question_text
        text media_url
        jsonb options
        text correct_option_id
        text explanation
        integer time_limit_seconds
        integer points
        timestamptz created_at
        timestamptz updated_at
    }

    GAME_SESSIONS {
        uuid id PK
        uuid quiz_id FK
        uuid classroom_id FK
        uuid host_teacher_id FK
        text game_pin
        game_mode mode
        game_session_status status
        integer current_question_index
        timestamptz question_started_at
        boolean allow_late_join
        timestamptz started_at
        timestamptz ended_at
        timestamptz created_at
        timestamptz updated_at
    }

    GAME_PARTICIPANTS {
        uuid id PK
        uuid session_id FK
        text nickname
        text session_token_hash
        integer score
        integer streak
        integer correct_count
        boolean is_connected
        timestamptz joined_at
        timestamptz last_seen_at
    }

    TEAMS {
        uuid id PK
        uuid session_id FK
        text name
        text color_hex
        integer total_score
        timestamptz created_at
    }

    TEAM_MEMBERS {
        uuid id PK
        uuid team_id FK
        uuid participant_id FK
        uuid session_id FK
        timestamptz joined_at
    }

    ANSWERS {
        uuid id PK
        uuid session_id FK
        uuid participant_id FK
        uuid question_id FK
        text selected_option_id
        boolean is_correct
        integer response_time_ms
        integer points_awarded
        timestamptz submitted_at
    }

    ACHIEVEMENTS {
        uuid id PK
        uuid session_id FK
        uuid participant_id FK
        text code
        text title
        text description
        timestamptz awarded_at
    }
```

---

## Security & Row Level Security (RLS) Matrix

| Table | RLS Enabled | Teacher Policy (`authenticated`) | Student / Public Policy (`anon`) | Special Protections |
| :--- | :--- | :--- | :--- | :--- |
| `profiles` | Yes | `SELECT`, `UPDATE` own profile (`auth.uid() = id`) | None | Auto-created via `on_auth_user_created` trigger |
| `classrooms` | Yes | Full CRUD on own classrooms (`auth.uid() = teacher_id`) | None | Unique `join_code` constraint |
| `quizzes` | Yes | Full CRUD on own quizzes (`auth.uid() = teacher_id`) | None | Prevents unauthorized access to unpublished quizzes |
| `questions` | Yes | Full CRUD when owning parent quiz | **None (Blocked)** | `correct_option_id` is never queryable by students; active question served via `get_active_session_question` |
| `game_sessions` | Yes | Full CRUD on hosted sessions (`auth.uid() = host_teacher_id`) | `SELECT` session state | Partial unique index on active 6-digit `game_pin` |
| `game_participants` | Yes | Full CRUD on hosted session participants | `SELECT` public leaderboard columns | `REVOKE SELECT (session_token_hash) FROM anon` |
| `teams` | Yes | Full CRUD on hosted session teams | `SELECT` session teams | Unique `(session_id, name)` |
| `team_members` | Yes | Full CRUD on hosted session team members | `SELECT` team rosters | Unique `(session_id, participant_id)` |
| `answers` | Yes | `SELECT` answers in hosted sessions | **None (Direct Insert Blocked)** | Evaluated exclusively via `submit_participant_answer` RPC; unique `(session_id, participant_id, question_id)` |
| `achievements` | Yes | Full CRUD on hosted session achievements | `SELECT` session achievements | Unique `(session_id, participant_id, code)` |
