-- ============================================================================
-- MARIAQUIZ — PHASE 8: CONCURRENCY, SYNCHRONIZATION & PERFORMANCE HARDENING
-- Migration: 20261103000500_phase8_concurrency_sync_and_performance.sql
-- Purpose:
--   1. Eliminate O(N^2) Realtime/WAL write storms by updating `last_seen_at`
--      inside `verify_student_participant_token` only when stale (> 45s) or
--      when reconnecting from `is_connected = false`.
--   2. Serialize colliding duplicate-nickname joins with transaction-scoped
--      PostgreSQL advisory locks (`pg_advisory_xact_lock`) while locking
--      `game_sessions` with `FOR SHARE` so unique nicknames join in parallel.
--   3. Add monotonic `state_version` counter + trigger on `public.game_sessions`.
--   4. Add atomic `finalize_exam_session_participants` RPC for race-free exam
--      session completion without N+1 loops.
--   5. Add composite performance indexes for live leaderboard, answer
--      distribution aggregation, and active PIN lookup.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. MONOTONIC `state_version` ON `public.game_sessions`
-- ----------------------------------------------------------------------------
alter table public.game_sessions
  add column if not exists state_version bigint not null default 1;

create or replace function public.bump_game_session_state_version()
returns trigger
language plpgsql
as $$
begin
  new.state_version = coalesce(old.state_version, 0) + 1;
  return new;
end;
$$;

drop trigger if exists trg_bump_game_session_state_version on public.game_sessions;
create trigger trg_bump_game_session_state_version
  before update on public.game_sessions
  for each row execute procedure public.bump_game_session_state_version();

-- ----------------------------------------------------------------------------
-- 2. READ-OPTIMIZED `verify_student_participant_token` (NO WRITE AMPLIFICATION)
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

  select *
  into v_participant
  from public.game_participants gp
  where gp.id = p_participant_id
    and gp.session_id = p_session_id
    and gp.session_token_hash = v_clean_hash;

  if not found then
    return;
  end if;

  -- Only write when heartbeat is older than 45 seconds or participant was offline
  -- to eliminate per-read row locks, WAL churn, and Realtime broadcast storms.
  if v_participant.is_connected is distinct from true
     or v_participant.last_seen_at is null
     or v_participant.last_seen_at < (now() - interval '45 seconds') then
    update public.game_participants gp
    set
      last_seen_at = now(),
      is_connected = true
    where gp.id = v_participant.id
      and gp.session_id = v_participant.session_id
    returning * into v_participant;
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
-- 3. RACE-FREE `register_student_participant` WITH ADVISORY LOCKING
-- ----------------------------------------------------------------------------
create or replace function public.register_student_participant(
  p_game_pin text,
  p_nickname text,
  p_token_hash text
)
returns table (
  participant_id uuid,
  session_id uuid,
  game_pin text,
  nickname text,
  joined_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_pin text := trim(coalesce(p_game_pin, ''));
  v_clean_nickname text := regexp_replace(trim(coalesce(p_nickname, '')), '\s+', ' ', 'g');
  v_clean_hash text := lower(trim(coalesce(p_token_hash, '')));
  v_session public.game_sessions%rowtype;
  v_inserted public.game_participants%rowtype;
begin
  if v_clean_pin !~ '^[0-9]{6}$' then
    raise exception 'Invalid game PIN: must be a 6-digit number.';
  end if;

  if char_length(v_clean_nickname) < 2 or char_length(v_clean_nickname) > 24 then
    raise exception 'Invalid nickname: must be between 2 and 24 characters.';
  end if;

  if v_clean_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid participant session token hash.';
  end if;

  -- FOR SHARE permits unlimited concurrent student joins while blocking session deletion
  select *
  into v_session
  from public.game_sessions s
  where s.game_pin = v_clean_pin
    and s.status in ('lobby', 'active', 'paused')
  limit 1
  for share;

  if not found then
    raise exception 'No active game session found for the provided PIN.';
  end if;

  if v_session.status <> 'lobby' and not v_session.allow_late_join then
    raise exception 'This game session has already started and does not allow late joining.';
  end if;

  -- Serialize only identical (session, lowercase nickname) pairs; distinct nicknames run in parallel
  perform pg_advisory_xact_lock(
    hashtext('mariaquiz:join:' || v_session.id::text || ':' || lower(v_clean_nickname))
  );

  if exists (
    select 1
    from public.game_participants gp
    where gp.session_id = v_session.id
      and lower(trim(gp.nickname)) = lower(v_clean_nickname)
  ) then
    raise exception 'Nickname is already taken in this game session.';
  end if;

  begin
    insert into public.game_participants (
      session_id,
      nickname,
      session_token_hash,
      score,
      streak,
      correct_count,
      is_connected
    )
    values (
      v_session.id,
      v_clean_nickname,
      v_clean_hash,
      0,
      0,
      0,
      true
    )
    returning * into v_inserted;
  exception when unique_violation then
    raise exception 'Nickname is already taken in this game session.';
  end;

  return query
  select
    v_inserted.id as participant_id,
    v_inserted.session_id,
    v_session.game_pin,
    v_inserted.nickname,
    v_inserted.joined_at;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. ATOMIC EXAM SESSION FINALIZATION RPC (ELIMINATES N+1 RACE WITH AUTO-SUBMIT)
-- ----------------------------------------------------------------------------
create or replace function public.finalize_exam_session_participants(
  p_session_id uuid,
  p_host_teacher_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.game_sessions%rowtype;
  v_finalized_count integer := 0;
  v_now timestamptz := now();
begin
  select *
  into v_session
  from public.game_sessions
  where id = p_session_id
    and host_teacher_id = p_host_teacher_id
  for update;

  if not found then
    raise exception 'Exam session not found or unauthorized host teacher.';
  end if;

  if v_session.session_type <> 'exam' then
    return 0;
  end if;

  with target_participants as (
    select gp.id
    from public.game_participants gp
    where gp.session_id = p_session_id
      and gp.has_submitted_exam = false
    for update
  ),
  aggregated_answers as (
    select
      a.participant_id,
      coalesce(sum(a.points_awarded), 0)::integer as total_score,
      coalesce(sum(case when a.is_correct then 1 else 0 end), 0)::integer as correct_count
    from public.answers a
    where a.session_id = p_session_id
    group by a.participant_id
  )
  update public.game_participants gp
  set
    score = coalesce(agg.total_score, 0),
    correct_count = coalesce(agg.correct_count, 0),
    has_submitted_exam = true,
    submitted_exam_at = v_now,
    last_seen_at = v_now
  from target_participants tp
  left join aggregated_answers agg on agg.participant_id = tp.id
  where gp.id = tp.id;

  get diagnostics v_finalized_count = row_count;
  return v_finalized_count;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. COMPOSITE PERFORMANCE INDEXES
-- ----------------------------------------------------------------------------
create index if not exists idx_answers_session_question_option
  on public.answers(session_id, question_id, selected_option_id);

create index if not exists idx_game_participants_session_connected
  on public.game_participants(session_id, is_connected, score desc);

create index if not exists idx_game_sessions_pin_active_lookup
  on public.game_sessions(game_pin)
  where status in ('lobby', 'active', 'paused');

-- ----------------------------------------------------------------------------
-- 6. PRIVILEGE GRANTS & SCHEMA CACHE RELOAD
-- ----------------------------------------------------------------------------
revoke all on function public.verify_student_participant_token(uuid, uuid, text) from public;
grant execute on function public.verify_student_participant_token(uuid, uuid, text) to anon, authenticated, service_role;

revoke all on function public.register_student_participant(text, text, text) from public;
grant execute on function public.register_student_participant(text, text, text) to anon, authenticated, service_role;

revoke all on function public.finalize_exam_session_participants(uuid, uuid) from public;
grant execute on function public.finalize_exam_session_participants(uuid, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
