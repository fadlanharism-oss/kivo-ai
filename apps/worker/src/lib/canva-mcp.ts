import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { workerEnv } from "./env.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { getSupabaseAdmin } from "./supabase.js";

const CANVA_TOKEN_ENDPOINT = "https://api.canva.com/rest/v1/oauth/token";

export interface CanvaDesignResult {
  designId: string;
  editUrl: string;
  viewUrl: string | null;
  thumbnailUrl: string | null;
}

/**
 * Mengambil access token Canva milik user (dan otomatis me-refresh jika hampir kedaluwarsa).
 * Mengembalikan null jika user belum menghubungkan akun Canva.
 */
export async function getValidCanvaAccessToken(
  userId: string
): Promise<string | null> {
  const supabase = getSupabaseAdmin();
  const { data: conn, error } = await supabase
    .from("canva_connections")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !conn) return null;

  const expiresMs = new Date(conn.expires_at).getTime();
  const stillValid = expiresMs - Date.now() > 120_000; // masih valid > 2 menit

  if (stillValid) {
    return decryptSecret(conn.access_token_encrypted);
  }

  if (!conn.refresh_token_encrypted) {
    return null;
  }

  // Refresh token OAuth ke Canva
  const refreshToken = decryptSecret(conn.refresh_token_encrypted);
  const basicAuth = Buffer.from(
    `${workerEnv.canvaClientId}:${workerEnv.canvaClientSecret}`
  ).toString("base64");

  const tokenRes = await fetch(CANVA_TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(
      `Gagal refresh token Canva (${tokenRes.status}). User perlu hubungkan ulang akun Canva: ${errText.slice(0, 200)}`
    );
  }

  const tokenJson = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };

  const nextExpiresAt = new Date(
    Date.now() + (tokenJson.expires_in ?? 14400) * 1000
  ).toISOString();

  await supabase
    .from("canva_connections")
    .update({
      access_token_encrypted: encryptSecret(tokenJson.access_token),
      refresh_token_encrypted: tokenJson.refresh_token
        ? encryptSecret(tokenJson.refresh_token)
        : conn.refresh_token_encrypted,
      expires_at: nextExpiresAt,
      scope: tokenJson.scope ?? conn.scope,
    })
    .eq("user_id", userId);

  return tokenJson.access_token;
}

/**
 * Ekstrak objek JSON / teks dari respons standard MCP callTool.
 */
function parseMcpToolResult(result: unknown): Record<string, unknown> {
  const res = result as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type: string; text?: string }>;
  };

  if (res.structuredContent && typeof res.structuredContent === "object") {
    if (res.isError) {
      throw new Error(JSON.stringify(res.structuredContent));
    }
    return res.structuredContent;
  }

  const textBlocks = (res.content || [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text || "")
    .join("\n")
    .trim();

  if (res.isError) {
    throw new Error(textBlocks || "Canva MCP tool error");
  }

  try {
    return JSON.parse(textBlocks) as Record<string, unknown>;
  } catch {
    return { rawText: textBlocks };
  }
}

/**
 * Menjalankan sesi klien Streamable HTTP ke Canva Remote MCP atas nama user tertentu.
 */
export async function withCanvaMcpClient<T>(
  accessToken: string,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const client = new Client(
    { name: "kivo-worker", version: "3.0.0" },
    { capabilities: {} }
  );

  const transport = new StreamableHTTPClientTransport(
    new URL(workerEnv.canvaMcpUrl),
    {
      requestInit: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    }
  );

  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

export async function callCanvaMcpTool(
  client: Client,
  name: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const raw = await client.callTool({ name, arguments: args });
  return parseMcpToolResult(raw);
}

/**
 * Upload foto mentah dari URL publik Cloudflare R2 langsung ke pustaka aset Canva user.
 */
export async function uploadAssetUrlToCanva(
  client: Client,
  params: { url: string; name: string }
): Promise<string | null> {
  const data = await callCanvaMcpTool(client, "upload-asset-from-url", {
    url: params.url,
    name: params.name.slice(0, 80),
    user_intent: "Import user raw photo from Kivo into Canva library for carousel generation",
  });

  const jobObj = data.job as Record<string, unknown> | undefined;
  const jobAsset = jobObj?.asset as Record<string, unknown> | undefined;
  const topAsset = data.asset as Record<string, unknown> | undefined;

  const mediaId =
    (typeof jobAsset?.id === "string" && jobAsset.id) ||
    (typeof data.media_id === "string" && data.media_id) ||
    (typeof data.asset_id === "string" && data.asset_id) ||
    (typeof topAsset?.id === "string" && topAsset.id) ||
    (typeof data.id === "string" && data.id) ||
    null;

  if (mediaId) {
    console.log(`[canva-mcp] Uploaded "${params.name}" -> ${mediaId}`);
  } else {
    console.warn(
      `[canva-mcp] upload-asset-from-url tidak mengembalikan asset.id untuk "${params.name}":`,
      JSON.stringify(data).slice(0, 300)
    );
  }

  return mediaId;
}

/**
 * Ambil daftar Brand Kit milik user di Canva (jika mereka punya Canva Brand Kit).
 */
export async function listCanvaBrandKits(
  client: Client
): Promise<Array<{ id: string; name: string }>> {
  try {
    const data = await callCanvaMcpTool(client, "list-brand-kits", {
      user_intent: "List user Canva Brand Kits for on-brand design generation",
    });
    const items = (data.brand_kits || data.items || []) as Array<
      Record<string, unknown>
    >;
    return items
      .filter((i) => typeof i.id === "string")
      .map((i) => ({
        id: String(i.id),
        name: String(i.name || "Canva Brand Kit"),
      }));
  } catch {
    return [];
  }
}

function findStringByKeys(obj: unknown, keys: string[]): string | null {
  if (!obj || typeof obj !== "object") return null;
  const record = obj as Record<string, unknown>;
  for (const k of keys) {
    if (typeof record[k] === "string" && record[k]) return record[k] as string;
  }
  for (const val of Object.values(record)) {
    if (val && typeof val === "object") {
      const found = findStringByKeys(val, keys);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Memanggil `create-design` Canva MCP dan melakukan polling `get-create-design-async-job`
 * hingga desain baru yang segar & editable siap dibuka di Canva!
 */
export async function createCanvaDesignAndPoll(
  client: Client,
  params: {
    brief: string;
    format?: string;
    brandKitId?: string;
    references?: string[];
    onProgress?: (statusText: string) => Promise<void>;
  }
): Promise<CanvaDesignResult> {
  const createArgs: Record<string, unknown> = {
    brief: params.brief,
    user_intent: "Generate a fresh editable Instagram carousel design in Canva via Kivo",
  };
  if (params.format) createArgs.format = params.format;
  if (params.brandKitId) createArgs.brand_kit_id = params.brandKitId;
  if (params.references && params.references.length > 0) {
    createArgs.references = params.references.slice(0, 10);
  }

  const started = await callCanvaMcpTool(client, "create-design", createArgs);

  let jobId = findStringByKeys(started, ["job_id", "jobId"]);
  let continuationToken = findStringByKeys(started, [
    "continuation_token",
    "continuationToken",
  ]);

  // Jika langsung mengembalikan design tanpa polling
  const immediateEditUrl = findStringByKeys(started, ["edit_url", "editUrl"]);
  const immediateId = findStringByKeys(started, ["design_id", "designId"]);
  if (immediateEditUrl && immediateId) {
    return {
      designId: immediateId,
      editUrl: immediateEditUrl,
      viewUrl: findStringByKeys(started, ["view_url", "viewUrl"]),
      thumbnailUrl: findStringByKeys(started, ["url", "thumbnail_url"]),
    };
  }

  if (!jobId || !continuationToken) {
    throw new Error(
      `Canva create-design tidak mengembalikan job_id/continuation_token: ${JSON.stringify(started).slice(0, 300)}`
    );
  }

  const maxWaitMs = Math.max(
    180_000,
    Number(process.env.CANVA_POLL_TIMEOUT_MS || 420_000) // default 7 menit agar desain multi-slide Canva AI tidak kepotong timeout!
  );
  const pollStartMs = Date.now();
  let nextWaitSeconds = Math.min(
    12,
    Math.max(
      4,
      Number(
        ((started.polling_policy as Record<string, unknown> | undefined)
          ?.wait_seconds as number) || 5
      )
    )
  );

  let attempt = 0;
  let lastStatus = "in_progress";
  while (Date.now() - pollStartMs < maxWaitMs) {
    attempt += 1;
    const elapsedSec = Math.round((Date.now() - pollStartMs) / 1000);
    const mins = Math.floor(elapsedSec / 60);
    const secs = elapsedSec % 60;
    const elapsedLabel = mins > 0 ? `${mins} mnt ${secs} dtk` : `${secs} dtk`;

    if (params.onProgress) {
      await params.onProgress(
        `Canva AI sedang menyusun desain kreatif baru... (${elapsedLabel} • cek #${attempt})`
      );
    }

    await new Promise((r) => setTimeout(r, nextWaitSeconds * 1000));

    const poll = await callCanvaMcpTool(client, "get-create-design-async-job", {
      job_id: jobId,
      continuation_token: continuationToken,
      user_intent: "Check status of Canva AI design generation job",
    });

    const pollPolicyWait = Number(
      ((poll.polling_policy as Record<string, unknown> | undefined)
        ?.wait_seconds as number) || 0
    );
    if (pollPolicyWait > 0) {
      nextWaitSeconds = Math.min(12, Math.max(4, pollPolicyWait));
    } else if (elapsedSec > 60) {
      nextWaitSeconds = 8;
    }

    const nextToken = findStringByKeys(poll, [
      "continuation_token",
      "continuationToken",
    ]);
    if (nextToken) continuationToken = nextToken;

    const status = String(
      findStringByKeys(poll, ["status", "state"]) || ""
    ).toLowerCase();
    if (status) lastStatus = status;

    if (attempt === 1 || attempt % 5 === 0) {
      console.log(
        `[canva-mcp] create-design poll #${attempt} (${elapsedLabel}): status="${lastStatus}"`
      );
    }

    if (status === "failed" || status === "error") {
      throw new Error(
        `Canva create-design gagal: ${JSON.stringify(poll).slice(0, 300)}`
      );
    }

    const editUrl = findStringByKeys(poll, ["edit_url", "editUrl"]);
    if (
      editUrl ||
      status === "completed" ||
      status === "success" ||
      status === "succeeded" ||
      status === "done"
    ) {
      const designObj = (poll.design || poll.result || poll) as Record<
        string,
        unknown
      >;
      const designId =
        findStringByKeys(designObj, ["design_id", "id"]) ||
        findStringByKeys(poll, ["design_id", "id"]) ||
        "";
      const resolvedEditUrl =
        editUrl ||
        (designId ? `https://www.canva.com/design/${designId}/edit` : "");

      if (!resolvedEditUrl) {
        throw new Error(
          `Desain Canva selesai tetapi tidak ditemukan edit_url: ${JSON.stringify(poll).slice(0, 300)}`
        );
      }

      const thumbObj = designObj.thumbnail as Record<string, unknown> | undefined;
      return {
        designId,
        editUrl: resolvedEditUrl,
        viewUrl: findStringByKeys(designObj, ["view_url", "viewUrl"]),
        thumbnailUrl:
          (thumbObj && typeof thumbObj.url === "string" ? thumbObj.url : null) ||
          findStringByKeys(poll, ["thumbnail_url"]),
      };
    }
  }

  throw new Error(
    `Timeout setelah ${Math.round(maxWaitMs / 60_000)} menit menunggu Canva AI menyelesaikan pembuatan desain (status terakhir: ${lastStatus}).`
  );
}

export async function resolveCanvaReferenceId(
  client: Client,
  rawIdOrUrl: string
): Promise<string | null> {
  const trimmed = rawIdOrUrl.trim();
  if (/^D[a-zA-Z0-9_-]{8,16}$/.test(trimmed)) return trimmed;
  if (trimmed.includes("canva.com/d/")) {
    try {
      const res = await callCanvaMcpTool(client, "resolve-shortlink", {
        url: trimmed,
        user_intent: "Resolve Canva shortlink to design ID",
      });
      return findStringByKeys(res, ["design_id", "designId", "id"]);
    } catch {
      return null;
    }
  }
  const m = trimmed.match(/canva\.com\/design\/(D[a-zA-Z0-9_-]{8,16})/i);
  return m && m[1] ? m[1] : null;
}

export async function searchCanvaDesigns(
  client: Client,
  params?: { query?: string; limit?: number }
): Promise<
  Array<{
    id: string;
    title: string;
    pageCount: number;
    designTypes: string[];
  }>
> {
  const args: Record<string, unknown> = {
    ownership: "any",
    limit: params?.limit ?? 15,
    user_intent:
      "Find a user's existing Canva design to use as a creative starting point",
  };
  if (params?.query) {
    args.query = params.query;
    args.sort_by = "relevance";
  } else {
    args.sort_by = "modified_descending";
  }

  const data = await callCanvaMcpTool(client, "search-designs", args);
  const items = (data.items || data.designs || []) as Array<
    Record<string, unknown>
  >;

  return items
    .map((i) => {
      const resolvedId =
        (typeof i.design_id === "string" && i.design_id) ||
        (typeof i.id === "string" && i.id) ||
        "";
      return {
        id: resolvedId,
        title: String(i.title || "Untitled Design"),
        pageCount: typeof i.page_count === "number" ? i.page_count : 1,
        designTypes: Array.isArray(i.design_types)
          ? i.design_types.map(String)
          : [],
      };
    })
    .filter((d) => Boolean(d.id));
}

export async function copyCanvaDesign(
  client: Client,
  params: { designId: string; pageNumbers?: number[] }
): Promise<{ designId: string; editUrl: string }> {
  const args: Record<string, unknown> = {
    design_id: params.designId,
    user_intent: "Create an independent working copy of a Canva design for Kivo carousel",
  };
  if (params.pageNumbers && params.pageNumbers.length > 0) {
    args.page_numbers = params.pageNumbers;
  }

  const data = await callCanvaMcpTool(client, "copy-design", args);
  const newId =
    findStringByKeys(data, ["design_id", "designId", "id"]) || "";
  if (!newId) {
    throw new Error(
      `copy-design tidak mengembalikan design_id baru: ${JSON.stringify(data).slice(0, 300)}`
    );
  }

  const editUrl =
    findStringByKeys(data, ["edit_url", "editUrl"]) ||
    `https://www.canva.com/design/${newId}/edit`;

  return { designId: newId, editUrl };
}

export async function readCanvaDesign(
  client: Client,
  params: {
    designId: string;
    openTransaction?: boolean;
    fields?: Array<
      | "design_metadata"
      | "page_metadata"
      | "design_content"
      | "thumbnails"
      | "presenter_notes"
    >;
    pageIndices?: number[];
  }
): Promise<Record<string, unknown>> {
  const args: Record<string, unknown> = {
    design_id: params.designId,
    user_intent: "Read Canva design structure and elements for automated editing",
  };
  if (params.openTransaction) {
    args.open_transaction = true;
  }
  const filter: Record<string, unknown> = {};
  if (params.fields && params.fields.length > 0) filter.fields = params.fields;
  if (params.pageIndices && params.pageIndices.length > 0) {
    filter.page_indices = params.pageIndices;
  }
  if (Object.keys(filter).length > 0) {
    args.filter = filter;
  }

  return callCanvaMcpTool(client, "read-design", args);
}

export async function editCanvaDesign(
  client: Client,
  params: {
    transactionId: string;
    pageIndex?: number;
    operations?: Array<Record<string, unknown>>;
    finalize: "keep_open" | "commit" | "cancel";
  }
): Promise<Record<string, unknown>> {
  const args: Record<string, unknown> = {
    transaction_id: params.transactionId,
    finalize: params.finalize,
    user_intent:
      params.finalize === "commit"
        ? "Commit automated Kivo carousel edits to Canva design"
        : params.finalize === "cancel"
          ? "Cancel Canva editing transaction"
          : `Apply Kivo carousel edits on page ${params.pageIndex ?? 1}`,
  };

  if (params.finalize === "keep_open") {
    if (params.pageIndex) args.page_index = params.pageIndex;
    if (params.operations && params.operations.length > 0) {
      args.operations = params.operations;
    }
  }

  return callCanvaMcpTool(client, "edit-design", args);
}

export interface CanvaPageElementSummary {
  locatorId: string;
  kind: "text" | "image_slot" | "shape" | "line" | "other";
  box?: { top: number; left: number; width: number; height: number };
  text?: string;
  color?: string;
}

/**
 * Memilih desain acuan terbaik secara universal untuk Carousel Instagram:
 * memprioritaskan rasio 4:5 (1080x1350) atau 1:1 (1080x1080), multi-halaman,
 * dan menghindari dokumen A4 (794x1123) / whiteboard / presentasi 16:9.
 */
export async function pickBestCarouselSourceDesign(
  client: Client,
  params: { brandName?: string; desiredSlides: number }
): Promise<{ designId: string; pageCount: number; width: number; height: number } | null> {
  const byBrand =
    params.brandName && params.brandName.length >= 3
      ? await searchCanvaDesigns(client, {
          query: params.brandName.split(" ")[0],
          limit: 12,
        }).catch(() => [])
      : [];
  const recent = await searchCanvaDesigns(client, { limit: 20 });

  const seen = new Set<string>();
  const candidates = [...byBrand, ...recent].filter((d) => {
    if (seen.has(d.id)) return false;
    seen.add(d.id);
    if (d.designTypes.includes("whiteboard")) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  // Cek dimensi halaman dari maksimal 15 kandidat secara paralel
  const inspected = await Promise.all(
    candidates.slice(0, 15).map(async (c) => {
      try {
        const meta = await readCanvaDesign(client, {
          designId: c.id,
          fields: ["page_metadata"],
        });
        const pages = (meta.page_metadata as Array<Record<string, unknown>>) || [];
        const dim = (pages[0]?.dimensions as { width?: number; height?: number }) || {};
        const width = Number(dim.width || 0);
        const height = Number(dim.height || 0);
        const ratio = width > 0 && height > 0 ? width / height : 0;
        const lowerTitle = c.title.toLowerCase();

        let score = 0;
        // Prioritas utama: Instagram 4:5 Portrait (1080x1350 -> ratio 0.80)
        if (ratio >= 0.75 && ratio <= 0.85) score += 120;
        // Prioritas kedua: Instagram Square 1:1 (1080x1080 -> ratio 1.0)
        else if (ratio >= 0.95 && ratio <= 1.05) score += 75;
        // Penalti berat untuk A4 (794x1123 -> 0.707) atau 16:9 presentation (1.77)
        else if (
          (width === 794 && height === 1123) ||
          (width === 595 && height === 842) ||
          ratio > 1.4
        ) {
          score -= 80;
        }

        if (c.designTypes.includes("presentation")) score -= 60;
        // Prioritaskan desain yang jumlah halamannya cukup (>= desiredSlides) agar tidak kehilangan slide!
        if (c.pageCount >= params.desiredSlides) score += 75;
        else if (c.pageCount >= Math.max(4, params.desiredSlides - 1)) score += 35;
        else if (c.pageCount >= 3) score += 15;
        else if (c.pageCount >= 2) score += 5;

        if (
          /(carousel|instagram|ig\b|feed|post|konten|slide|transisi|cover)/i.test(
            lowerTitle
          )
        ) {
          score += 20;
        }
        if (/(sop\b|pkm\b|laporan|makalah|panduan|tugas|uas|uts|cv\b)/i.test(lowerTitle)) {
          score -= 90;
        }
        if (
          params.brandName &&
          lowerTitle.includes(params.brandName.split(" ")[0].toLowerCase())
        ) {
          score += 15;
        }

        return {
          designId: c.id,
          title: c.title,
          pageCount: c.pageCount,
          width,
          height,
          score,
        };
      } catch {
        return {
          designId: c.id,
          title: c.title,
          pageCount: c.pageCount,
          width: 0,
          height: 0,
          score: -50,
        };
      }
    })
  );

  inspected.sort((a, b) => b.score - a.score);
  const winner = inspected[0];
  if (!winner) return null;

  console.log(
    `[canva-mcp] Desain acuan terpilih: ${winner.designId} "${winner.title}" (${winner.width}x${winner.height}, ${winner.pageCount} hal, score=${winner.score})`
  );

  return {
    designId: winner.designId,
    pageCount: winner.pageCount,
    width: winner.width,
    height: winner.height,
  };
}

function extractNestedText(node: unknown): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) {
    return node
      .map((n) => extractNestedText(n))
      .filter(Boolean)
      .join(" ");
  }
  if (typeof node === "object") {
    const rec = node as Record<string, unknown>;
    const direct =
      (typeof rec.text === "string" && rec.text) ||
      (typeof rec.plain_text === "string" && rec.plain_text) ||
      (typeof rec.content === "string" && rec.content) ||
      "";
    const childrenParts: string[] = [];
    for (const key of ["textRegions", "textContents", "regions", "paragraphs", "runs", "children"]) {
      if (rec[key]) {
        const sub = extractNestedText(rec[key]);
        if (sub) childrenParts.push(sub);
      }
    }
    return [direct, ...childrenParts].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }
  return "";
}

/**
 * Ekstrak ringkasan elemen yang bisa diedit (teks, slot foto, shape) + koordinat box
 * dari respons read-design agar DeepSeek V4 Pro mengedit dengan presisi tinggi.
 */
export function summarizeCanvaPagesForAi(readData: Record<string, unknown>): {
  transactionId: string | null;
  thumbnailUrl: string | null;
  thumbnailsByPage: Record<number, string>;
  pagesSummary: Array<{
    pageIndex: number;
    pageId: string | null;
    dimensions?: { width: number; height: number };
    elements: CanvaPageElementSummary[];
  }>;
} {
  const transactionId = findStringByKeys(readData, [
    "transaction_id",
    "transactionId",
  ]);

  let thumbnailUrl: string | null = null;
  const thumbnailsByPage: Record<number, string> = {};
  const thumbs = readData.thumbnails;
  if (Array.isArray(thumbs) && thumbs.length > 0) {
    thumbnailUrl = findStringByKeys(thumbs[0], ["url", "thumbnail_url"]);
    thumbs.forEach((t, idx) => {
      const rec = t as Record<string, unknown>;
      const pageNum =
        typeof rec.page === "number"
          ? rec.page
          : typeof rec.page_index === "number"
            ? rec.page_index
            : idx + 1;
      const u = findStringByKeys(rec, ["url", "thumbnail_url"]);
      if (u) thumbnailsByPage[pageNum] = u;
    });
  } else if (thumbs && typeof thumbs === "object") {
    thumbnailUrl = findStringByKeys(thumbs, ["url", "thumbnail_url"]);
    if (thumbnailUrl) thumbnailsByPage[1] = thumbnailUrl;
  }

  const pagesSummary: Array<{
    pageIndex: number;
    pageId: string | null;
    dimensions?: { width: number; height: number };
    elements: CanvaPageElementSummary[];
  }> = [];

  const content = (readData.design_content || readData.document || readData) as Record<
    string,
    unknown
  >;
  const rawPages = (
    Array.isArray(content.pages)
      ? content.pages
      : Array.isArray((content.document as Record<string, unknown> | undefined)?.pages)
        ? ((content.document as Record<string, unknown>).pages as unknown[])
        : []
  ) as Array<Record<string, unknown>>;

  function collectElements(node: unknown, out: CanvaPageElementSummary[]) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) collectElements(item, out);
      return;
    }
    const rec = node as Record<string, unknown>;
    const locatorId =
      (typeof rec.locator_id === "string" && rec.locator_id) ||
      (typeof rec.locatorId === "string" && rec.locatorId) ||
      null;

    if (locatorId) {
      const rawType = String(rec.type || rec.kind || rec.element_type || "").toLowerCase();
      const paths = Array.isArray(rec.paths)
        ? (rec.paths as Array<Record<string, unknown>>)
        : [];
      const firstFill = paths[0]?.fill as Record<string, unknown> | undefined;
      const isMediaReplaceable =
        Boolean(firstFill?.isMediaReplaceable) ||
        Boolean((rec.fill as Record<string, unknown> | undefined)?.isMediaReplaceable) ||
        Boolean(firstFill?.media) ||
        rawType === "image" ||
        rawType === "embed";

      const extractedText = extractNestedText({
        text: rec.text,
        plain_text: rec.plain_text,
        content: rec.content,
        textContents: rec.textContents,
        textRegions: rec.textRegions,
        children: rawType === "text" ? rec.children : undefined,
      }).slice(0, 180);

      let kind: CanvaPageElementSummary["kind"] = "other";
      if (rawType === "text" || extractedText.length > 0) {
        kind = "text";
      } else if (isMediaReplaceable) {
        kind = "image_slot";
      } else if (rawType === "shape" || rawType === "rect") {
        kind = "shape";
      } else if (rawType === "line") {
        kind = "line";
      }

      const colorObj = (firstFill?.color || rec.color) as
        | { color?: string }
        | string
        | undefined;
      const colorVal =
        typeof colorObj === "string"
          ? colorObj
          : typeof colorObj?.color === "string"
            ? colorObj.color
            : undefined;

      const box =
        typeof rec.width === "number" && typeof rec.height === "number"
          ? {
              top: Math.round(Number(rec.top || 0)),
              left: Math.round(Number(rec.left || 0)),
              width: Math.round(rec.width),
              height: Math.round(rec.height),
            }
          : undefined;

      if (kind === "text" || kind === "image_slot" || kind === "shape") {
        out.push({
          locatorId,
          kind,
          ...(box ? { box } : {}),
          ...(extractedText ? { text: extractedText } : {}),
          ...(colorVal ? { color: colorVal } : {}),
        });
      }
    }

    // Rekursi ke elements / children (group)
    for (const key of ["elements", "children"]) {
      if (rec[key] && typeof rec[key] === "object") {
        collectElements(rec[key], out);
      }
    }
  }

  rawPages.forEach((pg, idx) => {
    const elements: CanvaPageElementSummary[] = [];
    collectElements(pg.elements || pg, elements);

    const seen = new Set<string>();
    const unique = elements.filter((el) => {
      if (seen.has(el.locatorId)) return false;
      seen.add(el.locatorId);
      return true;
    });

    const pageIndex =
      typeof pg.page_index === "number"
        ? pg.page_index
        : typeof pg.page_number === "number"
          ? pg.page_number
          : idx + 1;

    const dim = pg.dimensions as { width?: number; height?: number } | undefined;

    pagesSummary.push({
      pageIndex,
      pageId:
        (typeof pg.page_id === "string" && pg.page_id) ||
        (typeof pg.id === "string" && pg.id) ||
        null,
      ...(dim?.width && dim?.height
        ? { dimensions: { width: dim.width, height: dim.height } }
        : {}),
      elements: unique.slice(0, 35),
    });
  });

  return { transactionId, thumbnailUrl, thumbnailsByPage, pagesSummary };
}
