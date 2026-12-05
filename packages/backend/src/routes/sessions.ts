import { Router, type NextFunction, type Request, type Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import {
  convertToModelMessages,
  generateObject,
  hasToolCall,
  stepCountIs,
  streamText,
  type UIMessage,
} from "ai";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import {
  isVeniceModel,
  modelIdSchema,
  ModelSelectionError,
  selectLanguageModel,
  veniceErrorMessage,
} from "../ai/model-provider.js";
import {
  getContextLength,
  resolveModel,
  resolveSmallModel,
  resolveDevilModel,
} from "../services/model-info.js";
import { chatTools, systemPromptFor } from "../ai/coach.js";
import {
  buildConnectionContext,
  connectionHistoryTools,
  withoutConnectionHistory,
} from "../ai/connection-context.js";
import { messageTimeSchema, messageTimeline, timestampUserMessages } from "../ai/message-timeline.js";
import { ChatSession } from "../models/ChatSession.js";
import { Connection } from "../models/Connection.js";

const router: Router = Router();

const uuidParamSchema = z.object({ uuid: z.string().uuid("invalid session id") });

/** Typed override required to delete a chat that is linked to a connection. */
const DELETE_CONFIRMATION = "CONFIRM";

const patchBodySchema = z
  .object({
    title: z.string().trim().min(1, "title is required").max(80).optional(),
    model: modelIdSchema.optional(),
    parentSessionId: z.null().optional(),
  })
  .refine((body) => body.title !== undefined || body.model !== undefined || body.parentSessionId === null, {
    message: "title, model or parentSessionId is required",
  });

const messagePartSchema = z.object({ type: z.string() }).passthrough();

const uiMessageSchema = z.object({
  id: z.string().optional(),
  role: z.enum(["system", "user", "assistant"]),
  parts: z.array(messagePartSchema),
  metadata: z.unknown().optional(),
});

const chatBodySchema = z.object({
  messages: z.array(uiMessageSchema).min(1, "messages are required"),
  intent: z.enum(["approaches", "branches", "capture"]).optional(),
  model: modelIdSchema.optional(),
  clientTime: messageTimeSchema.optional().catch(undefined),
});

const forkBodySchema = z.object({
  messageId: z.string().trim().min(1),
  /** Persona for the fork; defaults to the source chat's mode. */
  mode: z.enum(["wingman", "devil"]).optional(),
});

const titleSchema = z.object({
  title: z.string().describe("Short chat title, 5 words max, no quotes or emoji."),
});

/** Decoded-size ceiling for a single attached image (1 MB), mirrored client-side. */
const MAX_IMAGE_BYTES = 1_000_000;
/** Total decoded image bytes kept per session (stays under Mongo's 16 MB doc cap). */
const MAX_STORED_IMAGE_BYTES = 8_000_000;

type StoredMessage = z.infer<typeof uiMessageSchema>;
type MessagePart = StoredMessage["parts"][number];

interface FilePartLike {
  type: string;
  mediaType?: unknown;
  url?: unknown;
}

/** A `file` part carrying an image data URL (base64 payload). */
function isImagePart(part: { type: string }): boolean {
  const p = part as FilePartLike;
  return (
    p.type === "file" &&
    typeof p.mediaType === "string" &&
    p.mediaType.startsWith("image/") &&
    typeof p.url === "string" &&
    p.url.startsWith("data:")
  );
}

/** Byte size of a data URL's base64 payload (without decoding it). */
function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function imageBytes(part: { type: string }): number {
  const url = (part as FilePartLike).url;
  return typeof url === "string" ? dataUrlBytes(url) : 0;
}

/**
 * Keep the newest image parts within a per-session byte budget, dropping the
 * oldest images so a long chat can never overflow the Mongo document limit.
 */
function capStoredImages(messages: StoredMessage[]): StoredMessage[] {
  let budget = MAX_STORED_IMAGE_BYTES;
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i--) {
    const message = out[i];
    const parts = message.parts ?? [];
    let dropped = false;
    const kept: MessagePart[] = [];
    for (const part of parts) {
      if (!isImagePart(part)) {
        kept.push(part);
        continue;
      }
      const bytes = imageBytes(part);
      if (bytes <= budget) {
        budget -= bytes;
        kept.push(part);
      } else {
        dropped = true;
      }
    }
    if (dropped) out[i] = { ...message, parts: kept };
  }
  return out;
}

interface TokenUsage {
  model?: string;
  contextLength?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

type SessionMode = "wingman" | "devil";

interface SessionSnapshot {
  uuid: string;
  title: string;
  parentSessionId?: string | null;
  mode?: SessionMode;
  model?: string | null;
  messages: StoredMessage[];
  createdAt: Date;
  updatedAt: Date;
  usage?: TokenUsage | null;
}

function getUserId(req: Request): string {
  const user = (req as Request & { user?: { id?: unknown; _id?: unknown } }).user;
  const id = user?.id ?? user?._id;
  return String(id ?? "");
}

function iso(d: Date | string): string {
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

/** Stored/streamed messages need a stable, non-empty id. */
function normalizeMessages(messages: StoredMessage[]): StoredMessage[] {
  const ids = messages.map((message) => (message.id ?? "").trim());
  const reserved = new Set(ids);
  const seen = new Set<string>();
  return messages.map((message, index) => {
    let id = ids[index];
    if (!id || seen.has(id)) {
      // Older responses can lack an ID. The chat view and fork request must
      // resolve the same ID without rewriting the source transcript.
      const hash = createHash("sha256")
        .update(JSON.stringify([index, message.role, message.parts, message.metadata]))
        .digest("hex");
      id = `legacy-${hash}`;
      while (reserved.has(id)) id += "-";
      reserved.add(id);
    }
    seen.add(id);
    return { ...message, id };
  });
}

function messageText(message: Pick<StoredMessage, "parts">): string {
  return (message.parts ?? [])
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => String((p as { text?: unknown }).text ?? ""))
    .join(" ")
    .trim();
}

/**
 * Persist the turn. Image parts are kept as base64 data URLs so screenshots
 * survive reloads; reasoning is transient and oversized/other files are dropped.
 */
function toStoredMessage(message: UIMessage): StoredMessage {
  return {
    id: message.id,
    role: message.role,
    parts: (message.parts ?? []).filter((p) => {
      if (p.type === "reasoning") return false;
      if (p.type === "file") return isImagePart(p) && imageBytes(p) <= MAX_IMAGE_BYTES;
      return true;
    }),
    metadata: message.metadata,
  };
}

/**
 * Reasoning is turn-local, so drop it before the model call. Doing so can
 * leave a tool-only assistant turn empty (tool parts with no result are also
 * dropped during conversion), which providers reject — so drop those too.
 *
 * Only the images from the most recent message with attachments are sent as
 * image context. Older images stay in history but are stripped from the prompt.
 */
function forModel(messages: UIMessage[], maxImages: number): UIMessage[] {
  let lastImageIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const count = (messages[i].parts ?? []).filter(isImagePart).length;
    if (count > 0) {
      // Older screenshots can stay in history when switching to a text-only model.
      if (count <= maxImages) lastImageIndex = i;
      break;
    }
  }

  const out: UIMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message.role !== "assistant") {
      const parts = (message.parts ?? []).filter(
        (p) => p.type !== "file" || (i === lastImageIndex && isImagePart(p)),
      );
      if (parts.length > 0) out.push({ ...message, parts });
      continue;
    }
    const parts = (message.parts ?? []).filter((p) => p.type !== "reasoning");
    const hasContent = parts.some((p) => {
      if (p.type === "text") return Boolean((p as { text?: string }).text?.trim());
      if (p.type === "file") return true;
      const tool = p as { type: string; state?: string };
      if (tool.type === "dynamic-tool" || tool.type.startsWith("tool-")) {
        return tool.state === "output-available" || tool.state === "output-error";
      }
      return false;
    });
    if (hasContent) out.push({ ...message, parts });
  }
  return out;
}

function forkTitle(title: string): string {
  return `Fork: ${title}`.slice(0, 80).trimEnd();
}

/**
 * Devil chats speak through uncensored Venice models; wingman chats through
 * OpenRouter. One check keeps an aligned provider from answering a devil chat
 * (or vice versa) after a model switch or a fork.
 */
function modelFitsMode(model: string | null | undefined, mode: SessionMode): boolean {
  if (!model) return false;
  return mode === "devil" ? isVeniceModel(model) : !isVeniceModel(model);
}

/** Recover old forks only when the generated title and copied turns agree. */
function recoverForkParents(docs: SessionSnapshot[]) {
  const recovered = new Map<string, string>();
  const messages = new Map(docs.map((doc) => [doc.uuid, normalizeMessages(doc.messages ?? [])]));
  for (const child of docs) {
    if (child.parentSessionId !== undefined || !child.title.startsWith("Fork: ")) continue;
    const childMessages = messages.get(child.uuid)!;
    let bestMatch = 0;
    let parentId: string | undefined;
    for (const parent of docs) {
      if (parent.createdAt >= child.createdAt || forkTitle(parent.title) !== child.title) continue;
      const parentMessages = messages.get(parent.uuid)!;
      let sharedAnswer = 0;
      for (const [index, message] of childMessages.entries()) {
        const candidate = parentMessages[index];
        if (candidate?.id !== message.id || candidate.role !== message.role) break;
        if (message.role === "assistant" && index > 0) sharedAnswer = index + 1;
      }
      if (sharedAnswer === 0 || sharedAnswer < bestMatch) continue;
      parentId = sharedAnswer > bestMatch ? parent.uuid : undefined;
      bestMatch = sharedAnswer;
    }
    if (parentId) recovered.set(child.uuid, parentId);
  }
  return recovered;
}

function toListItem(doc: SessionSnapshot) {
  const messages = doc.messages ?? [];
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  return {
    uuid: doc.uuid,
    title: doc.title,
    parentSessionId: doc.parentSessionId ?? null,
    mode: doc.mode ?? "wingman",
    updatedAt: iso(doc.updatedAt),
    createdAt: iso(doc.createdAt),
    messageCount: messages.length,
    preview: lastUser ? messageText(lastUser).slice(0, 80) : "",
  };
}

function toSessionDetail(doc: SessionSnapshot) {
  return {
    uuid: doc.uuid,
    title: doc.title,
    parentSessionId: doc.parentSessionId,
    mode: doc.mode ?? "wingman",
    model: doc.model ?? null,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
    messages: normalizeMessages(doc.messages ?? []),
    usage: doc.usage
      ? {
          model: doc.usage.model ?? "",
          contextLength: doc.usage.contextLength ?? 0,
          inputTokens: doc.usage.inputTokens ?? 0,
          outputTokens: doc.usage.outputTokens ?? 0,
          totalTokens: doc.usage.totalTokens ?? 0,
        }
      : null,
  };
}

/** Fire-and-forget AI title for the first message; never throws. */
function refreshTitleIfDefault(
  sessionId: unknown,
  situation: string,
  chatModel: string,
) {
  void (async () => {
    let modelId = chatModel;
    try {
      const session = await ChatSession.findById(sessionId).lean<{
        title: string;
      } | null>();
      if (!session || session.title !== "New chat") return;
      modelId = await resolveSmallModel(chatModel);
      const { languageModel } = await selectLanguageModel(modelId);
      const { object } = await generateObject({
        model: languageModel,
        schema: titleSchema,
        system:
          "Generate a very short chat title (5 words max, plain text, no quotes, no emoji) summarising the user's request.",
        messages: [{ role: "user", content: [{ type: "text" as const, text: situation }] }],
      });
      const title = object.title.trim().slice(0, 80);
      if (!title) return;
      await ChatSession.updateOne(
        { _id: sessionId, title: "New chat" },
        { $set: { title } },
      );
    } catch (err) {
      if (isVeniceModel(modelId)) veniceErrorMessage(err);
      else console.error("AI title generation failed:", err);
    }
  })();
}

/** Persist the model + token accounting for the turn; never throws. */
async function persistUsage(
  sessionId: unknown,
  modelId: string,
  result: {
    usage: Promise<{
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    }>;
  },
) {
  try {
    const [usage, contextLength] = await Promise.all([
      result.usage,
      getContextLength(modelId),
    ]);
    await ChatSession.updateOne(
      { _id: sessionId },
      {
        $set: {
          usage: {
            model: modelId,
            contextLength,
            inputTokens: usage.inputTokens ?? 0,
            outputTokens: usage.outputTokens ?? 0,
            totalTokens: usage.totalTokens ?? 0,
          },
        },
      },
    );
  } catch (err) {
    console.error("Failed to persist token usage:", err);
  }
}

router.post("/", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = getUserId(req);
    // New chats start in devil mode (product decision); wingman remains
    // reachable via fork or an explicit `mode` in the body.
    const mode = req.body?.mode === "wingman" ? "wingman" : "devil";
    const model = mode === "devil" ? await resolveDevilModel() : await resolveModel();
    const doc = await ChatSession.create({
      uuid: randomUUID(),
      userId,
      title: "New chat",
      parentSessionId: null,
      mode,
      model,
      messages: [],
    });
    return res.status(201).json({
      uuid: doc.uuid,
      title: doc.title,
      parentSessionId: null,
      mode: doc.mode,
      model: doc.model ?? null,
      messageCount: 0,
      preview: "",
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    });
  } catch (err) {
    if (err instanceof ModelSelectionError) {
      return res.status(err.status).json({ error: err.message, code: "MODEL_SELECTION" });
    }
    return next(err);
  }
});

router.get("/", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = getUserId(req);
    const docs = await ChatSession.find({ userId })
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean<SessionSnapshot[]>();

    // Keep old parents of recent forks visible even when they're outside the
    // Recents limit. A deleted parent simply leaves its children at the top level.
    const lookedUp = new Set(docs.map((doc) => doc.uuid));
    let level = docs;
    while (level.length > 0) {
      const missing = new Set<string>();
      for (const { parentSessionId } of level) {
        if (parentSessionId && !lookedUp.has(parentSessionId)) missing.add(parentSessionId);
      }
      if (missing.size === 0) break;
      for (const uuid of missing) lookedUp.add(uuid);
      level = await ChatSession.find({ userId, uuid: { $in: [...missing] } })
        .lean<SessionSnapshot[]>();
      docs.push(...level);
    }

    if (docs.some((doc) => doc.parentSessionId === undefined && doc.title.startsWith("Fork: "))) {
      const recovered = recoverForkParents(docs);
      if (recovered.size > 0) {
        await ChatSession.bulkWrite([...recovered].map(([uuid, parentSessionId]) => ({
          updateOne: {
            filter: { userId, uuid, parentSessionId: { $exists: false } },
            update: { $set: { parentSessionId } },
            timestamps: false,
          },
        })));
        for (const doc of docs) {
          const parentId = recovered.get(doc.uuid);
          if (parentId) doc.parentSessionId = parentId;
        }
      }
    }

    const sessions = docs.map(toListItem);
    const connections = sessions.length
      ? await Connection.find({
          userId,
          originSessionId: { $in: sessions.map((session) => session.uuid) },
        })
          .select("originSessionId name")
          .lean<{ originSessionId: string; name: string }[]>()
      : [];
    const connectionNames = new Map(
      connections.map((connection) => [connection.originSessionId, connection.name]),
    );

    return res.json({
      sessions: sessions.map((session) => ({
        ...session,
        connectionName: connectionNames.get(session.uuid) ?? null,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/:uuid", requireAuth, async (req: Request, res: Response) => {
  const parsed = uuidParamSchema.safeParse(req.params);
  if (!parsed.success) return res.status(400).json({ error: "Invalid session id" });
  const doc = await ChatSession.findOne({
    uuid: parsed.data.uuid,
    userId: getUserId(req),
  }).lean<SessionSnapshot | null>();
  if (!doc) return res.status(404).json({ error: "Session not found" });
  return res.json(toSessionDetail(doc));
});

router.post("/:uuid/fork", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  const parsedParam = uuidParamSchema.safeParse(req.params);
  if (!parsedParam.success) return res.status(400).json({ error: "Invalid session id" });
  const parsedBody = forkBodySchema.safeParse(req.body);
  if (!parsedBody.success) return res.status(400).json({ error: "Invalid message id" });

  try {
    const userId = getUserId(req);
    const source = await ChatSession.findOne({
      uuid: parsedParam.data.uuid,
      userId,
    }).lean<SessionSnapshot | null>();
    if (!source) return res.status(404).json({ error: "Session not found" });

    const messages = normalizeMessages(source.messages ?? []);
    const answerIndex = messages.findIndex(
      (message) => message.id === parsedBody.data.messageId && message.role === "assistant",
    );
    if (answerIndex === -1) return res.status(404).json({ error: "Agent answer not found" });

    // A fork can carry the transcript into the other persona: the requested
    // mode wins, otherwise the fork inherits the source chat's mode.
    const mode = parsedBody.data.mode ?? source.mode ?? "wingman";
    let model = source.model;
    const sourceMode = source.mode ?? "wingman";
    if (mode !== sourceMode || !modelFitsMode(model, mode)) {
      model = mode === "devil" ? await resolveDevilModel() : await resolveModel();
    }

    const fork = await ChatSession.create({
      uuid: randomUUID(),
      userId,
      title: forkTitle(source.title),
      parentSessionId: source.uuid,
      mode,
      model,
      messages: messages.slice(0, answerIndex + 1),
    });
    return res.status(201).json(toSessionDetail(fork.toObject()));
  } catch (err) {
    return next(err);
  }
});

router.patch("/:uuid", requireAuth, async (req: Request, res: Response) => {
  const parsedParam = uuidParamSchema.safeParse(req.params);
  if (!parsedParam.success) return res.status(400).json({ error: "Invalid session id" });
  const parsedBody = patchBodySchema.safeParse(req.body);
  if (!parsedBody.success) {
    return res.status(400).json({ error: "Invalid request", details: parsedBody.error.flatten() });
  }
  try {
    // A model change must respect the chat's persona: devil chats only accept
    // Venice models, wingman chats only OpenRouter ones.
    if (parsedBody.data.model !== undefined) {
      await selectLanguageModel(parsedBody.data.model);
      const existing = await ChatSession.findOne(
        { uuid: parsedParam.data.uuid, userId: getUserId(req) },
        { mode: 1 },
      ).lean<{ mode?: SessionMode } | null>();
      const mode: SessionMode = existing?.mode === "wingman" ? "wingman" : "devil";
      if (!modelFitsMode(parsedBody.data.model, mode)) {
        return res.status(422).json({
          error:
            mode === "devil"
              ? "Devil chats run on Venice models only."
              : "Wingman chats run on OpenRouter models only.",
          code: "MODEL_SELECTION",
        });
      }
    }
    const doc = await ChatSession.findOneAndUpdate(
      { uuid: parsedParam.data.uuid, userId: getUserId(req) },
      { $set: parsedBody.data },
      { new: true },
    ).lean<Pick<SessionSnapshot, "uuid" | "title" | "model" | "parentSessionId"> | null>();
    if (!doc) return res.status(404).json({ error: "Session not found" });
    return res.json({ uuid: doc.uuid, title: doc.title, model: doc.model ?? null, parentSessionId: doc.parentSessionId });
  } catch (err) {
    if (err instanceof ModelSelectionError) {
      return res.status(err.status).json({ error: err.message, code: "MODEL_SELECTION" });
    }
    console.error("PATCH /api/sessions/:uuid failed:", err);
    return res.status(500).json({ error: "Failed to update session" });
  }
});

router.delete("/:uuid", requireAuth, async (req: Request, res: Response) => {
  const parsed = uuidParamSchema.safeParse(req.params);
  if (!parsed.success) return res.status(400).json({ error: "Invalid session id" });
  const userId = getUserId(req);

  // A chat that led to a tracked connection carries its coaching history, so
  // deleting it is gated behind an explicit typed confirmation. The user must
  // pass `?confirm=CONFIRM` (the UI asks them to type it) to override.
  const connection = await Connection.findOne({
    userId,
    originSessionId: parsed.data.uuid,
  }).lean<{ uuid: string; name: string; stage: string } | null>();
  if (connection && req.query.confirm !== DELETE_CONFIRMATION) {
    return res.status(409).json({
      error: "This chat is linked to a connection and can't be deleted without confirmation",
      connection: {
        uuid: connection.uuid,
        name: connection.name,
        stage: connection.stage,
      },
    });
  }

  const result = await ChatSession.deleteOne({
    uuid: parsed.data.uuid,
    userId,
  });
  if (result.deletedCount === 0) return res.status(404).json({ error: "Session not found" });
  return res.status(204).end();
});

router.post("/:uuid/chat", requireAuth, async (req: Request, res: Response) => {
  const receivedAt = new Date();
  const parsedParam = uuidParamSchema.safeParse(req.params);
  if (!parsedParam.success) return res.status(400).json({ error: "Invalid session id" });
  const parsedBody = chatBodySchema.safeParse(req.body);
  if (!parsedBody.success) {
    console.error("Invalid chat body:", JSON.stringify(parsedBody.error.flatten()));
    return res.status(400).json({ error: "Invalid request", details: parsedBody.error.flatten() });
  }

  const session = await ChatSession.findOne({
    uuid: parsedParam.data.uuid,
    userId: getUserId(req),
  });
  if (!session) return res.status(404).json({ error: "Session not found" });

  const timedMessages = timestampUserMessages(
    normalizeMessages(parsedBody.data.messages),
    (session.messages ?? []) as StoredMessage[],
    receivedAt,
  );
  const incoming = timedMessages as UIMessage[];
  const intent = parsedBody.data.intent;
  const isFirstUserMessage = (session.messages?.length ?? 0) === 0;
  // The persona is the session's; the caller cannot override it per-request.
  const sessionMode: SessionMode = session.mode === "wingman" ? "wingman" : "devil";
  // The picker's choice wins; otherwise the session's model, then the default.
  let modelId =
    parsedBody.data.model ?? session.model ?? (sessionMode === "devil" ? await resolveDevilModel() : await resolveModel());
  // Policy: devil chats run on Venice, wingman chats on OpenRouter. A request
  // violating this redirects to the mode's default instead of erroring.
  if (!modelFitsMode(modelId, sessionMode)) {
    modelId = sessionMode === "devil" ? await resolveDevilModel() : await resolveModel();
  }
  const usingVenice = isVeniceModel(modelId);

  const oversizedImage = incoming.some((m) =>
    (m.parts ?? []).some((p) => isImagePart(p) && imageBytes(p) > MAX_IMAGE_BYTES),
  );
  if (oversizedImage) {
    return res
      .status(413)
      .json({ error: "Image is too large. Screenshots must be under 1 MB." });
  }

  try {
    const lastUser = [...incoming].reverse().find((message) => message.role === "user");
    const imageCount = lastUser?.parts.filter(isImagePart).length ?? 0;
    const { languageModel, maxImages } = await selectLanguageModel(modelId, imageCount);
    const connectionContext = await buildConnectionContext(getUserId(req), session.uuid);
    const timeline = messageTimeline(timedMessages, receivedAt, parsedBody.data.clientTime);
    if (session.model !== modelId) {
      await ChatSession.updateOne(
        { _id: session._id },
        { $set: { model: modelId } },
      );
    }
    const result = streamText({
      model: languageModel,
      system: `${systemPromptFor(sessionMode)}\n\nMessage timeline:\n${timeline}${connectionContext ? `\n\n${connectionContext}` : ""}`,
      tools: { ...chatTools, ...connectionHistoryTools(getUserId(req), session.uuid) },
      // Allow a history lookup and a coaching response, but stop after any UI proposal.
      stopWhen: [
        stepCountIs(3),
        hasToolCall("proposeApproaches"),
        hasToolCall("proposeBranches"),
        hasToolCall("proposeConnection"),
      ],
      // At most two history pages per turn, then require the final coaching response.
      prepareStep: ({ stepNumber }) => stepNumber >= 2 ? { toolChoice: "none" } : {},
      toolChoice:
        intent === "approaches"
          ? { type: "tool", toolName: "proposeApproaches" }
          : intent === "branches"
            ? { type: "tool", toolName: "proposeBranches" }
            : intent === "capture"
              ? { type: "tool", toolName: "proposeConnection" }
              : "auto",
      messages: convertToModelMessages(forModel(withoutConnectionHistory(incoming), maxImages)),
      providerOptions: usingVenice ? undefined : { openrouter: { reasoning: { enabled: true } } },
    });

    const stream = result.pipeUIMessageStreamToResponse(res, {
      originalMessages: incoming,
      generateMessageId: randomUUID,
      sendReasoning: true,
      onError: usingVenice ? veniceErrorMessage : undefined,
      // Attribute the streamed response to the model that generated it, so the
      // UI can label the message (and reloads keep the label).
      messageMetadata: () => ({ model: modelId }),
      onFinish: async ({ messages, outcome }) => {
        if (outcome.status === "failed") return;
        try {
          const tagged = messages.map((m, i) =>
            i === messages.length - 1 && m.role === "assistant"
              ? {
                  ...m,
                  metadata: {
                    ...(typeof m.metadata === "object" && m.metadata !== null
                      ? m.metadata
                      : {}),
                    model: modelId,
                  },
                }
              : m,
          );
          const stored = capStoredImages(tagged.map(toStoredMessage));
          await ChatSession.updateOne(
            { _id: session._id },
            { $set: { messages: stored } },
          );
        } catch (err) {
          console.error("Failed to persist chat messages:", err);
        }
        // Usage settles slightly after the UI stream; persist separately so a
        // slow/absent usage report never blocks message persistence.
        void persistUsage(session._id, modelId, result);
      },
    });

    if (isFirstUserMessage) {
      const firstUser = incoming.find((message) => message.role === "user");
      const text = firstUser ? messageText(toStoredMessage(firstUser)) : "";
      if (text) refreshTitleIfDefault(session._id, text, modelId);
    }
    await stream;
  } catch (err) {
    if (err instanceof ModelSelectionError && !res.headersSent) {
      return res.status(err.status).json({ error: err.message, code: "MODEL_SELECTION" });
    }
    const message = usingVenice ? veniceErrorMessage(err) : "AI request failed";
    if (!usingVenice) console.error("POST /api/sessions/:uuid/chat failed:", err);
    if (!res.headersSent) {
      return res.status(502).json({ error: message, ...(usingVenice && { code: "MODEL_SELECTION" }) });
    }
  }
});

export default router;
