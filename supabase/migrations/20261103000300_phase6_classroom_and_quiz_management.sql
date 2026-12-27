-- ============================================================================
-- MARIAQUIZ — PHASE 6: CLASSROOM & QUIZ MANAGEMENT MIGRATION
-- Migration: 20261103000300_phase6_classroom_and_quiz_management.sql
-- Purpose:
--   1. Extend `public.classrooms` with an optional `description` column.
--   2. Enforce immutable ownership (`id`, `teacher_id`, `created_at`) on
--      `public.classrooms` and `public.quizzes`.
--   3. Enforce cross-table teacher ownership when linking a `quiz` to a
--      `classroom` (`quizzes.classroom_id` must belong to `quizzes.teacher_id`).
--   4. Enforce strict MCQ question integrity on `public.questions`:
--      - `options` must be a JSONB array of 2 to 8 option objects (`{id, text}`)
--      - Option IDs must be unique and non-empty
--      - `correct_option_id` must match EXACTLY ONE option in `options`
--      - `quiz_id` cannot be reassigned to another quiz on update
--   5. Add composite indexes for teacher dashboard & recent activity queries.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. CLASSROOM SCHEMA ENHANCEMENT & COMPOSITE INDEXES
-- ----------------------------------------------------------------------------
alter table public.classrooms
  add column if not exists description text
  check (description is null or char_length(description) <= 1000);

create index if not exists idx_classrooms_teacher_updated_at
  on public.classrooms(teacher_id, updated_at desc);

create index if not exists idx_quizzes_teacher_updated_at
  on public.quizzes(teacher_id, updated_at desc);

-- ----------------------------------------------------------------------------
-- 2. CLASSROOM OWNERSHIP IMMUTABILITY TRIGGER
-- ----------------------------------------------------------------------------
create or replace function public.enforce_classroom_ownership_immutability()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.id is distinct from old.id then
    raise exception 'Security Violation: Classroom ID cannot be modified.';
  end if;

  if new.teacher_id is distinct from old.teacher_id then
    raise exception 'Security Violation: Classroom owner (teacher_id) cannot be transferred or modified.';
  end if;

  if new.created_at is distinct from old.created_at then
    raise exception 'Security Violation: Classroom creation timestamp is immutable.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_classroom_immutability on public.classrooms;
create trigger trg_enforce_classroom_immutability
  before update on public.classrooms
  for each row execute procedure public.enforce_classroom_ownership_immutability();

-- ----------------------------------------------------------------------------
-- 3. QUIZ OWNERSHIP & CLASSROOM AFFILIATION INTEGRITY TRIGGER
-- ----------------------------------------------------------------------------
create or replace function public.enforce_quiz_ownership_and_classroom_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_classroom_teacher_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id then
      raise exception 'Security Violation: Quiz ID cannot be modified.';
    end if;

    if new.teacher_id is distinct from old.teacher_id then
      raise exception 'Security Violation: Quiz owner (teacher_id) cannot be modified.';
    end if;

    if new.created_at is distinct from old.created_at then
      raise exception 'Security Violation: Quiz creation timestamp is immutable.';
    end if;
  end if;

  -- If the quiz is linked to a classroom, verify the classroom belongs to the same teacher
  if new.classroom_id is not null then
    select c.teacher_id
    into v_classroom_teacher_id
    from public.classrooms c
    where c.id = new.classroom_id;

    if not found or v_classroom_teacher_id is distinct from new.teacher_id then
      raise exception 'Security Violation: Cannot assign quiz to a classroom owned by another teacher.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_quiz_integrity on public.quizzes;
create trigger trg_enforce_quiz_integrity
  before insert or update on public.quizzes
  for each row execute procedure public.enforce_quiz_ownership_and_classroom_integrity();

-- ----------------------------------------------------------------------------
-- 4. QUESTION OPTIONS & SINGLE CORRECT ANSWER INTEGRITY TRIGGER
-- ----------------------------------------------------------------------------
create or replace function public.validate_question_options_and_correct_answer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_opt jsonb;
  v_opt_id text;
  v_opt_text text;
  v_seen_ids text[] := array[]::text[];
  v_matching_correct_count integer := 0;
  v_option_count integer;
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id then
      raise exception 'Security Violation: Question ID cannot be modified.';
    end if;

    if new.quiz_id is distinct from old.quiz_id then
      raise exception 'Security Violation: Question cannot be moved to another quiz.';
    end if;
  end if;

  if new.options is null or jsonb_typeof(new.options) <> 'array' then
    raise exception 'Invalid question options: must be a JSON array.';
  end if;

  v_option_count := jsonb_array_length(new.options);
  if v_option_count < 2 or v_option_count > 8 then
    raise exception 'Invalid question options: must contain between 2 and 8 answer options.';
  end if;

  for v_opt in select * from jsonb_array_elements(new.options)
  loop
    if jsonb_typeof(v_opt) <> 'object' then
      raise exception 'Invalid question option entry: each option must be an object.';
    end if;

    v_opt_id := trim(coalesce(v_opt ->> 'id', ''));
    v_opt_text := trim(coalesce(v_opt ->> 'text', ''));

    if char_length(v_opt_id) < 1 then
      raise exception 'Invalid question option: every option must have a non-empty id.';
    end if;

    if char_length(v_opt_text) < 1 then
      raise exception 'Invalid question option: every option must have non-empty text.';
    end if;

    if v_opt_id = any(v_seen_ids) then
      raise exception 'Invalid question options: duplicate option id "%" detected.', v_opt_id;
    end if;

    v_seen_ids := array_append(v_seen_ids, v_opt_id);

    if v_opt_id = trim(new.correct_option_id) then
      v_matching_correct_count := v_matching_correct_count + 1;
    end if;
  end loop;

  if v_matching_correct_count <> 1 then
    raise exception 'Invalid correct answer: correct_option_id must match exactly one option in the question.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_question_integrity on public.questions;
create trigger trg_validate_question_integrity
  before insert or update on public.questions
  for each row execute procedure public.validate_question_options_and_correct_answer();

-- ----------------------------------------------------------------------------
-- 5. LOCK DOWN TRIGGER FUNCTION EXECUTION PRIVILEGES
-- ----------------------------------------------------------------------------
revoke all on function public.enforce_classroom_ownership_immutability() from public, anon, authenticated;
revoke all on function public.enforce_quiz_ownership_and_classroom_integrity() from public, anon, authenticated;
revoke all on function public.validate_question_options_and_correct_answer() from public, anon, authenticated;

-- Reload PostgREST schema cache so the new `classrooms.description` column is recognized immediately.
notify pgrst, 'reload schema';

