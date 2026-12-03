import { z } from "zod";
import { getVeniceModels, isVeniceModel, modelIdSchema } from "../ai/model-provider.js";
import { env } from "../env.js";
import type { LegacyConfigKey } from "../models/AppConfig.js";
import { getConfig, readConfig, setConfig } from "./config.js";

const MODELS_URL = "https://openrouter.ai/api/v1/models";
const DEFAULT_CONTEXT_LENGTH = 128_000;
const CACHE_TTL_MS = 60 * 60 * 1000;

/** Most models a user can keep in the picker. */
const MAX_AVAILABLE_MODELS = 50;

/** Trim, drop invalid ids and remove duplicates while keeping order. */
function normalizeModelIds(values: unknown[]): string[] {
  const seen = new Set<string>();
  for (const raw of values) {
    const parsed = modelIdSchema.safeParse(raw);
    if (parsed.success) seen.add(parsed.data);
  }
  return [...seen];
}

interface OpenRouterModel {
  id?: string;
  context_length?: number;
}

let cache: { expiresAt: number; lengths: Map<string, number> } | null = null;

async function loadContextLengths(): Promise<Map<string, number>> {
  if (cache && cache.expiresAt > Date.now()) return cache.lengths;
  const res = await fetch(MODELS_URL, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`OpenRouter models request failed: ${res.status}`);
  }
  const body = (await res.json()) as { data?: OpenRouterModel[] };
  const lengths = new Map<string, number>();
  for (const model of body.data ?? []) {
    if (model.id && typeof model.context_length === "number") {
      lengths.set(model.id, model.context_length);
    }
  }
  cache = { expiresAt: Date.now() + CACHE_TTL_MS, lengths };
  return lengths;
}

/**
 * OpenRouter model ids may carry routing/feature suffixes (`:nitro`, `:floor`,
 * `:free`, `:batch`, ...) and a `~` prefix, which are not part of the base
 * model id listed in the models endpoint. Strip them for lookup.
 */
function baseModelId(modelId: string): string {
  return modelId.replace(/^~/, "").split(":")[0];
}

/** Context length for a model id, falling back to a sane default. */
export async function getContextLength(modelId: string): Promise<number> {
  try {
    if (isVeniceModel(modelId)) {
      const models = await getVeniceModels();
      return models.find((model) => model.model === modelId)?.contextLength ?? DEFAULT_CONTEXT_LENGTH;
    }
    const lengths = await loadContextLengths();
    return (
      lengths.get(modelId) ??
      lengths.get(baseModelId(modelId)) ??
      DEFAULT_CONTEXT_LENGTH
    );
  } catch (err) {
    console.error("Failed to fetch model context lengths:", err);
    return DEFAULT_CONTEXT_LENGTH;
  }
}

/** The configured default for new chats and scenario suggestions. */
export async function resolveModel(): Promise<string> {
  return (await getModelSettings()).defaultModel;
}

export async function getCurrentModelInfo(): Promise<{
  model: string;
  contextLength: number;
}> {
  const model = await resolveModel();
  const contextLength = await getContextLength(model);
  return { model, contextLength };
}

export const modelSettingsSchema = z.object({
  models: z.array(modelIdSchema).min(1).max(MAX_AVAILABLE_MODELS),
  defaultModel: modelIdSchema,
});

type ModelSettings = z.infer<typeof modelSettingsSchema>;

function modelsWithDefault(models: string[], defaultModel: string): string[] {
  const limited = models.slice(0, MAX_AVAILABLE_MODELS);
  if (limited.includes(defaultModel)) return limited;
  return [defaultModel, ...limited.slice(0, MAX_AVAILABLE_MODELS - 1)];
}

async function getSavedModelSettings(): Promise<ModelSettings> {
  try {
    const saved = await readConfig("MODEL_SETTINGS");
    if (saved) return modelSettingsSchema.parse(JSON.parse(saved));
  } catch (err) {
    console.error("Couldn’t read model settings:", err);
  }

  // Keep the existing default and curated list until the next Settings save.
  const [defaultModel, models] = await Promise.all([
    getConfig("OPENROUTER_MODEL").catch(() => env.OPENROUTER_MODEL),
    getConfig("OPENROUTER_MODELS")
      .then((value): unknown => JSON.parse(value))
      .then((value) => normalizeModelIds(Array.isArray(value) ? value : []).filter((model) => !isVeniceModel(model)))
      .catch(() => []),
  ]);
  return { defaultModel, models };
}

/** Available models plus the default used for new chats. */
export async function getModelSettings() {
  const saved = await getSavedModelSettings();
  const veniceEnabled = Boolean(env.VENICE_API_KEY);
  const models = veniceEnabled ? saved.models : saved.models.filter((model) => !isVeniceModel(model));
  const defaultModel = !veniceEnabled && isVeniceModel(saved.defaultModel)
    ? models[0] ?? env.OPENROUTER_MODEL
    : saved.defaultModel;
  return {
    models: modelsWithDefault(models, defaultModel),
    defaultModel,
    veniceEnabled,
  };
}

export async function saveModelSettings(settings: ModelSettings): Promise<void> {
  // The list and its default must change together.
  await setConfig("MODEL_SETTINGS", JSON.stringify(settings));
}

/** The old config API still reads and updates the OpenRouter portion of Settings. */
export async function getLegacyModelConfig(key: LegacyConfigKey): Promise<string> {
  const { models, defaultModel } = await getSavedModelSettings();
  const openRouterModels = models.filter((model) => !isVeniceModel(model));
  if (key === "OPENROUTER_MODELS") return JSON.stringify(openRouterModels);
  return isVeniceModel(defaultModel) ? openRouterModels[0] ?? env.OPENROUTER_MODEL : defaultModel;
}

export async function setLegacyModelConfig(key: LegacyConfigKey, value: string): Promise<string> {
  const { models, defaultModel } = await getSavedModelSettings();
  if (key === "OPENROUTER_MODEL") {
    const model = modelIdSchema.parse(value);
    if (isVeniceModel(model)) throw new Error("Expected an OpenRouter model");
    await saveModelSettings({ models: modelsWithDefault(models, model), defaultModel: model });
    return model;
  }
  const requested = z.array(modelIdSchema).parse(JSON.parse(value));
  if (requested.some(isVeniceModel)) throw new Error("Expected OpenRouter models");
  const combined = [...new Set([...models.filter(isVeniceModel), ...requested])];
  await saveModelSettings({ models: modelsWithDefault(combined, defaultModel), defaultModel });
  return JSON.stringify(requested);
}
