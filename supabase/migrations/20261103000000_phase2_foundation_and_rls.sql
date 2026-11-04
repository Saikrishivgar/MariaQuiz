-- ============================================================================
-- MARIAQUIZ — PHASE 2 FOUNDATION MIGRATION & RLS PREPARATION
-- Migration: 20261103000000_phase2_foundation_and_rls.sql
-- Purpose: Establish foundational PostgreSQL extensions, role/session enums,
--          teacher profile identity table with Row Level Security (RLS), and
--          security conventions for upcoming quiz & game session tables.
-- ============================================================================

-- 1. Required Extensions
create extension if not exists "pgcrypto";

-- 2. Enumerated Types
do $$
begin
  if not exists (select 1 from pg_type where typname = 'user_role') then
    create type public.user_role as enum ('teacher', 'student');
  end if;

  if not exists (select 1 from pg_type where typname = 'game_session_status') then
    create type public.game_session_status as enum ('lobby', 'active', 'paused', 'completed');
  end if;
end
$$;

-- 3. Teacher Profiles Table (Linked to Supabase Auth `auth.users`)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text,
  role public.user_role not null default 'teacher',
  institution text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Enable PostgreSQL Row Level Security (RLS) on `profiles`
alter table public.profiles enable row level security;

-- Teachers can read their own profile
create policy "Teachers can view own profile"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

-- Teachers can update their own profile
create policy "Teachers can update own profile"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id and role = 'teacher');

-- 5. Automatic Profile Provisioning Trigger on Teacher Signup
create or replace function public.handle_new_teacher_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    coalesce(new.email, ''),
    new.raw_user_meta_data ->> 'full_name',
    'teacher'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_teacher_user();

