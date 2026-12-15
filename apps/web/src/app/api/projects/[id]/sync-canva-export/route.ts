import { NextResponse } from "next/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { decryptSecret } from "@/lib/crypto";

/**
 * Menarik hasil export PNG terbaru dari desain Canva milik user (setelah selesai dipoles di Canva).
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: project } = await supabase
      .from("projects")
      .select("id, canva_design_id")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (!project || !project.canva_design_id) {
      return NextResponse.json(
        { error: "Proyek ini belum memiliki desain Canva untuk diexport." },
        { status: 400 }
      );
    }

    const admin = createSupabaseAdminClient();
    const { data: conn } = await admin
      .from("canva_connections")
      .select("access_token_encrypted")
      .eq("user_id", user.id)
      .maybeSingle();

    if (!conn) {
      return NextResponse.json(
        { error: "Akun Canva belum terhubung." },
        { status: 400 }
      );
    }

    const accessToken = decryptSecret(conn.access_token_encrypted);
    const mcpUrl =
      process.env.CANVA_MCP_URL?.trim() ||
      "https://api.canva.com/connect/v1/mcp";

    const client = new Client(
      { name: "kivo-web", version: "3.0.0" },
      { capabilities: {} }
    );
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    });

    await client.connect(transport);
    try {
      const raw = await client.callTool({
        name: "export-design",
        arguments: {
          design_id: project.canva_design_id,
          format: { type: "png", width: 1080, height: 1350 },
          user_intent: "Export edited Canva carousel slides as PNG back to Kivo",
        },
      });

      const content = (
        raw as { content?: Array<{ type: string; text?: string }> }
      ).content || [];
      const text = content
        .filter((c) => c.type === "text")
        .map((c) => c.text || "")
        .join("\n");

      // Kumpulkan seluruh URL download PNG dari respons Canva MCP
      const urlMatches = text.match(/https:\/\/[^\s"'<>]+/g) || [];
      const urls = Array.from(new Set(urlMatches));

      await supabase
        .from("projects")
        .update({ canva_export_urls: urls })
        .eq("id", project.id);

      return NextResponse.json({ exportUrls: urls });
    } finally {
      await client.close().catch(() => {});
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal menarik export dari Canva";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
