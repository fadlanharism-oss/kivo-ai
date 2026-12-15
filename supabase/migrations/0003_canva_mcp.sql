-- ==============================================================================
-- KIVO v3.0 — CANVA MCP MULTI-USER OAUTH & DESIGN STORAGE
-- Jalankan file ini di Supabase SQL Editor
-- ==============================================================================

-- 1. Tabel koneksi OAuth Canva per user (token dienkripsi AES-256-GCM oleh server)
create table if not exists public.canva_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  canva_user_id text,
  display_name text,
  access_token_encrypted text not null,
  refresh_token_encrypted text,
  scope text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_canva_connections_updated_at
  before update on public.canva_connections
  for each row execute function public.set_updated_at();

alter table public.canva_connections enable row level security;

create policy "canva_connections_select_own" on public.canva_connections
  for select using (auth.uid() = user_id);
create policy "canva_connections_delete_own" on public.canva_connections
  for delete using (auth.uid() = user_id);

-- 2. Tambahan kolom Canva pada brand_kits (acuan Brand Kit Canva / contoh desain lama)
alter table public.brand_kits
  add column if not exists canva_brand_kit_id text,
  add column if not exists canva_reference_design_ids text[] not null default '{}';

-- 3. Tambahan kolom Canva pada projects (desain baru hasil Canva MCP)
alter table public.projects
  add column if not exists canva_design_id text,
  add column if not exists canva_edit_url text,
  add column if not exists canva_view_url text,
  add column if not exists canva_thumbnail_url text,
  add column if not exists canva_export_urls jsonb not null default '[]'::jsonb;

-- 3b. Izinkan job_type 'push_to_canva' pada render_jobs
alter table public.render_jobs
  drop constraint if exists render_jobs_job_type_check;
alter table public.render_jobs
  add constraint render_jobs_job_type_check check (job_type in (
    'extract_gsm',
    'generate_carousel',
    'rerender_carousel',
    'push_to_canva',
    'generate_video',
    'rerender_video'
  ));

-- 4. Pastikan izin schema public aktif untuk role authenticated & service_role
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to authenticated, service_role;
grant all on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
