-- ============================================================================
-- MARIAQUIZ — PHASE 5 AUTHENTICATION & SECURITY HARDENING MIGRATION
-- Migration: 20261103000200_phase5_auth_and_security_hardening.sql
-- Purpose:
--   1. Prevent role/identity privilege escalation on `public.profiles` updates.
--   2. Harden `SECURITY DEFINER` function execution privileges.
--   3. Add `public.register_student_participant` RPC for accountless PIN +
--      nickname joining with SHA-256 token hash persistence and duplicate
--      nickname protection.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. PROFILE IMMUTABILITY & ROLE ESCALATION PREVENTION
-- ----------------------------------------------------------------------------
create or replace function public.prevent_profile_privilege_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Prevent non-service-role callers from mutating immutable identity/role columns
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    if new.id is distinct from old.id then
      raise exception 'Security Violation: Profile ID cannot be modified.';
    end if;

    if new.role is distinct from old.role then
      raise exception 'Security Violation: User role cannot be modified through profile updates.';
    end if;

    if new.email is distinct from old.email then
      raise exception 'Security Violation: Profile email cannot be modified directly.';
    end if;

    if new.created_at is distinct from old.created_at then
      raise exception 'Security Violation: Profile creation timestamp is immutable.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_profile_immutability on public.profiles;
create trigger enforce_profile_immutability
  before update on public.profiles
  for each row execute procedure public.prevent_profile_privilege_escalation();

-- Restrict column-level UPDATE privileges on `public.profiles` for authenticated users
revoke update on public.profiles from authenticated;
grant update (full_name, institution, avatar_url, updated_at) on public.profiles to authenticated;

-- ----------------------------------------------------------------------------
-- 2. CASE-INSENSITIVE UNIQUE NICKNAME INDEX PER GAME SESSION
-- ----------------------------------------------------------------------------
create unique index if not exists idx_game_participants_session_lower_nickname
  on public.game_participants(session_id, lower(trim(nickname)));

-- ----------------------------------------------------------------------------
-- 3. ACCOUNTLESS STUDENT PARTICIPANT REGISTRATION RPC (PIN + NICKNAME)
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

  -- Locate active or lobby game session matching the 6-digit PIN
  select *
  into v_session
  from public.game_sessions s
  where s.game_pin = v_clean_pin
    and s.status in ('lobby', 'active', 'paused')
  limit 1;

  if not found then
    raise exception 'No active game session found for the provided PIN.';
  end if;

  if v_session.status <> 'lobby' and not v_session.allow_late_join then
    raise exception 'This game session has already started and does not allow late joining.';
  end if;

  -- Check for duplicate nickname (case-insensitive) within the session
  if exists (
    select 1
    from public.game_participants gp
    where gp.session_id = v_session.id
      and lower(trim(gp.nickname)) = lower(v_clean_nickname)
  ) then
    raise exception 'Nickname is already taken in this game session.';
  end if;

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
-- 4. SECURITY DEFINER FUNCTION PRIVILEGE HARDENING
-- ----------------------------------------------------------------------------
revoke all on function public.handle_new_teacher_user() from public, anon, authenticated;
revoke all on function public.prevent_profile_privilege_escalation() from public, anon, authenticated;

revoke all on function public.get_active_session_question(uuid) from public;
grant execute on function public.get_active_session_question(uuid) to anon, authenticated, service_role;

revoke all on function public.submit_participant_answer(uuid, uuid, text, uuid, text, integer) from public;
grant execute on function public.submit_participant_answer(uuid, uuid, text, uuid, text, integer) to anon, authenticated, service_role;

revoke all on function public.register_student_participant(text, text, text) from public;
grant execute on function public.register_student_participant(text, text, text) to anon, authenticated, service_role;

