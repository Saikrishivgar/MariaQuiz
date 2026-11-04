-- ============================================================================
-- MARIAQUIZ — PHASE 7: COMPLETE LIVE MULTIPLAYER & EXAM ENGINE MIGRATION
-- Migration: 20261103000400_phase7_live_multiplayer_and_exam_engine.sql
-- Purpose:
--   1. Extend `public.game_sessions` to support both:
--      - Mode A: Live Competition (`session_type = 'live_competition'`)
--      - Mode B: Exam Mode (`session_type = 'exam'`)
--      along with authoritative server timestamps (`question_deadline_at`,
--      `exam_deadline_at`), question lifecycle phases (`waiting`,
--      `question_open`, `question_closed`, `leaderboard`, `completed`),
--      configurable timers, and speed-bonus controls.
--   2. Extend `public.game_participants` with exam submission tracking
--      (`has_submitted_exam`, `submitted_exam_at`).
--   3. Provide atomic, server-authoritative PostgreSQL RPC functions for:
--      - Token verification (`verify_student_participant_token`)
--      - Live Competition answer grading with deadline enforcement
--        (`submit_participant_answer`)
--      - Exam Mode draft answer saving & final atomic exam grading
--        (`save_exam_draft_answer`, `submit_exam_session`)
--      - Projector & Student state snapshots that NEVER expose correct answers
--        before a question closes (`get_projector_session_snapshot`)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. EXTEND `public.game_sessions` FOR LIVE COMPETITION & EXAM MODE
-- ----------------------------------------------------------------------------
alter table public.game_sessions
  add column if not exists session_type text not null default 'live_competition'
    check (session_type in ('live_competition', 'exam')),
  add column if not exists question_phase text not null default 'waiting'
    check (question_phase in ('waiting', 'question_open', 'question_closed', 'leaderboard', 'completed')),
  add column if not exists question_time_limit_override_seconds integer
    check (
      question_time_limit_override_seconds is null
      or (question_time_limit_override_seconds between 5 and 600)
    ),
  add column if not exists speed_bonus_enabled boolean not null default true,
  add column if not exists exam_duration_seconds integer not null default 1800
    check (exam_duration_seconds between 60 and 14400),
  add column if not exists question_deadline_at timestamptz,
  add column if not exists exam_deadline_at timestamptz;

create index if not exists idx_game_sessions_session_type_status
  on public.game_sessions(session_type, status);

-- ----------------------------------------------------------------------------
-- 2. EXTEND `public.game_participants` FOR EXAM SUBMISSION TRACKING
-- ----------------------------------------------------------------------------
alter table public.game_participants
  add column if not exists has_submitted_exam boolean not null default false,
  add column if not exists submitted_exam_at timestamptz;

-- Enforce genuine PostgreSQL column-level SELECT security on `public.game_participants`
-- so `session_token_hash` is never readable via PostgREST or Realtime by `anon` or
-- `authenticated`, while explicitly granting the new Phase 7 exam tracking columns.
revoke select on public.game_participants from anon, authenticated;
grant select (
  id,
  session_id,
  nickname,
  score,
  streak,
  correct_count,
  is_connected,
  has_submitted_exam,
  submitted_exam_at,
  joined_at,
  last_seen_at
) on public.game_participants to anon, authenticated;

-- Allow host teachers to update or delete answers when managing sessions
drop policy if exists "Host teachers can manage session answers" on public.answers;
create policy "Host teachers can manage session answers"
  on public.answers
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.game_sessions s
      where s.id = answers.session_id
        and s.host_teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.game_sessions s
      where s.id = answers.session_id
        and s.host_teacher_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 3. STUDENT TOKEN VERIFICATION RPC (NO SERVICE ROLE KEY REQUIRED)
-- ----------------------------------------------------------------------------
create or replace function public.verify_student_participant_token(
  p_session_id uuid,
  p_participant_id uuid,
  p_token_hash text
)
returns table (
  participant_id uuid,
  session_id uuid,
  nickname text,
  score integer,
  streak integer,
  correct_count integer,
  has_submitted_exam boolean,
  submitted_exam_at timestamptz,
  joined_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_hash text := lower(trim(coalesce(p_token_hash, '')));
  v_participant public.game_participants%rowtype;
begin
  if v_clean_hash !~ '^[a-f0-9]{64}$' then
    return;
  end if;

  update public.game_participants gp
  set
    last_seen_at = now(),
    is_connected = true
  where gp.id = p_participant_id
    and gp.session_id = p_session_id
    and gp.session_token_hash = v_clean_hash
  returning * into v_participant;

  if not found then
    return;
  end if;

  return query
  select
    v_participant.id as participant_id,
    v_participant.session_id,
    v_participant.nickname,
    v_participant.score,
    v_participant.streak,
    v_participant.correct_count,
    v_participant.has_submitted_exam,
    v_participant.submitted_exam_at,
    v_participant.joined_at;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. UPGRADED LIVE COMPETITION ANSWER SUBMISSION RPC (DEADLINE + SPEED BONUS)
-- ----------------------------------------------------------------------------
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
  v_effective_limit_sec integer;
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

  if v_session.session_type <> 'live_competition' then
    raise exception 'Live answer submission is only allowed in Live Competition sessions.';
  end if;

  if v_session.question_phase <> 'question_open' then
    raise exception 'Question is closed for submissions.';
  end if;

  -- Enforce server-authoritative question deadline (with 2s network transport grace)
  if v_session.question_deadline_at is not null
     and now() > (v_session.question_deadline_at + interval '2 seconds') then
    raise exception 'Answer deadline has expired for this question.';
  end if;

  -- 2. Verify participant belongs to session and matches isolated token hash
  select *
  into v_participant
  from public.game_participants
  where id = p_participant_id
    and session_id = p_session_id
    and session_token_hash = lower(trim(p_token_hash))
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

  -- 4. Server-side correctness evaluation & configurable speed-weighted score calculation
  v_is_correct := (trim(p_selected_option_id) = trim(v_question.correct_option_id));

  if v_is_correct then
    v_new_streak := v_participant.streak + 1;
    if v_session.speed_bonus_enabled then
      v_effective_limit_sec := coalesce(
        v_session.question_time_limit_override_seconds,
        v_question.time_limit_seconds
      );
      v_time_limit_ms := greatest(v_effective_limit_sec * 1000, 1000);
      v_clamped_time_ms := least(greatest(p_response_time_ms, 0), v_time_limit_ms);
      v_speed_ratio := 1.0 - ((v_clamped_time_ms / v_time_limit_ms) * 0.5);
      v_points := round(v_question.points * v_speed_ratio)::integer;
    else
      v_points := v_question.points;
    end if;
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
    trim(p_selected_option_id),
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
-- 5. EXAM MODE: SAVE/CHANGE DRAFT ANSWER BEFORE FINAL SUBMISSION
-- ----------------------------------------------------------------------------
create or replace function public.save_exam_draft_answer(
  p_session_id uuid,
  p_participant_id uuid,
  p_token_hash text,
  p_question_id uuid,
  p_selected_option_id text
)
returns table (
  question_id uuid,
  selected_option_id text,
  saved_at timestamptz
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
  v_points integer;
  v_saved_at timestamptz := now();
begin
  select *
  into v_session
  from public.game_sessions
  where id = p_session_id
    and session_type = 'exam'
    and status = 'active';

  if not found then
    raise exception 'Exam session is not currently active.';
  end if;

  if v_session.exam_deadline_at is not null
     and now() > (v_session.exam_deadline_at + interval '2 seconds') then
    raise exception 'Exam time has expired.';
  end if;

  select *
  into v_participant
  from public.game_participants
  where id = p_participant_id
    and session_id = p_session_id
    and session_token_hash = lower(trim(p_token_hash))
  for update;

  if not found then
    raise exception 'Unauthorized participant session.';
  end if;

  if v_participant.has_submitted_exam then
    raise exception 'Exam has already been submitted and answers are locked.';
  end if;

  select *
  into v_question
  from public.questions
  where id = p_question_id
    and quiz_id = v_session.quiz_id;

  if not found then
    raise exception 'Question does not belong to this exam.';
  end if;

  v_is_correct := (trim(p_selected_option_id) = trim(v_question.correct_option_id));
  v_points := case when v_is_correct then v_question.points else 0 end;

  insert into public.answers (
    session_id,
    participant_id,
    question_id,
    selected_option_id,
    is_correct,
    response_time_ms,
    points_awarded,
    submitted_at
  )
  values (
    p_session_id,
    p_participant_id,
    p_question_id,
    trim(p_selected_option_id),
    v_is_correct,
    0,
    v_points,
    v_saved_at
  )
  on conflict (session_id, participant_id, question_id)
  do update set
    selected_option_id = excluded.selected_option_id,
    is_correct = excluded.is_correct,
    points_awarded = excluded.points_awarded,
    submitted_at = excluded.submitted_at;

  update public.game_participants
  set last_seen_at = v_saved_at
  where id = p_participant_id;

  return query
  select
    p_question_id as question_id,
    trim(p_selected_option_id) as selected_option_id,
    v_saved_at as saved_at;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. EXAM MODE: ATOMIC FINAL EXAM SUBMISSION & SERVER GRADING RPC
-- ----------------------------------------------------------------------------
create or replace function public.submit_exam_session(
  p_session_id uuid,
  p_participant_id uuid,
  p_token_hash text,
  p_answers jsonb default '[]'::jsonb
)
returns table (
  participant_id uuid,
  total_score integer,
  max_possible_score integer,
  correct_count integer,
  total_questions integer,
  submitted_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.game_sessions%rowtype;
  v_participant public.game_participants%rowtype;
  v_question public.questions%rowtype;
  v_item jsonb;
  v_q_id uuid;
  v_sel_opt text;
  v_is_correct boolean;
  v_pts integer;
  v_total_score integer := 0;
  v_correct_count integer := 0;
  v_max_score integer := 0;
  v_total_questions integer := 0;
  v_now timestamptz := now();
begin
  select *
  into v_session
  from public.game_sessions
  where id = p_session_id
    and session_type = 'exam';

  if not found then
    raise exception 'Exam session not found.';
  end if;

  if v_session.status not in ('active', 'paused', 'completed') then
    raise exception 'Exam session has not started yet.';
  end if;

  select *
  into v_participant
  from public.game_participants
  where id = p_participant_id
    and session_id = p_session_id
    and session_token_hash = lower(trim(p_token_hash))
  for update;

  if not found then
    raise exception 'Unauthorized participant session.';
  end if;

  if v_participant.has_submitted_exam then
    raise exception 'Exam has already been submitted.';
  end if;

  -- If the exam is still within the allowed deadline window (including a 10s
  -- auto-submit grace window on timer expiration), apply any final answer map
  if p_answers is not null
     and jsonb_typeof(p_answers) = 'array'
     and v_session.status = 'active'
     and (
       v_session.exam_deadline_at is null
       or v_now <= (v_session.exam_deadline_at + interval '10 seconds')
     )
  then
    for v_item in select * from jsonb_array_elements(p_answers)
    loop
      begin
        v_q_id := (v_item ->> 'questionId')::uuid;
        v_sel_opt := trim(coalesce(v_item ->> 'selectedOptionId', ''));
      exception when others then
        v_q_id := null;
        v_sel_opt := '';
      end;

      if v_q_id is not null and char_length(v_sel_opt) > 0 then
        select *
        into v_question
        from public.questions
        where id = v_q_id
          and quiz_id = v_session.quiz_id;

        if found then
          v_is_correct := (v_sel_opt = trim(v_question.correct_option_id));
          v_pts := case when v_is_correct then v_question.points else 0 end;

          insert into public.answers (
            session_id,
            participant_id,
            question_id,
            selected_option_id,
            is_correct,
            response_time_ms,
            points_awarded,
            submitted_at
          )
          values (
            p_session_id,
            p_participant_id,
            v_q_id,
            v_sel_opt,
            v_is_correct,
            0,
            v_pts,
            v_now
          )
          on conflict (session_id, participant_id, question_id)
          do update set
            selected_option_id = excluded.selected_option_id,
            is_correct = excluded.is_correct,
            points_awarded = excluded.points_awarded,
            submitted_at = excluded.submitted_at;
        end if;
      end if;
    end loop;
  end if;

  -- Compute authoritative totals across all quiz questions and participant answers
  select
    count(*)::integer,
    coalesce(sum(q.points), 0)::integer
  into v_total_questions, v_max_score
  from public.questions q
  where q.quiz_id = v_session.quiz_id;

  select
    coalesce(sum(a.points_awarded), 0)::integer,
    coalesce(sum(case when a.is_correct then 1 else 0 end), 0)::integer
  into v_total_score, v_correct_count
  from public.answers a
  where a.session_id = p_session_id
    and a.participant_id = p_participant_id;

  update public.game_participants
  set
    score = v_total_score,
    correct_count = v_correct_count,
    has_submitted_exam = true,
    submitted_exam_at = v_now,
    last_seen_at = v_now
  where id = p_participant_id;

  return query
  select
    p_participant_id as participant_id,
    v_total_score as total_score,
    v_max_score as max_possible_score,
    v_correct_count as correct_count,
    v_total_questions as total_questions,
    v_now as submitted_at;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. SANITIZED STUDENT & PROJECTOR QUESTION / STATE SNAPSHOT RPCS
-- ----------------------------------------------------------------------------
create or replace function public.get_student_exam_questions(
  p_session_id uuid,
  p_participant_id uuid,
  p_token_hash text
)
returns table (
  question_id uuid,
  quiz_id uuid,
  order_index integer,
  question_type public.question_type,
  question_text text,
  media_url text,
  options jsonb,
  time_limit_seconds integer,
  points integer,
  saved_selected_option_id text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.game_sessions%rowtype;
  v_participant public.game_participants%rowtype;
begin
  select *
  into v_session
  from public.game_sessions
  where id = p_session_id
    and session_type = 'exam'
    and status in ('active', 'paused', 'completed');

  if not found then
    return;
  end if;

  select *
  into v_participant
  from public.game_participants
  where id = p_participant_id
    and session_id = p_session_id
    and session_token_hash = lower(trim(p_token_hash));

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
    q.points,
    a.selected_option_id as saved_selected_option_id
  from public.questions q
  left join public.answers a
    on a.session_id = p_session_id
   and a.participant_id = p_participant_id
   and a.question_id = q.id
  where q.quiz_id = v_session.quiz_id
  order by q.order_index asc;
end;
$$;

-- Returns the revealed question result & answer distribution ONLY AFTER the
-- question is closed (`question_phase in ('question_closed', 'leaderboard', 'completed')`).
-- Never returns `correct_option_id` while `question_phase = 'question_open'`.
create or replace function public.get_closed_question_reveal(p_session_id uuid)
returns table (
  question_id uuid,
  order_index integer,
  correct_option_id text,
  explanation text,
  option_counts jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.game_sessions%rowtype;
  v_question public.questions%rowtype;
  v_counts jsonb;
begin
  select *
  into v_session
  from public.game_sessions
  where id = p_session_id
    and (
      question_phase in ('question_closed', 'leaderboard', 'completed')
      or status = 'completed'
    );

  if not found then
    return;
  end if;

  select *
  into v_question
  from public.questions
  where quiz_id = v_session.quiz_id
    and order_index = v_session.current_question_index
  limit 1;

  if not found then
    return;
  end if;

  select coalesce(
    jsonb_object_agg(t.selected_option_id, t.cnt),
    '{}'::jsonb
  )
  into v_counts
  from (
    select a.selected_option_id, count(*)::integer as cnt
    from public.answers a
    where a.session_id = p_session_id
      and a.question_id = v_question.id
    group by a.selected_option_id
  ) t;

  return query
  select
    v_question.id as question_id,
    v_question.order_index,
    v_question.correct_option_id,
    v_question.explanation,
    v_counts as option_counts;
end;
$$;

-- Returns public session metadata (quiz title & total question count) for lobby/projector/student
create or replace function public.get_public_session_overview(p_session_id uuid)
returns table (
  session_id uuid,
  quiz_id uuid,
  quiz_title text,
  total_questions integer,
  game_pin text,
  session_type text,
  mode public.game_mode,
  status public.game_session_status,
  question_phase text,
  current_question_index integer,
  question_time_limit_override_seconds integer,
  speed_bonus_enabled boolean,
  exam_duration_seconds integer,
  question_started_at timestamptz,
  question_deadline_at timestamptz,
  exam_deadline_at timestamptz,
  allow_late_join boolean,
  started_at timestamptz,
  ended_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select
    s.id as session_id,
    s.quiz_id,
    q.title as quiz_title,
    (select count(*)::integer from public.questions fq where fq.quiz_id = s.quiz_id) as total_questions,
    s.game_pin,
    s.session_type,
    s.mode,
    s.status,
    s.question_phase,
    s.current_question_index,
    s.question_time_limit_override_seconds,
    s.speed_bonus_enabled,
    s.exam_duration_seconds,
    s.question_started_at,
    s.question_deadline_at,
    s.exam_deadline_at,
    s.allow_late_join,
    s.started_at,
    s.ended_at
  from public.game_sessions s
  join public.quizzes q on q.id = s.quiz_id
  where s.id = p_session_id;
end;
$$;

-- Returns the student's own submission for the active Live Competition question
-- so page refreshes preserve locked-in state. Strictly redacts `is_correct` and
-- `points_awarded` (returns NULL) while `question_phase = 'question_open'`.
create or replace function public.get_student_current_question_submission(
  p_session_id uuid,
  p_participant_id uuid,
  p_token_hash text
)
returns table (
  question_id uuid,
  selected_option_id text,
  is_correct boolean,
  points_awarded integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.game_sessions%rowtype;
  v_participant public.game_participants%rowtype;
  v_question public.questions%rowtype;
  v_answer public.answers%rowtype;
  v_can_reveal boolean;
begin
  select *
  into v_session
  from public.game_sessions
  where id = p_session_id
    and session_type = 'live_competition'
    and status in ('active', 'paused', 'completed');

  if not found then
    return;
  end if;

  select *
  into v_participant
  from public.game_participants
  where id = p_participant_id
    and session_id = p_session_id
    and session_token_hash = lower(trim(coalesce(p_token_hash, '')));

  if not found then
    return;
  end if;

  select *
  into v_question
  from public.questions
  where quiz_id = v_session.quiz_id
    and order_index = v_session.current_question_index
  limit 1;

  if not found then
    return;
  end if;

  select *
  into v_answer
  from public.answers
  where session_id = p_session_id
    and participant_id = p_participant_id
    and question_id = v_question.id
  limit 1;

  if not found then
    return;
  end if;

  v_can_reveal := (
    v_session.question_phase in ('question_closed', 'leaderboard', 'completed')
    or v_session.status = 'completed'
  );

  return query
  select
    v_question.id as question_id,
    v_answer.selected_option_id,
    case when v_can_reveal then v_answer.is_correct else null::boolean end as is_correct,
    case when v_can_reveal then v_answer.points_awarded else null::integer end as points_awarded;
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. LOCK DOWN & GRANT EXECUTION PERMISSIONS ON PHASE 7 RPCS
-- ----------------------------------------------------------------------------
revoke all on function public.verify_student_participant_token(uuid, uuid, text) from public;
grant execute on function public.verify_student_participant_token(uuid, uuid, text) to anon, authenticated, service_role;

revoke all on function public.submit_participant_answer(uuid, uuid, text, uuid, text, integer) from public;
grant execute on function public.submit_participant_answer(uuid, uuid, text, uuid, text, integer) to anon, authenticated, service_role;

revoke all on function public.save_exam_draft_answer(uuid, uuid, text, uuid, text) from public;
grant execute on function public.save_exam_draft_answer(uuid, uuid, text, uuid, text) to anon, authenticated, service_role;

revoke all on function public.submit_exam_session(uuid, uuid, text, jsonb) from public;
grant execute on function public.submit_exam_session(uuid, uuid, text, jsonb) to anon, authenticated, service_role;

revoke all on function public.get_student_exam_questions(uuid, uuid, text) from public;
grant execute on function public.get_student_exam_questions(uuid, uuid, text) to anon, authenticated, service_role;

revoke all on function public.get_closed_question_reveal(uuid) from public;
grant execute on function public.get_closed_question_reveal(uuid) to anon, authenticated, service_role;

revoke all on function public.get_public_session_overview(uuid) from public;
grant execute on function public.get_public_session_overview(uuid) to anon, authenticated, service_role;

revoke all on function public.get_student_current_question_submission(uuid, uuid, text) from public;
grant execute on function public.get_student_current_question_submission(uuid, uuid, text) to anon, authenticated, service_role;

-- Notify PostgREST to reload its schema cache immediately so new columns and RPCs
-- (`exam_duration_seconds`, `session_type`, `question_phase`, etc.) are recognized
-- without requiring a project restart.
notify pgrst, 'reload schema';

