-- ============================================================================
-- MARIAQUIZ — PHASE 3 COMPLETE DATABASE ARCHITECTURE & SECURITY MIGRATION
-- Migration: 20261103000100_phase3_complete_database_architecture.sql
-- Tables Covered:
--   1. profiles (extended from Phase 2 with updated_at trigger & indexes)
--   2. classrooms
--   3. quizzes
--   4. questions (strictly isolated so correct answers are never exposed publicly)
--   5. game_sessions
--   6. game_participants
--   7. teams
--   8. team_members
--   9. answers (unique constraint preventing duplicate submissions + server grading)
--  10. achievements
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Additional Enumerated Types & Shared Trigger Functions
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'question_type') then
    create type public.question_type as enum ('multiple_choice', 'true_false');
  end if;

  if not exists (select 1 from pg_type where typname = 'game_mode') then
    create type public.game_mode as enum ('individual', 'team');
  end if;
end
$$;

create or replace function public.set_updated_at_timestamp()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. PROFILES (Enhancements & Triggers on Phase 2 `public.profiles`)
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists avatar_url text;

create index if not exists idx_profiles_role
  on public.profiles(role);

drop trigger if exists set_profiles_updated_at on public.profiles;
create trigger set_profiles_updated_at
  before update on public.profiles
  for each row execute procedure public.set_updated_at_timestamp();

-- ----------------------------------------------------------------------------
-- 2. CLASSROOMS (Teacher-Owned Academic Cohorts)
-- ----------------------------------------------------------------------------
create table if not exists public.classrooms (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 120),
  subject text,
  grade_level text,
  join_code text not null unique check (join_code ~ '^[A-Z0-9]{6,8}$'),
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_classrooms_teacher_id
  on public.classrooms(teacher_id);

create index if not exists idx_classrooms_join_code
  on public.classrooms(join_code);

drop trigger if exists set_classrooms_updated_at on public.classrooms;
create trigger set_classrooms_updated_at
  before update on public.classrooms
  for each row execute procedure public.set_updated_at_timestamp();

alter table public.classrooms enable row level security;

create policy "Teachers can view own classrooms"
  on public.classrooms
  for select
  to authenticated
  using (auth.uid() = teacher_id);

create policy "Teachers can create own classrooms"
  on public.classrooms
  for insert
  to authenticated
  with check (auth.uid() = teacher_id);

create policy "Teachers can update own classrooms"
  on public.classrooms
  for update
  to authenticated
  using (auth.uid() = teacher_id)
  with check (auth.uid() = teacher_id);

create policy "Teachers can delete own classrooms"
  on public.classrooms
  for delete
  to authenticated
  using (auth.uid() = teacher_id);

-- ----------------------------------------------------------------------------
-- 3. QUIZZES (Teacher-Owned Assessment Definitions)
-- ----------------------------------------------------------------------------
create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  classroom_id uuid references public.classrooms(id) on delete set null,
  title text not null check (char_length(trim(title)) between 2 and 200),
  description text,
  category text,
  is_published boolean not null default false,
  shuffle_questions boolean not null default false,
  shuffle_options boolean not null default false,
  default_time_limit_seconds integer not null default 30 check (default_time_limit_seconds between 5 and 600),
  default_points integer not null default 1000 check (default_points between 100 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_quizzes_teacher_id
  on public.quizzes(teacher_id);

create index if not exists idx_quizzes_classroom_id
  on public.quizzes(classroom_id);

create index if not exists idx_quizzes_is_published
  on public.quizzes(is_published);

drop trigger if exists set_quizzes_updated_at on public.quizzes;
create trigger set_quizzes_updated_at
  before update on public.quizzes
  for each row execute procedure public.set_updated_at_timestamp();

alter table public.quizzes enable row level security;

create policy "Teachers can view own quizzes"
  on public.quizzes
  for select
  to authenticated
  using (auth.uid() = teacher_id);

create policy "Teachers can create own quizzes"
  on public.quizzes
  for insert
  to authenticated
  with check (auth.uid() = teacher_id);

create policy "Teachers can update own quizzes"
  on public.quizzes
  for update
  to authenticated
  using (auth.uid() = teacher_id)
  with check (auth.uid() = teacher_id);

create policy "Teachers can delete own quizzes"
  on public.quizzes
  for delete
  to authenticated
  using (auth.uid() = teacher_id);

-- ----------------------------------------------------------------------------
-- 4. QUESTIONS (Strictly Teacher-Protected; Correct Answers Never Public)
-- ----------------------------------------------------------------------------
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  order_index integer not null check (order_index >= 0),
  question_type public.question_type not null default 'multiple_choice',
  question_text text not null check (char_length(trim(question_text)) >= 1),
  media_url text,
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  correct_option_id text not null check (char_length(trim(correct_option_id)) >= 1),
  explanation text,
  time_limit_seconds integer not null default 30 check (time_limit_seconds between 5 and 600),
  points integer not null default 1000 check (points between 0 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_questions_quiz_order unique (quiz_id, order_index)
);

create index if not exists idx_questions_quiz_id_order
  on public.questions(quiz_id, order_index);

drop trigger if exists set_questions_updated_at on public.questions;
create trigger set_questions_updated_at
  before update on public.questions
  for each row execute procedure public.set_updated_at_timestamp();

alter table public.questions enable row level security;

-- IMPORTANT: Only the owning teacher can directly query `public.questions`.
-- Anonymous/student clients have NO direct SELECT policy on `public.questions`,
-- preventing any inspection of `correct_option_id` or `explanation`.
create policy "Teachers can view own quiz questions"
  on public.questions
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.teacher_id = auth.uid()
    )
  );

create policy "Teachers can insert own quiz questions"
  on public.questions
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.teacher_id = auth.uid()
    )
  );

create policy "Teachers can update own quiz questions"
  on public.questions
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.teacher_id = auth.uid()
    )
  );

create policy "Teachers can delete own quiz questions"
  on public.questions
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.quizzes q
      where q.id = questions.quiz_id
        and q.teacher_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 5. GAME_SESSIONS (Live Multiplayer Sessions with 6-Digit PIN)
-- ----------------------------------------------------------------------------
create table if not exists public.game_sessions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete restrict,
  classroom_id uuid references public.classrooms(id) on delete set null,
  host_teacher_id uuid not null references public.profiles(id) on delete cascade,
  game_pin text not null check (game_pin ~ '^[0-9]{6}$'),
  mode public.game_mode not null default 'individual',
  status public.game_session_status not null default 'lobby',
  current_question_index integer not null default 0 check (current_question_index >= 0),
  question_started_at timestamptz,
  allow_late_join boolean not null default true,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Active sessions (lobby, active, paused) must have a globally unique 6-digit PIN
create unique index if not exists idx_game_sessions_active_pin
  on public.game_sessions(game_pin)
  where status in ('lobby', 'active', 'paused');

create index if not exists idx_game_sessions_host_teacher_id
  on public.game_sessions(host_teacher_id);

create index if not exists idx_game_sessions_quiz_id
  on public.game_sessions(quiz_id);

create index if not exists idx_game_sessions_status
  on public.game_sessions(status);

drop trigger if exists set_game_sessions_updated_at on public.game_sessions;
create trigger set_game_sessions_updated_at
  before update on public.game_sessions
  for each row execute procedure public.set_updated_at_timestamp();

alter table public.game_sessions enable row level security;

create policy "Teachers can manage own hosted game sessions"
  on public.game_sessions
  for all
  to authenticated
  using (auth.uid() = host_teacher_id)
  with check (auth.uid() = host_teacher_id);

create policy "Anyone can view active or lobby game session metadata"
  on public.game_sessions
  for select
  to anon, authenticated
  using (status in ('lobby', 'active', 'paused', 'completed'));

-- ----------------------------------------------------------------------------
-- 6. GAME_PARTICIPANTS (Accountless Student Sessions via PIN + Nickname)
-- ----------------------------------------------------------------------------
create table if not exists public.game_participants (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.game_sessions(id) on delete cascade,
  nickname text not null check (char_length(trim(nickname)) between 2 and 24),
  session_token_hash text not null check (char_length(session_token_hash) >= 32),
  score integer not null default 0 check (score >= 0),
  streak integer not null default 0 check (streak >= 0),
  correct_count integer not null default 0 check (correct_count >= 0),
  is_connected boolean not null default true,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint uq_game_participants_session_nickname unique (session_id, nickname)
);

create index if not exists idx_game_participants_session_score
  on public.game_participants(session_id, score desc, joined_at asc);

create index if not exists idx_game_participants_token_hash
  on public.game_participants(session_token_hash);

alter table public.game_participants enable row level security;

create policy "Host teachers can manage session participants"
  on public.game_participants
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.game_sessions s
      where s.id = game_participants.session_id
        and s.host_teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.game_sessions s
      where s.id = game_participants.session_id
        and s.host_teacher_id = auth.uid()
    )
  );

-- Revoke direct reading of `session_token_hash` from `anon` role so students
-- can never inspect another participant's session token hash.
revoke select (session_token_hash) on public.game_participants from anon;

create policy "Participants can view public leaderboard fields in session"
  on public.game_participants
  for select
  to anon, authenticated
  using (true);

-- ----------------------------------------------------------------------------
-- 7. TEAMS (Multiplayer Team Mode Cohorts per Session)
-- ----------------------------------------------------------------------------
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.game_sessions(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 40),
  color_hex text not null default '#312e81' check (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  total_score integer not null default 0 check (total_score >= 0),
  created_at timestamptz not null default now(),
  constraint uq_teams_session_name unique (session_id, name)
);

create index if not exists idx_teams_session_id
  on public.teams(session_id, total_score desc);

alter table public.teams enable row level security;

create policy "Host teachers can manage session teams"
  on public.teams
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.game_sessions s
      where s.id = teams.session_id
        and s.host_teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.game_sessions s
      where s.id = teams.session_id
        and s.host_teacher_id = auth.uid()
    )
  );

create policy "Session viewers can read teams"
  on public.teams
  for select
  to anon, authenticated
  using (true);

-- ----------------------------------------------------------------------------
-- 8. TEAM_MEMBERS (Participant-to-Team Assignment per Session)
-- ----------------------------------------------------------------------------
create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  participant_id uuid not null references public.game_participants(id) on delete cascade,
  session_id uuid not null references public.game_sessions(id) on delete cascade,
  joined_at timestamptz not null default now(),
  constraint uq_team_members_session_participant unique (session_id, participant_id)
);

create index if not exists idx_team_members_team_id
  on public.team_members(team_id);

create index if not exists idx_team_members_participant_id
  on public.team_members(participant_id);

create index if not exists idx_team_members_session_id
  on public.team_members(session_id);

alter table public.team_members enable row level security;

create policy "Host teachers can manage team members"
  on public.team_members
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.game_sessions s
      where s.id = team_members.session_id
        and s.host_teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.game_sessions s
      where s.id = team_members.session_id
        and s.host_teacher_id = auth.uid()
    )
  );

create policy "Session viewers can read team members"
  on public.team_members
  for select
  to anon, authenticated
  using (true);

-- ----------------------------------------------------------------------------
-- 9. ANSWERS (Server-Validated Submissions; Duplicate-Protected)
-- ----------------------------------------------------------------------------
create table if not exists public.answers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.game_sessions(id) on delete cascade,
  participant_id uuid not null references public.game_participants(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  selected_option_id text not null check (char_length(trim(selected_option_id)) >= 1),
  is_correct boolean not null,
  response_time_ms integer not null check (response_time_ms >= 0),
  points_awarded integer not null default 0 check (points_awarded >= 0),
  submitted_at timestamptz not null default now(),
  -- Strictly prevents duplicate submissions for the same question by a participant
  constraint uq_answers_session_participant_question unique (session_id, participant_id, question_id)
);

create index if not exists idx_answers_session_question
  on public.answers(session_id, question_id);

create index if not exists idx_answers_participant_id
  on public.answers(participant_id);

alter table public.answers enable row level security;

-- Only the hosting teacher can query session answers directly.
-- Students cannot directly insert/spoof `is_correct` or `points_awarded`;
-- all student submissions go through server-side validation (`submit_participant_answer`).
create policy "Host teachers can view session answers"
  on public.answers
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.game_sessions s
      where s.id = answers.session_id
        and s.host_teacher_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 10. ACHIEVEMENTS (In-Session Badges & Milestones)
-- ----------------------------------------------------------------------------
create table if not exists public.achievements (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.game_sessions(id) on delete cascade,
  participant_id uuid not null references public.game_participants(id) on delete cascade,
  code text not null check (char_length(trim(code)) between 2 and 64),
  title text not null check (char_length(trim(title)) between 2 and 100),
  description text,
  awarded_at timestamptz not null default now(),
  constraint uq_achievements_session_participant_code unique (session_id, participant_id, code)
);

create index if not exists idx_achievements_session_participant
  on public.achievements(session_id, participant_id);

alter table public.achievements enable row level security;

create policy "Host teachers can manage session achievements"
  on public.achievements
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.game_sessions s
      where s.id = achievements.session_id
        and s.host_teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.game_sessions s
      where s.id = achievements.session_id
        and s.host_teacher_id = auth.uid()
    )
  );

create policy "Session viewers can read awarded achievements"
  on public.achievements
  for select
  to anon, authenticated
  using (true);

-- ----------------------------------------------------------------------------
-- 11. SANITIZED STUDENT QUESTION VIEW / RPC & SERVER-SIDE SCORING FUNCTIONS
-- ----------------------------------------------------------------------------

-- Returns the currently active question for a game session WITHOUT exposing
-- `correct_option_id` or `explanation`.
create or replace function public.get_active_session_question(p_session_id uuid)
returns table (
  question_id uuid,
  quiz_id uuid,
  order_index integer,
  question_type public.question_type,
  question_text text,
  media_url text,
  options jsonb,
  time_limit_seconds integer,
  points integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.game_sessions%rowtype;
begin
  select *
  into v_session
  from public.game_sessions
  where id = p_session_id
    and status in ('active', 'paused');

  if not found then
    return;
  end if;

  return query
  select
    q.id as question_id,
    q.quiz_id,
    q.order_index,
    q.question_type,
    q.question_text,
    q.media_url,
    q.options,
    q.time_limit_seconds,
    q.points
  from public.questions q
  where q.quiz_id = v_session.quiz_id
    and q.order_index = v_session.current_question_index
  limit 1;
end;
$$;

-- Server-side answer validation & score calculation RPC.
-- Verifies student session token hash, prevents duplicate submissions,
-- computes speed + streak points on the server, and updates leaderboards atomically.
create or replace function public.submit_participant_answer(
  p_session_id uuid,
  p_participant_id uuid,
  p_token_hash text,
  p_question_id uuid,
  p_selected_option_id text,
  p_response_time_ms integer
)
returns table (
  answer_id uuid,
  is_correct boolean,
  points_awarded integer,
  new_total_score integer,
  new_streak integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.game_sessions%rowtype;
  v_participant public.game_participants%rowtype;
  v_question public.questions%rowtype;
  v_is_correct boolean;
  v_time_limit_ms numeric;
  v_clamped_time_ms numeric;
  v_speed_ratio numeric;
  v_points integer := 0;
  v_new_streak integer := 0;
  v_new_score integer := 0;
  v_answer_id uuid;
  v_team_id uuid;
begin
  -- 1. Verify active game session
  select *
  into v_session
  from public.game_sessions
  where id = p_session_id
    and status = 'active';

  if not found then
    raise exception 'Game session is not currently active.';
  end if;

  -- 2. Verify participant belongs to session and matches isolated token hash
  select *
  into v_participant
  from public.game_participants
  where id = p_participant_id
    and session_id = p_session_id
    and session_token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'Invalid participant session or unauthorized token.';
  end if;

  -- 3. Verify question belongs to session quiz and matches current question index
  select *
  into v_question
  from public.questions
  where id = p_question_id
    and quiz_id = v_session.quiz_id
    and order_index = v_session.current_question_index;

  if not found then
    raise exception 'Question is not active for this game session.';
  end if;

  -- 4. Server-side correctness evaluation & time-weighted score calculation
  v_is_correct := (trim(p_selected_option_id) = trim(v_question.correct_option_id));

  if v_is_correct then
    v_new_streak := v_participant.streak + 1;
    v_time_limit_ms := greatest(v_question.time_limit_seconds * 1000, 1000);
    v_clamped_time_ms := least(greatest(p_response_time_ms, 0), v_time_limit_ms);
    v_speed_ratio := 1.0 - ((v_clamped_time_ms / v_time_limit_ms) * 0.5);
    v_points := round(v_question.points * v_speed_ratio)::integer;
  else
    v_new_streak := 0;
    v_points := 0;
  end if;

  -- 5. Insert answer (unique constraint prevents duplicate submissions)
  insert into public.answers (
    session_id,
    participant_id,
    question_id,
    selected_option_id,
    is_correct,
    response_time_ms,
    points_awarded
  )
  values (
    p_session_id,
    p_participant_id,
    p_question_id,
    p_selected_option_id,
    v_is_correct,
    greatest(p_response_time_ms, 0),
    v_points
  )
  returning id into v_answer_id;

  -- 6. Update participant score and streak
  v_new_score := v_participant.score + v_points;

  update public.game_participants
  set
    score = v_new_score,
    streak = v_new_streak,
    correct_count = correct_count + (case when v_is_correct then 1 else 0 end),
    last_seen_at = now()
  where id = p_participant_id;

  -- 7. If participant belongs to a team, increment team total_score
  if v_session.mode = 'team' and v_points > 0 then
    select tm.team_id
    into v_team_id
    from public.team_members tm
    where tm.session_id = p_session_id
      and tm.participant_id = p_participant_id;

    if v_team_id is not null then
      update public.teams
      set total_score = total_score + v_points
      where id = v_team_id;
    end if;
  end if;

  -- 8. Award streak achievements automatically
  if v_new_streak = 3 then
    insert into public.achievements (session_id, participant_id, code, title, description)
    values (p_session_id, p_participant_id, 'streak_3', '3x Streak', 'Answered 3 questions correctly in a row!')
    on conflict (session_id, participant_id, code) do nothing;
  elsif v_new_streak = 5 then
    insert into public.achievements (session_id, participant_id, code, title, description)
    values (p_session_id, p_participant_id, 'streak_5', 'Unstoppable 5x', 'Answered 5 questions correctly in a row!')
    on conflict (session_id, participant_id, code) do nothing;
  end if;

  return query
  select
    v_answer_id,
    v_is_correct,
    v_points,
    v_new_score,
    v_new_streak;
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. SUPABASE REALTIME PUBLICATION CONFIGURATION
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.game_sessions;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.game_participants;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.teams;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.achievements;
    exception when duplicate_object then null;
    end;
  end if;
end
$$;

