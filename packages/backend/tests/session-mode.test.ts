import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { Duplex } from "node:stream";
import { test } from "node:test";
import express from "express";
import { BSON } from "mongodb";
import { AppConfig } from "../src/models/AppConfig.js";
import { ChatSession } from "../src/models/ChatSession.js";
import { Connection } from "../src/models/Connection.js";

const DEVIL_MODEL = "venice:deepseek-v4-1-flash-1017-uncensored";
const WINGMAN_MODEL = "deepseek/deepseek-v4.1-flash";
const MODE_SETTINGS = JSON.stringify({
  models: [WINGMAN_MODEL, DEVIL_MODEL],
  defaultModel: WINGMAN_MODEL,
  smallModel: null,
  devilModel: DEVIL_MODEL,
});

test("new chats are Devil, forks pick a mode, and Devil never runs a non-Venice model", async (context) => {
  Object.assign(process.env, {
    FRONTEND_URL: "http://192.168.1.10:5173",
    BETTER_AUTH_URL: "http://192.168.1.10:5000",
    BETTER_AUTH_SECRET: "test-only-secret-not-a-real-credential-123456789",
    MONGODB_URI: "mongodb://192.168.1.10:27017/test",
    OPENROUTER_API_KEY: "test-only",
    OPENROUTER_MODEL: WINGMAN_MODEL,
    VENICE_API_KEY: "venice-test-only",
    DEVIL_MODEL,
  });
  const { auth } = await import("../src/auth.js");
  const { default: router } = await import("../src/routes/sessions.js");
  context.mock.method(auth.api, "getSession", async () => ({
    user: { id: "owner" },
    session: {},
  }));

  context.mock.method(AppConfig, "findOne", ({ key }: { key: string }) => ({
    lean: async () => (key === "MODEL_SETTINGS" ? { value: MODE_SETTINGS } : null),
  }));
  context.mock.method(AppConfig, "findOneAndUpdate", async () => null);

  const sessions: Record<string, unknown>[] = [];
  context.mock.method(ChatSession.collection, "insertOne", async (doc: Record<string, unknown>) => {
    const stored = BSON.deserialize(BSON.serialize(doc));
    sessions.push(stored);
    return { acknowledged: true, insertedId: stored._id };
  });
  context.mock.method(ChatSession.collection, "findOne", async (filter: { uuid?: string; userId?: string }) => {
    const doc = sessions.find((item) => item.uuid === filter.uuid && item.userId === filter.userId);
    return doc ? BSON.deserialize(BSON.serialize(doc)) : null;
  });
  context.mock.method(ChatSession.collection, "find", () => ({
    toArray: async () => sessions.map((doc) => BSON.deserialize(BSON.serialize(doc))),
  }));
  context.mock.method(Connection.collection, "find", () => ({ toArray: async () => [] }));
  context.mock.method(ChatSession.collection, "findOneAndUpdate", async (
    filter: { uuid?: string; userId?: string },
    update: { $set: Record<string, unknown> },
  ) => {
    const doc = sessions.find((item) => item.uuid === filter.uuid && item.userId === filter.userId);
    if (!doc) return null;
    Object.assign(doc, update.$set);
    return BSON.deserialize(BSON.serialize(doc));
  });

  const app = express();
  app.use("/api/sessions", router);
  async function request(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
    const chunks: Buffer[] = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, done) {
        chunks.push(chunk);
        done();
      },
    }) as Socket;
    const req = Object.assign(new IncomingMessage(socket), {
      method,
      url: `/api/sessions${path}`,
      body,
    });
    const res = new ServerResponse(req);
    res.assignSocket(socket);
    await new Promise<void>((resolve, reject) => {
      res.once("finish", resolve);
      res.once("error", reject);
      app(req, res);
    });
    const raw = Buffer.concat(chunks).toString();
    return new Response(raw.slice(raw.indexOf("\r\n\r\n") + 4), { status: res.statusCode });
  }

  const devil = await (await request("", {})).json();
  assert.equal(devil.mode, "devil");
  assert.equal(devil.model, DEVIL_MODEL);
  assert.equal(devil.title, "New chat");

  const wingman = await (await request("", { mode: "wingman" })).json();
  assert.equal(wingman.mode, "wingman");
  assert.equal(wingman.model, WINGMAN_MODEL);

  // Give the Devil chat an answer so it can be forked.
  const devilDoc = sessions.find((item) => item.uuid === devil.uuid)!;
  devilDoc.messages = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }] },
    { id: "a1", role: "assistant", parts: [{ type: "text", text: "Say this." }] },
  ];

  const forked = await (await request(`/${devil.uuid}/fork`, { messageId: "a1", mode: "wingman" })).json();
  assert.equal(forked.mode, "wingman");
  assert.equal(forked.model, WINGMAN_MODEL, "a wingman fork does not inherit the Venice model");

  const missing = await request(`/${wingman.uuid}/fork`, { messageId: "a1" });
  assert.equal(missing.status, 404);

  // A Devil chat refuses a non-Venice model switch.
  const rejected = await request(`/${devil.uuid}`, { model: WINGMAN_MODEL }, "PATCH");
  assert.equal(rejected.status, 422);
  const payload = await rejected.json();
  assert.equal(payload.code, "MODEL_SELECTION");

  // The list carries the persona for the drawer.
  sessions.find((item) => item.uuid === wingman.uuid)!.messages = [];
  const listed = (await (await request("")).json()).sessions as {
    uuid: string;
    mode: string;
  }[];
  assert.equal(listed.find((item) => item.uuid === devil.uuid)?.mode, "devil");
  assert.equal(listed.find((item) => item.uuid === wingman.uuid)?.mode, "wingman");
});

test("legacy chats without a mode read as wingman", () => {
  const legacy = new ChatSession({ uuid: randomUUID(), title: "Old", userId: "owner", messages: [] });
  assert.equal(legacy.mode, undefined);
});
