-- ==============================================================================
-- FIX PERMISSION DENIED UNTUK AUTHENTICATED & SERVICE_ROLE DI SCHEMA PUBLIC
-- Jalankan ini di Supabase SQL Editor (RLS tetap aktif melindungi data per user)
-- ==============================================================================
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to authenticated, service_role;
grant all on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
