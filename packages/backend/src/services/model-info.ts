import { z } from "zod";
import { getVeniceModels, isVeniceModel, modelIdSchema, ModelSelectionError } from "../ai/model-provider.js";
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

/** The configured default for new chats. */
export async function resolveModel(): Promise<string> {
  return (await getModelSettings()).defaultModel;
}

/**
 * First OpenRouter model in the saved list, for a wingman chat that must not
 * inherit a Venice model from its fork source.
 */
export async function resolveWingmanModel(): Promise<string> {
  const { models } = await getModelSettings();
  return models.find((model) => !isVeniceModel(model)) ?? env.OPENROUTER_MODEL;
}

/**
 * Default model for a Devil chat: the Venice model chosen in Settings, else
 * the first saved Venice model, else the configured fallback. Devil mode runs
 * only on Venice, so this throws when Venice is not configured at all.
 */
export async function resolveDevilModel(): Promise<string> {
  const { devilModel } = await getModelSettings();
  if (!devilModel) {
    throw new ModelSelectionError(
      "Devil mode needs Venice. Add VENICE_API_KEY on the server, then pick a Venice model in Settings.",
      503,
    );
  }
  return devilModel;
}

/** Use the small model when configured, otherwise the task's usual model. */
export async function resolveSmallModel(fallback?: string): Promise<string> {
  const { smallModel, defaultModel } = await getModelSettings();
  return smallModel ?? fallback ?? defaultModel;
}

export async function getCurrentModelInfo(): Promise<{
  model: string;
  contextLength: number;
}> {
  const model = await resolveModel();
  const contextLength = await getContextLength(model);
  return { model, contextLength };
}

export const modelSettingsSchema = z
  .object({
    models: z.array(modelIdSchema).min(1).max(MAX_AVAILABLE_MODELS),
    defaultModel: modelIdSchema,
    smallModel: modelIdSchema.nullish(),
    /** Venice model that new Devil chats start on. */
    devilModel: modelIdSchema.nullish(),
  })
  .refine((settings) => !settings.devilModel || isVeniceModel(settings.devilModel), {
    message: "The Devil model must be a Venice model",
    path: ["devilModel"],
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

/** Available models, the chat default, and the optional model for small tasks. */
export async function getModelSettings() {
  const saved = await getSavedModelSettings();
  const veniceEnabled = Boolean(env.VENICE_API_KEY);
  const available = veniceEnabled ? saved.models : saved.models.filter((model) => !isVeniceModel(model));
  const defaultModel = !veniceEnabled && isVeniceModel(saved.defaultModel)
    ? available[0] ?? env.OPENROUTER_MODEL
    : saved.defaultModel;
  const veniceModels = available.filter(isVeniceModel);
  // Any Venice model can run Devil mode, so a fresh install still starts on a
  // working default instead of failing the first chat.
  const devilModel = veniceEnabled
    ? veniceModels.includes(saved.devilModel ?? "")
      ? (saved.devilModel as string)
      : veniceModels[0] ?? env.DEVIL_MODEL
    : null;
  const models = modelsWithDefault(
    devilModel && !available.includes(devilModel) ? [...available, devilModel] : available,
    defaultModel,
  );
  return {
    models,
    defaultModel,
    smallModel: saved.smallModel && models.includes(saved.smallModel) ? saved.smallModel : null,
    devilModel: devilModel && models.includes(devilModel) ? devilModel : null,
    veniceEnabled,
  };
}

export async function saveModelSettings(settings: ModelSettings): Promise<void> {
  // Save the list and the selections together, including after legacy list edits.
  const { models, defaultModel, smallModel, devilModel } = settings;
  await setConfig("MODEL_SETTINGS", JSON.stringify({
    models,
    defaultModel,
    smallModel: smallModel && models.includes(smallModel) ? smallModel : null,
    devilModel: devilModel && isVeniceModel(devilModel) && models.includes(devilModel) ? devilModel : null,
  }));
}

/** The old config API still reads and updates the OpenRouter portion of Settings. */
export async function getLegacyModelConfig(key: LegacyConfigKey): Promise<string> {
  const { models, defaultModel } = await getSavedModelSettings();
  const openRouterModels = models.filter((model) => !isVeniceModel(model));
  if (key === "OPENROUTER_MODELS") return JSON.stringify(openRouterModels);
  return isVeniceModel(defaultModel) ? openRouterModels[0] ?? env.OPENROUTER_MODEL : defaultModel;
}

export async function setLegacyModelConfig(key: LegacyConfigKey, value: string): Promise<string> {
  const { models, defaultModel, smallModel, devilModel } = await getSavedModelSettings();
  if (key === "OPENROUTER_MODEL") {
    const model = modelIdSchema.parse(value);
    if (isVeniceModel(model)) throw new Error("Expected an OpenRouter model");
    await saveModelSettings({ models: modelsWithDefault(models, model), defaultModel: model, smallModel, devilModel });
    return model;
  }
  const requested = z.array(modelIdSchema).parse(JSON.parse(value));
  if (requested.some(isVeniceModel)) throw new Error("Expected OpenRouter models");
  const combined = [...new Set([...models.filter(isVeniceModel), ...requested])];
  await saveModelSettings({ models: modelsWithDefault(combined, defaultModel), defaultModel, smallModel, devilModel });
  return JSON.stringify(requested);
}
