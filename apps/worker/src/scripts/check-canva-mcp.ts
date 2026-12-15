/**
 * Script diagnostik read-only untuk memverifikasi koneksi Canva MCP & OAuth token.
 * Aman dijalankan kapan saja (tidak mengubah data proyek atau membuat desain baru).
 */
import { getSupabaseAdmin } from "../lib/supabase.js";
import {
  getValidCanvaAccessToken,
  withCanvaMcpClient,
  searchCanvaDesigns,
} from "../lib/canva-mcp.js";

async function main() {
  const supabase = getSupabaseAdmin();
  const { data: conns, error } = await supabase
    .from("canva_connections")
    .select("user_id, canva_display_name, canva_team_id, expires_at")
    .limit(5);

  if (error) {
    throw new Error(`Gagal membaca canva_connections: ${error.message}`);
  }
  if (!conns || conns.length === 0) {
    console.log("Belum ada akun Canva yang terhubung di tabel canva_connections.");
    return;
  }

  const conn = conns[0];
  console.log(
    `Mengecek koneksi Canva MCP untuk: ${conn.canva_display_name || conn.user_id} (team: ${conn.canva_team_id || "-"})`
  );

  const token = await getValidCanvaAccessToken(conn.user_id);
  if (!token) {
    throw new Error("Token OAuth Canva tidak valid / gagal di-refresh.");
  }

  await withCanvaMcpClient(token, async (client) => {
    const tools = await client.listTools();
    console.log(`Terhubung ke Canva Remote MCP! Total tools tersedia: ${tools.tools.length}`);

    const designs = await searchCanvaDesigns(client, { limit: 10 });
    console.log(`Desain ditemukan di akun Canva: ${designs.length}`);
    for (const d of designs.slice(0, 5)) {
      console.log(` - ${d.id} | "${d.title}" (${d.pageCount} hal)`);
    }
  });
}

main().catch((err) => {
  console.error("Diagnostik Canva MCP gagal:", err);
  process.exit(1);
});
