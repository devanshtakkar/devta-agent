import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { Duplex } from "node:stream";
import { test } from "node:test";
import express from "express";
import { BSON } from "mongodb";
import { Connection } from "../src/models/Connection.js";
import { ChatSession } from "../src/models/ChatSession.js";

test("forks retain their history and can move to the top level", { timeout: 10_000 }, async (context) => {
  Object.assign(process.env, {
    FRONTEND_URL: "http://192.168.1.10:5173",
    BETTER_AUTH_URL: "http://192.168.1.10:5000",
    BETTER_AUTH_SECRET: "test-only-secret-not-a-real-credential-123456789",
    MONGODB_URI: "mongodb://192.168.1.10:27017/test",
    OPENROUTER_API_KEY: "test-only",
  });
  const { auth } = await import("../src/auth.js");
  const { default: router } = await import("../src/routes/sessions.js");
  const { default: connectionsRouter } = await import("../src/routes/connections.js");
  let userId: string | null = "owner";
  context.mock.method(auth.api, "getSession", async () =>
    userId ? { user: { id: userId }, session: {} } : null,
  );

  const uuid = randomUUID();
  const model = "test/model";
  const text = (value: string) => ({ type: "text", text: value });
  const history = [
    {
      id: "question",
      role: "user",
      parts: [text("First question"), { type: "file", mediaType: "image/png", url: "data:image/png;base64,AA==" }],
      metadata: { sentAt: "2026-01-01T03:00:00Z" },
    },
    {
      id: "",
      role: "assistant",
      parts: [{
        type: "tool-proposeApproaches",
        toolCallId: "legacy-tool-call",
        state: "output-available",
        input: { overview: "First answer", starters: [] },
        output: { ok: true },
      }],
      metadata: { model },
    },
    { id: "followup", role: "user", parts: [text("Second question")] },
    { id: "answer", role: "assistant", parts: [text("Second answer")] },
  ];
  const source = new ChatSession({
    uuid,
    title: "Original chat",
    userId,
    model,
    messages: history,
    usage: { totalTokens: 100 },
    createdAt: new Date("2026-01-01T03:00:00Z"),
    updatedAt: new Date("2026-01-01T03:00:00Z"),
  }).toObject();
  const sessions = [source];
  const matchesSession = (
    doc: { uuid: string; userId: string },
    filter: { uuid?: string; userId?: string },
  ) => doc.uuid === filter.uuid && doc.userId === filter.userId;
  context.mock.method(ChatSession.collection, "find", (filter, options) => ({
    toArray: async () => {
      const visible = sessions.filter((doc) =>
        doc.userId === filter.userId && (!filter.uuid || filter.uuid.$in.includes(doc.uuid)),
      );
      // Simulate a full Recents list that no longer includes the original chat.
      const recent = options.limit ? visible.filter((doc) => doc.uuid !== uuid) : visible;
      return recent.map((doc) => BSON.deserialize(BSON.serialize(doc)));
    },
  }));
  context.mock.method(ChatSession.collection, "bulkWrite", async (writes) => {
    for (const { updateOne } of writes) {
      const { filter, update } = updateOne;
      const doc = sessions.find((doc) =>
        doc.userId === filter.userId && doc.uuid === filter.uuid && doc.parentSessionId === undefined,
      );
      Object.assign(doc, update.$set);
    }
    return { modifiedCount: writes.length };
  });
  context.mock.method(ChatSession.collection, "findOne", async (filter) => {
    const doc = sessions.find((doc) => matchesSession(doc, filter));
    return doc ? BSON.deserialize(BSON.serialize(doc)) : null;
  });
  context.mock.method(ChatSession.collection, "findOneAndUpdate", async (filter, update) => {
    const doc = sessions.find((doc) => matchesSession(doc, filter));
    if (!doc) return null;
    Object.assign(doc, update.$set);
    return BSON.deserialize(BSON.serialize(doc));
  });
  context.mock.method(ChatSession.collection, "insertOne", async (doc) => {
    sessions.push(doc);
    return { acknowledged: true, insertedId: doc._id };
  });
  let simulateMoveFailure = false;
  context.mock.method(ChatSession.collection, "updateOne", async (filter, update) => {
    if (update.$set.parentSessionId === null && simulateMoveFailure) {
      simulateMoveFailure = false;
      throw new Error("Temporary database write failure");
    }
    const doc = sessions.find((doc) => filter.uuid ? matchesSession(doc, filter) : String(doc._id) === String(filter._id));
    if (!doc || (filter.$or && doc.parentSessionId === null)) {
      return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
    }
    Object.assign(doc, BSON.deserialize(BSON.serialize(update.$set)));
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
  const connections: Record<string, unknown>[] = [];
  context.mock.method(Connection.collection, "findOne", async (filter) => {
    const doc = connections.find(({ userId, originSessionId }) => userId === filter.userId && originSessionId === filter.originSessionId);
    return doc ? BSON.deserialize(BSON.serialize(doc)) : null;
  });
  context.mock.method(Connection.collection, "insertOne", async (doc) => {
    connections.push(doc);
    return { acknowledged: true, insertedId: doc._id };
  });
  context.mock.method(Connection.collection, "find", () => ({ toArray: async () => [] }));
  context.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).endsWith("/models")) return Response.json({ data: [] });
    assert.match(String(url), /\/chat\/completions$/);
    const chunk = {
      choices: [{ index: 0, delta: { content: "Reply in the new chat." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
    };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  });

  const app = express();
  app.use("/api/sessions", router);
  app.use("/api/connections", connectionsRouter);
  // Exercise Express routing and the streaming response without opening a port.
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
      url: path.startsWith("/api/") ? path : `/api/sessions/${path}`,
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

  const original = await (await request(uuid)).json();
  assert.ok(original.messages[1].id, "legacy answers get a visible message ID");
  const forkPath = `${uuid}/fork`;
  assert.equal((await request(forkPath, {})).status, 400);
  assert.equal((await request(forkPath, { messageId: "question" })).status, 404);
  userId = "other-user";
  assert.equal((await request(forkPath, { messageId: original.messages[1].id })).status, 404);
  userId = null;
  assert.equal((await request(forkPath, { messageId: original.messages[1].id })).status, 401);
  assert.equal(sessions.length, 1);
  userId = "owner";

  const result = await request(forkPath, { messageId: original.messages[1].id });
  assert.equal(result.status, 201);
  const fork = await result.json();
  assert.notEqual(fork.uuid, uuid);
  assert.equal(fork.title, "Fork: Original chat");
  assert.equal(fork.parentSessionId, uuid);
  assert.equal(fork.model, model);
  assert.equal(fork.usage, null);
  assert.deepEqual(fork.messages, original.messages.slice(0, 2));
  assert.deepEqual(await (await request(fork.uuid)).json(), fork);

  const followup = { id: "fork-followup", role: "user", parts: [text("Continue here")] };
  const chat = await request(`${fork.uuid}/chat`, { messages: [...fork.messages, followup] });
  assert.equal(chat.status, 200);
  const stream = await chat.text();
  const start = /^data: ({"type":"start".+})$/m.exec(stream);
  assert.ok(start, stream);
  const { messageId } = JSON.parse(start[1]);
  assert.ok(messageId, "the stream tells the browser which ID to use");
  const nestedResult = await request(`${fork.uuid}/fork`, { messageId });
  assert.equal(nestedResult.status, 201);
  const nested = await nestedResult.json();
  assert.equal(nested.parentSessionId, fork.uuid);
  assert.deepEqual(nested.messages.slice(0, 2), fork.messages);
  assert.equal(nested.messages.at(-2).id, followup.id);
  assert.equal(nested.messages.at(-1).id, messageId);
  assert.ok(nested.messages.at(-1).parts.some((part: { text?: string }) => part.text === "Reply in the new chat."));
  assert.deepEqual(await (await request(uuid)).json(), original);

  const legacy = new ChatSession({
    uuid: randomUUID(),
    title: "Fork: Original chat",
    userId,
    messages: original.messages.slice(0, 2),
    createdAt: new Date("2026-01-02T03:00:00Z"),
    updatedAt: new Date("2026-01-02T03:00:00Z"),
  }).toObject();
  const unrelated = new ChatSession({
    uuid: randomUUID(),
    title: legacy.title,
    userId,
    messages: history.slice(2),
    createdAt: legacy.createdAt,
    updatedAt: legacy.updatedAt,
  }).toObject();
  sessions.push(legacy, unrelated);

  const list = (await (await request("")).json()).sessions;
  assert.equal(list.find((s: { uuid: string }) => s.uuid === fork.uuid).parentSessionId, uuid);
  assert.equal(list.find((s: { uuid: string }) => s.uuid === nested.uuid).parentSessionId, fork.uuid);
  assert.ok(list.some((s: { uuid: string }) => s.uuid === uuid), "includes an ancestor outside Recents");
  assert.equal(list.find((s: { uuid: string }) => s.uuid === unrelated.uuid).parentSessionId, null);
  assert.equal((await (await request(legacy.uuid)).json()).parentSessionId, uuid, "recovery is persisted");
  userId = "other-user";
  assert.deepEqual((await (await request("")).json()).sessions, []);
  assert.equal((await request(fork.uuid, { parentSessionId: null }, "PATCH")).status, 404);
  userId = "owner";
  assert.equal((await request(fork.uuid, { parentSessionId: nested.uuid }, "PATCH")).status, 400);

  const save = {
    name: "Test connection",
    originSessionId: fork.uuid,
    toolCallId: "test-connection-tool",
    event: { type: "approach", title: "First interaction" },
  };
  simulateMoveFailure = true;
  const log = context.mock.method(console, "error", () => {});
  assert.equal((await request("/api/connections", save)).status, 500);
  log.mock.restore();
  assert.equal((await (await request(fork.uuid)).json()).parentSessionId, uuid);
  const retryResponse = await request("/api/connections", save);
  assert.equal(retryResponse.status, 200);
  const saved = await retryResponse.json();
  assert.equal(saved.originSessionId, fork.uuid);
  assert.equal(saved.events.length, 1, "retry does not duplicate the connection event");
  const moved = await (await request(fork.uuid)).json();
  assert.equal(moved.parentSessionId, null);
  assert.deepEqual(moved.messages, nested.messages);
  assert.equal((await (await request(nested.uuid)).json()).parentSessionId, fork.uuid);

  const keepNested = await request("/api/connections", {
    name: "Keep nested",
    originSessionId: nested.uuid,
    promoteOriginSession: false,
  });
  assert.equal(keepNested.status, 201);
  assert.equal((await (await request(nested.uuid)).json()).parentSessionId, fork.uuid);
  assert.equal((await request(nested.uuid, { parentSessionId: null }, "PATCH")).status, 200);
  assert.equal((await (await request(nested.uuid)).json()).parentSessionId, null);

  const defaultMove = await request("/api/connections", {
    name: "Move on save",
    originSessionId: legacy.uuid,
  });
  assert.equal(defaultMove.status, 201);
  assert.equal((await (await request(legacy.uuid)).json()).parentSessionId, null);
});
