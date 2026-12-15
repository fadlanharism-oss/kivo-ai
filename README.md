# Kivo — Otomatisasi Konten Carousel (Canva MCP) & Video (IG/TikTok)

Platform SaaS multi-user berbasis **Full TypeScript**, **DeepSeek V4 (OpenRouter)**, **Canva Remote MCP (OAuth 2.0 PKCE per user)**, **Supabase**, **Cloudflare R2**, dan **Redis/BullMQ**.

> Seluruh kode, `node_modules`, folder `temp/`, dan data Redis Docker ditempatkan di **`D:\auto-content-studio`**.

---

## Panduan Setup Lokal Kivo v3.0

### 1. Jalankan Migrasi SQL di Supabase SQL Editor
Jalankan secara berurutan di Supabase → **SQL Editor**:
1. `supabase/migrations/0001_initial_schema.sql`
2. `supabase/migrations/0002_grant_permissions.sql`
3. `supabase/migrations/0003_canva_mcp.sql` *(WAJIB untuk fitur Canva MCP OAuth!)*

### 2. Setup Aplikasi "Kivo" di Canva Developer Portal (`canva.dev`)
1. Buka **[canva.dev](https://www.canva.dev/)** → **Your apps** → **Create an app** (nama: `Kivo`).
2. Di dalam pengaturan app `Kivo`, klik **Outside Canva → Start integrating**.
3. Nyalakan toggle **Canva MCP** dan **Canva REST APIs**.
4. Tambahkan **Redirect URL**: `http://127.0.0.1:3000/api/canva/callback`
5. Centang **Scopes**: `design:content:read`, `design:content:write`, `design:meta:read`, `asset:read`, `asset:write`, `brandtemplate:meta:read`, `profile:read`.
6. Salin **Client ID** & **Client Secret** ke `D:\auto-content-studio\.env`:
   ```env
   CANVA_CLIENT_ID=...
   CANVA_CLIENT_SECRET=...
   CANVA_REDIRECT_URI=http://127.0.0.1:3000/api/canva/callback
   CANVA_MCP_URL=https://api.canva.com/connect/v1/mcp
   ```

### 3. Jalankan Kivo Secara Lokal
```powershell
cd D:\auto-content-studio
npm run redis:up
npm run dev
```

> **PENTING untuk Canva OAuth Lokal:** Buka Kivo lewat **`http://127.0.0.1:3000`** *(bukan `localhost:3000`)* agar cookie OAuth cocok dengan callback `http://127.0.0.1:3000/api/canva/callback` yang diwajibkan oleh Canva!
