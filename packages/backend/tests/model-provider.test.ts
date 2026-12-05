import assert from "node:assert/strict";
import { test } from "node:test";
import { convertToModelMessages, generateObject, streamText, tool } from "ai";
import { z } from "zod";
import { AppConfig } from "../src/models/AppConfig.js";

test("Venice integrates with the existing picker, structured output, and streamed coaching tools", async (t) => {
  const legacyModel = "~google/gemini-2.5-flash:nitro";
  Object.assign(process.env, {
    FRONTEND_URL: "https://frontend.example",
    BETTER_AUTH_URL: "https://api.example",
    BETTER_AUTH_SECRET: "test-only",
    MONGODB_URI: "mongodb://database.example/devta_test",
    OPENROUTER_API_KEY: "openrouter-test-only",
    OPENROUTER_MODEL: legacyModel,
    VENICE_API_KEY: "venice-test-only",
  });
  const { env } = await import("../src/env.js");
  const { getVeniceModels, selectLanguageModel, modelIdSchema } = await import("../src/ai/model-provider.js");
  const {
    getContextLength,
    getModelSettings,
    resolveSmallModel,
    saveModelSettings,
    setLegacyModelConfig,
  } = await import("../src/services/model-info.js");

  const configs = new Map([
    ["OPENROUTER_MODEL", legacyModel],
    ["OPENROUTER_MODELS", JSON.stringify(["anthropic/claude-sonnet-4.5"])],
  ]);
  t.mock.method(AppConfig, "findOne", ({ key }: { key: string }) => ({
    lean: async () => configs.has(key) ? { value: configs.get(key) } : null,
  }));
  t.mock.method(AppConfig, "findOneAndUpdate", async (
    { key }: { key: string },
    { $set }: { $set: { value: string } },
  ) => configs.set(key, $set.value));

  const requests: { body: Record<string, unknown>; authorization: string | null }[] = [];
  let catalogRequests = 0;
  const capabilities = { supportsFunctionCalling: true, supportsResponseSchema: true };
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url === "https://openrouter.ai/api/v1/models") {
      return Response.json({ data: [{ id: "google/gemini-2.5-flash", context_length: 1_000_000 }] });
    }
    if (url === "https://api.venice.ai/api/v1/models?type=text") {
      catalogRequests++;
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer venice-test-only");
      return Response.json({ data: [
        {
          id: "vision-model",
          context_length: 200_000,
          model_spec: { name: "Vision Model", capabilities: { ...capabilities, supportsVision: true } },
        },
        { id: "text-model", model_spec: { capabilities, availableContextTokens: 64_000 } },
        {
          id: "no-tools",
          model_spec: { capabilities: { ...capabilities, supportsFunctionCalling: false } },
        },
        {
          id: "no-schema",
          model_spec: { capabilities: { ...capabilities, supportsResponseSchema: false } },
        },
        { id: "offline-model", model_spec: { capabilities, offline: true } },
      ] });
    }
    assert.equal(url, "https://api.venice.ai/api/v1/chat/completions");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    requests.push({ body, authorization: new Headers(init?.headers).get("authorization") });
    const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
    if (!body.stream) {
      return Response.json({
        choices: [{ message: { role: "assistant", content: '{"title":"Coffee chat"}' }, finish_reason: "stop" }],
        usage,
      });
    }
    const chunks = [
      {
        choices: [{
          index: 0,
          delta: {
            tool_calls: [{
              index: 0,
              id: "call_1",
              type: "function",
              function: { name: "proposeApproaches", arguments: '{"opener":"Hi"}' },
            }],
          },
          finish_reason: null,
        }],
      },
      { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
      { choices: [], usage },
    ];
    const events = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("");
    return new Response(`${events}data: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  });

  assert.equal((await getModelSettings()).defaultModel, legacyModel);
  assert.equal(await resolveSmallModel(), legacyModel);
  assert.equal(await resolveSmallModel("venice:vision-model"), "venice:vision-model");
  assert.equal(modelIdSchema.parse(legacyModel), legacyModel);
  const openRouter = await selectLanguageModel(legacyModel);
  assert.notEqual(typeof openRouter.languageModel, "string");
  assert.equal(await getContextLength(legacyModel), 1_000_000);

  const [catalog, vision] = await Promise.all([
    getVeniceModels(),
    selectLanguageModel("venice:vision-model", 1),
  ]);
  assert.equal(catalogRequests, 1);
  assert.deepEqual(catalog.map(({ model }) => model), ["venice:vision-model", "venice:text-model"]);
  assert.equal(await getContextLength("venice:text-model"), 64_000);
  await assert.rejects(selectLanguageModel("venice:no-tools"), /unavailable/);
  await assert.rejects(selectLanguageModel("venice:text-model", 1), /doesn’t support screenshots/);
  await assert.rejects(selectLanguageModel("venice:vision-model", 2), /up to 1 screenshot/);

  const title = await generateObject({
    model: vision.languageModel,
    schema: z.object({ title: z.string() }),
    prompt: "Give this chat a title",
  });
  assert.deepEqual(title.object, { title: "Coffee chat" });
  assert.equal(requests[0].authorization, "Bearer venice-test-only");
  assert.equal(requests[0].body.model, "vision-model");
  assert.deepEqual(requests[0].body.venice_parameters, { include_venice_system_prompt: false });
  const format = requests[0].body.response_format as { type: string; json_schema: { strict: boolean } };
  assert.equal(format.type, "json_schema");
  assert.equal(format.json_schema.strict, true);

  const result = streamText({
    model: vision.languageModel,
    tools: { proposeApproaches: tool({ inputSchema: z.object({ opener: z.string() }) }) },
    toolChoice: { type: "tool", toolName: "proposeApproaches" },
    messages: convertToModelMessages([{
      role: "user",
      parts: [{ type: "file", mediaType: "image/png", url: "data:image/png;base64,AAAA" }],
    }]),
  });
  assert.equal((await result.toolCalls)[0].toolName, "proposeApproaches");
  assert.equal((await result.usage).inputTokens, 100);
  assert.deepEqual(requests[1].body.stream_options, { include_usage: true });
  assert.match(JSON.stringify(requests[1].body.messages), /data:image\/png;base64,AAAA/);
  assert.deepEqual(requests[1].body.tool_choice, {
    type: "function",
    function: { name: "proposeApproaches" },
  });

  const models = [legacyModel, "venice:vision-model", "venice:text-model"];
  await saveModelSettings({ models, defaultModel: "venice:vision-model", smallModel: legacyModel });
  assert.equal((await getModelSettings()).defaultModel, "venice:vision-model");
  assert.equal(await resolveSmallModel(), legacyModel);
  assert.equal(await resolveSmallModel("venice:vision-model"), legacyModel);

  await saveModelSettings({ models, defaultModel: "venice:vision-model", smallModel: "venice:text-model" });
  assert.equal(await resolveSmallModel(legacyModel), "venice:text-model");
  env.VENICE_API_KEY = undefined;
  assert.deepEqual(await getModelSettings(), {
    models: [legacyModel],
    defaultModel: legacyModel,
    smallModel: null,
    devilModel: null,
    veniceEnabled: false,
  });
  assert.equal(await resolveSmallModel(), legacyModel);
  await assert.rejects(selectLanguageModel("venice:vision-model"), /not configured/);
  env.VENICE_API_KEY = "venice-test-only";
  await setLegacyModelConfig("OPENROUTER_MODEL", "anthropic/claude-sonnet-4.5");
  const restored = await getModelSettings();
  assert.equal(restored.defaultModel, "anthropic/claude-sonnet-4.5");
  assert.equal(restored.smallModel, "venice:text-model");
  assert.ok(restored.models.includes("venice:vision-model"));

  await saveModelSettings({ models: [legacyModel, "venice:vision-model"], defaultModel: legacyModel, smallModel: restored.smallModel });
  assert.equal((await getModelSettings()).smallModel, null);
  assert.equal(await resolveSmallModel(), legacyModel);
});
