-- ==============================================================================
-- AUTO-CONTENT STUDIO — INITIAL SCHEMA (FASE 1 + HOOKS FASE 2 & 3 ADS)
-- Jalankan file ini di Supabase SQL Editor (https://supabase.com/dashboard)
-- ==============================================================================

create extension if not exists "pgcrypto";

-- Helper: auto-update updated_at
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ------------------------------------------------------------------------------
-- 1. PROFILES (terhubung 1-to-1 dengan auth.users)
-- ------------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  -- Mode lokal dev: 9999 kredit gratis untuk eksperimen. Ubah ke 10 saat production.
  credit_balance integer not null default 9999 check (credit_balance >= 0),
  plan_tier text not null default 'free' check (plan_tier in ('free', 'starter', 'pro', 'agency')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 2. BRAND KITS (GSM / Moodboard / AI-Generated Design Tokens)
-- ------------------------------------------------------------------------------
create table if not exists public.brand_kits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  business_description text,
  source_type text not null default 'manual' check (source_type in ('uploaded_gsm', 'ai_generated', 'manual')),
  source_r2_keys jsonb not null default '[]'::jsonb,
  logo_r2_key text,
  design_tokens jsonb not null default '{}'::jsonb,
  status text not null default 'ready' check (status in ('extracting', 'ready', 'failed')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_brand_kits_user_id on public.brand_kits(user_id);

create trigger trg_brand_kits_updated_at
  before update on public.brand_kits
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 3. PROJECTS (Carousel & Video)
-- ------------------------------------------------------------------------------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  brand_kit_id uuid references public.brand_kits(id) on delete set null,
  type text not null check (type in ('carousel', 'video')),
  title text not null,
  brief jsonb not null default '{}'::jsonb,
  -- Sumber kebenaran untuk Quick Edit & Re-render ($0 AI)
  blueprint_json jsonb,
  caption text,
  hashtags text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'queued', 'analyzing', 'rendering', 'ready', 'failed')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_projects_user_id on public.projects(user_id, created_at desc);

create trigger trg_projects_updated_at
  before update on public.projects
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 4. MEDIA ASSETS (Foto/Video mentah, Referensi, Keyframes, Output Slide/Video)
-- ------------------------------------------------------------------------------
create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  brand_kit_id uuid references public.brand_kits(id) on delete cascade,
  role text not null check (role in (
    'raw_input',
    'reference',
    'output_slide',
    'output_video',
    'keyframe',
    'brand_source',
    'brand_logo'
  )),
  r2_key text not null,
  public_url text,
  file_name text,
  mime_type text not null,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  duration_sec numeric(10, 2),
  slide_index integer,
  metadata jsonb not null default '{}'::jsonb,
  -- Raw input default kedaluwarsa 7 hari untuk lifecycle pembersihan storage R2
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_media_assets_project_id on public.media_assets(project_id, role, slide_index);
create index if not exists idx_media_assets_user_id on public.media_assets(user_id);

-- ------------------------------------------------------------------------------
-- 5. RENDER JOBS (Tracking antrean BullMQ & progres realtime)
-- ------------------------------------------------------------------------------
create table if not exists public.render_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  brand_kit_id uuid references public.brand_kits(id) on delete cascade,
  job_type text not null check (job_type in (
    'extract_gsm',
    'generate_carousel',
    'rerender_carousel',
    'generate_video',
    'rerender_video'
  )),
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  progress_pct integer not null default 0 check (progress_pct between 0 and 100),
  current_step text,
  credit_cost integer not null default 0,
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_render_jobs_project_id on public.render_jobs(project_id, created_at desc);
create index if not exists idx_render_jobs_user_id on public.render_jobs(user_id, created_at desc);

-- ------------------------------------------------------------------------------
-- 6. USAGE LOGS (Pencatat biaya token OpenRouter & durasi komputasi per job)
-- ------------------------------------------------------------------------------
create table if not exists public.usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  render_job_id uuid references public.render_jobs(id) on delete set null,
  provider text not null,
  model_id text not null,
  task_name text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  estimated_cost_usd numeric(12, 8) not null default 0,
  compute_seconds numeric(10, 3) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_usage_logs_user_id on public.usage_logs(user_id, created_at desc);
create index if not exists idx_usage_logs_project_id on public.usage_logs(project_id);

-- ------------------------------------------------------------------------------
-- 7. CREDIT TRANSACTIONS (Buku besar transaksi kredit & refund otomatis)
-- ------------------------------------------------------------------------------
create table if not exists public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount integer not null,
  reason text not null,
  ref_job_id uuid references public.render_jobs(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_credit_tx_user_id on public.credit_transactions(user_id, created_at desc);

-- ------------------------------------------------------------------------------
-- 8. SOCIAL ACCOUNTS (Siap Fase 3 — Token OAuth IG/TikTok terenkripsi)
-- ------------------------------------------------------------------------------
create table if not exists public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('instagram', 'tiktok')),
  platform_account_id text not null,
  account_name text,
  access_token_encrypted text not null,
  refresh_token_encrypted text,
  token_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, platform, platform_account_id)
);

create trigger trg_social_accounts_updated_at
  before update on public.social_accounts
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 9. PUBLISHED POSTS (Siap Fase 3 & Meta/TikTok Ads Monitoring)
-- ------------------------------------------------------------------------------
create table if not exists public.published_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  social_account_id uuid references public.social_accounts(id) on delete set null,
  platform text not null check (platform in ('instagram', 'tiktok')),
  -- Kunci penyambung ke Meta Marketing API & TikTok Marketing API di masa depan
  external_post_id text,
  permalink text,
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_published_posts_user_id on public.published_posts(user_id, published_at desc);

-- ==============================================================================
-- AUTO-CREATE PROFILE TRIGGER SAAT USER SIGN UP
-- ==============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, credit_balance)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    9999
  )
  on conflict (id) do nothing;

  insert into public.credit_transactions (user_id, amount, reason)
  values (new.id, 9999, 'signup_bonus_dev');

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ==============================================================================
-- ATOMIC CREDIT RPC FUNCTIONS (ANTI RACE-CONDITION)
-- ==============================================================================
create or replace function public.deduct_credits(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_job_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  if p_amount <= 0 then
    raise exception 'p_amount must be positive';
  end if;

  select credit_balance into v_balance
  from public.profiles
  where id = p_user_id
  for update;

  if v_balance is null then
    raise exception 'User profile not found';
  end if;

  if v_balance < p_amount then
    raise exception 'INSUFFICIENT_CREDITS';
  end if;

  update public.profiles
  set credit_balance = credit_balance - p_amount
  where id = p_user_id
  returning credit_balance into v_balance;

  insert into public.credit_transactions (user_id, amount, reason, ref_job_id)
  values (p_user_id, -p_amount, p_reason, p_job_id);

  return v_balance;
end;
$$;

create or replace function public.refund_credits(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_job_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  if p_amount <= 0 then
    raise exception 'p_amount must be positive';
  end if;

  update public.profiles
  set credit_balance = credit_balance + p_amount
  where id = p_user_id
  returning credit_balance into v_balance;

  insert into public.credit_transactions (user_id, amount, reason, ref_job_id)
  values (p_user_id, p_amount, p_reason, p_job_id);

  return v_balance;
end;
$$;

-- ==============================================================================
-- ROW-LEVEL SECURITY (RLS) — ISOLASI TOTAL ANTAR USER
-- ==============================================================================
alter table public.profiles enable row level security;
alter table public.brand_kits enable row level security;
alter table public.projects enable row level security;
alter table public.media_assets enable row level security;
alter table public.render_jobs enable row level security;
alter table public.usage_logs enable row level security;
alter table public.credit_transactions enable row level security;
alter table public.social_accounts enable row level security;
alter table public.published_posts enable row level security;

-- Profiles
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id)
  with check (auth.uid() = id);

-- Brand Kits
create policy "brand_kits_all_own" on public.brand_kits
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Projects
create policy "projects_all_own" on public.projects
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Media Assets
create policy "media_assets_all_own" on public.media_assets
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Render Jobs
create policy "render_jobs_select_own" on public.render_jobs
  for select using (auth.uid() = user_id);
create policy "render_jobs_insert_own" on public.render_jobs
  for insert with check (auth.uid() = user_id);

-- Usage Logs
create policy "usage_logs_select_own" on public.usage_logs
  for select using (auth.uid() = user_id);

-- Credit Transactions
create policy "credit_tx_select_own" on public.credit_transactions
  for select using (auth.uid() = user_id);

-- Social Accounts
create policy "social_accounts_all_own" on public.social_accounts
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Published Posts
create policy "published_posts_all_own" on public.published_posts
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
