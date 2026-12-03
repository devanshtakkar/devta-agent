import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, RetryError, type LanguageModel } from "ai";
import { z } from "zod";
import { env } from "../env.js";

const VENICE_URL = "https://api.venice.ai/api/v1";
const VENICE_PREFIX = "venice:";
const CACHE_TTL_MS = 60 * 60 * 1000;

export function isVeniceModel(model: string): boolean {
  // Venice uses slashless IDs; legacy OpenRouter IDs always have a vendor slash.
  return model.startsWith(VENICE_PREFIX) && !model.includes("/");
}

function isValidModelId(model: string): boolean {
  if (isVeniceModel(model)) return /^venice:[a-z0-9][a-z0-9._-]*$/i.test(model);
  return /^~?[^\s/]+\/[^\s]+$/.test(model);
}

export const modelIdSchema = z.string().trim().min(1).max(160).refine(isValidModelId, "Invalid model ID");

export class ModelSelectionError extends Error {
  constructor(message: string, readonly status: number = 422) {
    super(message);
  }
}

const veniceModelSchema = z.object({
  id: z.string(),
  context_length: z.number().positive().optional(),
  model_spec: z.object({
    name: z.string().optional(),
    availableContextTokens: z.number().positive().optional(),
    offline: z.boolean().optional(),
    capabilities: z.object({
      supportsFunctionCalling: z.boolean().optional(),
      supportsResponseSchema: z.boolean().optional(),
      supportsVision: z.boolean().optional(),
      supportsMultipleImages: z.boolean().optional(),
      maxImages: z.number().int().positive().optional(),
    }),
  }),
});

interface VeniceModel {
  model: string;
  name: string;
  contextLength?: number;
  maxImages: number;
}

let catalog: { models: VeniceModel[]; expiresAt: number } | undefined;
let loadingCatalog: Promise<VeniceModel[]> | undefined;

async function fetchVeniceModels(apiKey: string): Promise<VeniceModel[]> {
  try {
    const response = await fetch(`${VENICE_URL}/models?type=text`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { data } = z.object({ data: z.array(z.unknown()) }).parse(await response.json());
    const models: VeniceModel[] = [];
    for (const entry of data) {
      const parsed = veniceModelSchema.safeParse(entry);
      if (!parsed.success) continue;
      const { id, context_length, model_spec: spec } = parsed.data;
      const model = `${VENICE_PREFIX}${id}`;
      const caps = spec.capabilities;
      if (
        !modelIdSchema.safeParse(model).success ||
        !isVeniceModel(model) ||
        spec.offline ||
        !caps.supportsFunctionCalling ||
        !caps.supportsResponseSchema
      ) continue;
      models.push({
        model,
        name: spec.name || id,
        contextLength: context_length ?? spec.availableContextTokens,
        maxImages: caps.supportsVision
          ? caps.maxImages ?? (caps.supportsMultipleImages ? Infinity : 1)
          : 0,
      });
    }
    catalog = { models, expiresAt: Date.now() + CACHE_TTL_MS };
    return models;
  } catch {
    throw new ModelSelectionError("Couldn’t load Venice models. Try again shortly.", 503);
  }
}

export async function getVeniceModels(): Promise<VeniceModel[]> {
  const apiKey = env.VENICE_API_KEY;
  if (!apiKey) throw new ModelSelectionError("Venice is not configured. Choose an OpenRouter model.", 503);
  if (catalog && catalog.expiresAt > Date.now()) return catalog.models;
  loadingCatalog ??= fetchVeniceModels(apiKey).finally(() => {
    loadingCatalog = undefined;
  });
  return loadingCatalog;
}

export function requireVeniceModel(models: VeniceModel[], model: string): VeniceModel {
  const entry = models.find((item) => item.model === model);
  if (!entry) {
    throw new ModelSelectionError("This Venice model is unavailable or doesn’t support Devta’s coaching tools. Choose another model.");
  }
  return entry;
}

const openrouter = createOpenRouter({ apiKey: env.OPENROUTER_API_KEY });
const venice = createOpenAICompatible({
  name: "venice",
  baseURL: VENICE_URL,
  apiKey: env.VENICE_API_KEY,
  includeUsage: true,
  supportsStructuredOutputs: true,
  supportedUrls: () => ({ "image/*": [/^data:image\/[\w.+-]+;base64,/i] }),
  transformRequestBody: (body) => {
    const format = body.response_format as
      | { type: "json_schema"; json_schema: Record<string, unknown> }
      | { type: "json_object" }
      | undefined;
    return {
      ...body,
      ...(format?.type === "json_schema" && {
        response_format: { ...format, json_schema: { ...format.json_schema, strict: true } },
      }),
      venice_parameters: { include_venice_system_prompt: false },
    };
  },
});

export async function selectLanguageModel(
  model: string,
  imageCount = 0,
): Promise<{ languageModel: LanguageModel; maxImages: number }> {
  if (!isVeniceModel(model)) return { languageModel: openrouter(model), maxImages: Infinity };
  const entry = requireVeniceModel(await getVeniceModels(), model);
  if (imageCount > entry.maxImages) {
    const limit = entry.maxImages === 0
      ? "doesn’t support screenshots"
      : `supports up to ${entry.maxImages} screenshot${entry.maxImages === 1 ? "" : "s"} at a time`;
    throw new ModelSelectionError(`This Venice model ${limit}. Choose a different model for this chat.`);
  }
  return {
    languageModel: venice.chatModel(model.slice(VENICE_PREFIX.length)),
    maxImages: entry.maxImages,
  };
}

export function veniceErrorMessage(error: unknown): string {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  const status = APICallError.isInstance(cause) ? cause.statusCode : undefined;
  console.error("Venice generation failed:", status ?? (error instanceof Error ? error.name : "Unknown error"));
  switch (status) {
    case 401:
    case 403:
      return "Venice rejected the API credentials. Check the server configuration or choose a different model.";
    case 402:
      return "Venice has insufficient API credits. Add credits or choose a different model.";
    case 429:
      return "Venice is rate limiting requests. Try again shortly or choose a different model.";
    default:
      return "Venice couldn’t complete the request. Try again or choose a different model.";
  }
}
