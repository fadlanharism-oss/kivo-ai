import OpenAI from "openai";
import type { ZodType, ZodTypeDef } from "zod";
import { estimateTokenCostUsd } from "@studio/shared";
import { workerEnv } from "./env.js";
import { recordUsageLog } from "./supabase.js";

let openRouterClient: OpenAI | null = null;

function getOpenRouterClient(): OpenAI {
  if (!openRouterClient) {
    if (!workerEnv.openRouterApiKey) {
      throw new Error("OPENROUTER_API_KEY belum diisi di file .env");
    }
    openRouterClient = new OpenAI({
      baseURL: "https://openrouter.ai/api/v1",
      apiKey: workerEnv.openRouterApiKey,
      defaultHeaders: {
        "HTTP-Referer": workerEnv.openRouterSiteUrl,
        "X-Title": workerEnv.openRouterAppName,
      },
    });
  }
  return openRouterClient;
}

/**
 * Ekstrak blok JSON bersih meskipun model membungkusnya dengan ```json ... ```
 */
function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export interface StructuredCallContext {
  userId: string;
  projectId?: string | null;
  renderJobId?: string | null;
  taskName: string;
}

/**
 * Memanggil OpenRouter (Vision / Text) dengan validasi Zod ketat + auto-retry 1x jika JSON cacat,
 * serta otomatis mencatat token & estimasi biaya USD ke tabel usage_logs.
 */
export async function callOpenRouterJson<T>(params: {
  model: string;
  systemPrompt: string;
  userContent:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
        | { type: "input_audio"; input_audio: { data: string; format: "mp3" | "wav" } }
      >;
  schema: ZodType<T, ZodTypeDef, unknown>;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
  context: StructuredCallContext;
}): Promise<T> {
  const client = getOpenRouterClient();
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: params.systemPrompt },
    {
      role: "user",
      content:
        params.userContent as OpenAI.Chat.Completions.ChatCompletionUserMessageParam["content"],
    },
  ];

  let lastError = "";

  for (let attempt = 1; attempt <= 2; attempt++) {
    const startMs = Date.now();
    const requestBody: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
      reasoning?: { effort: string };
    } = {
      model: params.model,
      temperature: params.temperature ?? 0.5,
      messages,
      response_format: { type: "json_object" },
      ...(params.maxTokens ? { max_tokens: params.maxTokens } : {}),
      ...(params.reasoningEffort
        ? { reasoning: { effort: params.reasoningEffort } }
        : {}),
    };
    const response = await client.chat.completions.create(requestBody);

    const elapsedSec = (Date.now() - startMs) / 1000;
    const rawContent = response.choices[0]?.message?.content ?? "";
    const inputTokens = response.usage?.prompt_tokens ?? 0;
    const outputTokens = response.usage?.completion_tokens ?? 0;

    // OpenRouter kadang mengirim cost langsung pada field usage.cost
    const usageWithCost = response.usage as
      | (OpenAI.Completions.CompletionUsage & { cost?: number })
      | undefined;
    const estimatedCostUsd =
      typeof usageWithCost?.cost === "number"
        ? usageWithCost.cost
        : estimateTokenCostUsd(params.model, inputTokens, outputTokens);

    await recordUsageLog({
      userId: params.context.userId,
      projectId: params.context.projectId,
      renderJobId: params.context.renderJobId,
      provider: "openrouter",
      modelId: params.model,
      taskName:
        attempt === 1
          ? params.context.taskName
          : `${params.context.taskName}_repair`,
      inputTokens,
      outputTokens,
      estimatedCostUsd,
      computeSeconds: Number(elapsedSec.toFixed(3)),
    });

    try {
      const jsonStr = extractJsonString(rawContent);
      const parsedJson = JSON.parse(jsonStr);
      const validated = params.schema.safeParse(parsedJson);
      if (validated.success) {
        return validated.data;
      }
      lastError = validated.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Invalid JSON output";
    }

    // Auto-retry perbaikan JSON sekali saja
    messages.push(
      { role: "assistant", content: rawContent },
      {
        role: "user",
        content: `Output JSON sebelumnya tidak lolos validasi skema: ${lastError}. Tolong perbaiki dan kembalikan HANYA objek JSON valid tanpa komentar tambahan.`,
      }
    );
  }

  throw new Error(
    `AI gagal menghasilkan JSON valid setelah 2 percobaan (${params.context.taskName}): ${lastError}`
  );
}

/**
 * Ekstrak potongan HTML bersih meskipun model membungkusnya dalam ```html ... ```
 */
function extractHtmlFragment(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstTag = trimmed.indexOf("<");
  const lastTag = trimmed.lastIndexOf(">");
  if (firstTag !== -1 && lastTag > firstTag) {
    return trimmed.slice(firstTag, lastTag + 1);
  }
  return trimmed;
}

/**
 * Memanggil OpenRouter untuk menghasilkan HTML/CSS/SVG murni (tanpa dibungkus JSON string
 * sehingga 0% risiko error escape tanda kutip & bisa dijalankan paralel per slide!).
 */
export async function callOpenRouterHtml(params: {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  context: StructuredCallContext;
}): Promise<string> {
  const client = getOpenRouterClient();
  const startMs = Date.now();

  const response = await client.chat.completions.create({
    model: params.model,
    temperature: params.temperature ?? 0.65,
    max_tokens: params.maxTokens ?? 3200,
    messages: [
      { role: "system", content: params.systemPrompt },
      { role: "user", content: params.userPrompt },
    ],
  });

  const elapsedSec = (Date.now() - startMs) / 1000;
  const rawContent = response.choices[0]?.message?.content ?? "";
  const inputTokens = response.usage?.prompt_tokens ?? 0;
  const outputTokens = response.usage?.completion_tokens ?? 0;

  const usageWithCost = response.usage as
    | (OpenAI.Completions.CompletionUsage & { cost?: number })
    | undefined;
  const estimatedCostUsd =
    typeof usageWithCost?.cost === "number"
      ? usageWithCost.cost
      : estimateTokenCostUsd(params.model, inputTokens, outputTokens);

  await recordUsageLog({
    userId: params.context.userId,
    projectId: params.context.projectId,
    renderJobId: params.context.renderJobId,
    provider: "openrouter",
    modelId: params.model,
    taskName: params.context.taskName,
    inputTokens,
    outputTokens,
    estimatedCostUsd,
    computeSeconds: Number(elapsedSec.toFixed(3)),
  });

  return extractHtmlFragment(rawContent);
}
