import { DefaultChatTransport, type UIMessage } from "ai";
import { ApiError, fetchApi, readApiError } from "./api-error";
import { fetchChat } from "./chat-errors";

export { ApiError };

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:3001";

/** Metadata carried by chat messages. */
export interface ChatMessageMetadata {
  model?: string;
  /** Send time as a UTC instant; older messages may use server receipt time. */
  sentAt?: string;
  /** Browser time zone at send time. */
  timeZone?: string;
}

export type ChatMessage = UIMessage<ChatMessageMetadata>;

export function getBrowserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function chatTimestamp() {
  return {
    sentAt: new Date().toISOString(),
    timeZone: getBrowserTimeZone(),
  };
}

/** Model that generated an assistant message, when the API reported one. */
export function messageModel(message: ChatMessage): string | undefined {
  const model = message.metadata?.model;
  return typeof model === "string" && model ? model : undefined;
}

export interface Starter {
  id: string;
  title: string;
  openerLine: string;
  why: string;
  risk: "low" | "medium" | "high";
  nextMove: string;
  gracefulExit: string;
}

export interface ApproachInput {
  overview: string;
  starters: Starter[];
}

export const RISK_LABELS: Record<Starter["risk"], string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "Higher risk",
};

/** Shape of the `tool-proposeApproaches` UI part while streaming/completed. */
export interface ApproachToolPart {
  type: "tool-proposeApproaches";
  toolCallId: string;
  state: "input-streaming" | "input-available" | "output-available" | "output-error";
  input?: Partial<ApproachInput>;
  output?: unknown;
  errorText?: string;
}

export interface BranchScenario {
  id: string;
  reaction: string;
  read: string;
  move: string;
  outcome: string;
}

export interface BranchesInput {
  opener: string;
  branches: BranchScenario[];
}

/** Shape of the `tool-proposeBranches` UI part while streaming/completed. */
export interface BranchToolPart {
  type: "tool-proposeBranches";
  toolCallId: string;
  state: "input-streaming" | "input-available" | "output-available" | "output-error";
  input?: Partial<BranchesInput>;
  output?: unknown;
  errorText?: string;
}

export const CONNECTION_STAGES = [
  "approached",
  "talking",
  "contact",
  "dating",
  "intimate",
  "relationship",
  "engaged",
  "married",
  "failed",
  "ghosted",
  "flaked",
  "declined",
  "taken",
] as const;

export type ConnectionStage = (typeof CONNECTION_STAGES)[number];

export const CONNECTION_EVENT_TYPES = [
  "approach",
  "reply",
  "number",
  "date_planned",
  "date_done",
  "intimacy",
  "stage_change",
  "failure",
  "note",
] as const;

export type ConnectionEventType = (typeof CONNECTION_EVENT_TYPES)[number];

export const STAGE_LABELS: Record<ConnectionStage, string> = {
  approached: "Approached",
  talking: "Talking",
  contact: "Contact",
  dating: "Dating",
  intimate: "Intimate",
  relationship: "Relationship",
  engaged: "Engaged",
  married: "Married",
  failed: "Failed",
  ghosted: "Ghosted",
  flaked: "Flaked",
  declined: "Declined / not interested",
  taken: "Taken",
};

export const STAGE_DESCRIPTIONS: Partial<Record<ConnectionStage, string>> = {
  ghosted: "No replies — the conversation went silent.",
  flaked: "Warm replies, but no commitment — a soft exit.",
  declined: "She clearly said no or that she isn't interested.",
  taken: "She's unavailable or has a partner, so it never started.",
};

export interface ConnectionEvent {
  id: string;
  type: ConnectionEventType;
  title: string;
  details?: string;
  occurredAt: string;
  location?: string;
  sessionId?: string;
  toolCallId?: string;
}

export interface Connection {
  uuid: string;
  originSessionId?: string;
  name: string;
  stage: ConnectionStage;
  summary?: string;
  metLocation?: string;
  metAt?: string;
  approachOpener?: string;
  closedReason?: string;
  notes?: string;
  rating?: number;
  events: ConnectionEvent[];
  savedToolCallIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** Fields the agent proposes for a tracked connection (nothing saved yet). */
export interface ConnectionDraft {
  name: string;
  stage: ConnectionStage;
  summary?: string;
  whatHappened?: string;
  metLocation?: string;
  metAt?: string;
  approachOpener?: string;
  nextMove?: string;
  contact?: { type: "number" | "social" | "none"; value?: string };
  targetConnectionId?: string;
}

/** Shape of the `tool-proposeConnection` UI part while streaming/completed. */
export interface ConnectionToolPart {
  type: "tool-proposeConnection";
  toolCallId: string;
  state: "input-streaming" | "input-available" | "output-available" | "output-error";
  input?: Partial<ConnectionDraft>;
  output?: unknown;
  errorText?: string;
}

export interface CreateConnectionBody {
  originSessionId?: string;
  promoteOriginSession?: boolean;
  name: string;
  stage?: ConnectionStage;
  summary?: string;
  metLocation?: string;
  metAt?: string;
  approachOpener?: string;
  notes?: string;
  toolCallId?: string;
  event?: {
    type: ConnectionEventType;
    title: string;
    details?: string;
    occurredAt?: string;
    location?: string;
    sessionId?: string;
    toolCallId?: string;
  };
}

export interface AddEventBody {
  type: ConnectionEventType;
  title: string;
  details?: string;
  occurredAt?: string;
  location?: string;
  sessionId?: string;
  toolCallId?: string;
  stage?: ConnectionStage;
}

export const connectionsKeys = {
  all: ["connections"] as const,
  list: (sessionId?: string) =>
    ["connections", "list", sessionId ?? "all"] as const,
  detail: (uuid: string) => ["connections", "detail", uuid] as const,
};

/** A saved approach option as stored on the server, scoped to the user. */
export interface SavedApproach {
  uuid: string;
  starter: Starter;
  scenario: string;
  overview?: string;
  sessionId?: string;
  savedAt: string;
  updatedAt: string;
}

export const savedApproachesKeys = {
  all: ["saved-approaches"] as const,
  list: ["saved-approaches", "list"] as const,
};

export interface SaveSavedApproachBody {
  starter: Starter;
  scenario: string;
  overview?: string;
  sessionId?: string;
  /** Client save time; server falls back to now if absent/invalid. */
  savedAt?: string;
}

export interface SessionListItem {
  uuid: string;
  title: string;
  parentSessionId?: string | null;
  mode?: SessionMode;
  connectionName?: string | null;
  model?: string | null;
  updatedAt: string;
  createdAt: string;
  messageCount: number;
  preview: string;
}

/** Coaching persona a chat runs. New chats are Devil; a fork picks either. */
export const SESSION_MODES = ["wingman", "devil"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export const MODE_LABELS: Record<SessionMode, string> = {
  wingman: "Wingman",
  devil: "Devil",
};

export interface TokenUsage {
  model: string;
  contextLength: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ChatSessionDetail {
  uuid: string;
  title: string;
  parentSessionId?: string | null;
  mode?: SessionMode;
  model?: string | null;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  usage?: TokenUsage | null;
}

export interface ModelInfo {
  model: string;
  contextLength: number;
}

export interface ModelSelection {
  models: string[];
  defaultModel: string;
  smallModel?: string | null;
  /** Venice model that new Devil chats start on. */
  devilModel?: string | null;
}

export interface ModelSettings extends ModelSelection {
  smallModel: string | null;
  devilModel: string | null;
  veniceEnabled: boolean;
}

export interface VeniceCatalogModel {
  model: string;
  name: string;
  supportsVision: boolean;
}

export const sessionsKeys = {
  all: ["sessions"] as const,
  list: ["sessions", "list"] as const,
  detail: (uuid: string) => ["sessions", "detail", uuid] as const,
};

export const modelsKeys = {
  current: ["models", "current"] as const,
  settings: ["models", "settings"] as const,
  venice: ["models", "venice"] as const,
};

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetchApi(`${API_URL}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) throw await readApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Chat transport backed by the streaming `/api/sessions/:uuid/chat` endpoint. */
export function chatTransport(uuid: string) {
  return new DefaultChatTransport<ChatMessage>({
    api: `${API_URL}/api/sessions/${uuid}/chat`,
    credentials: "include",
    fetch: fetchChat,
    prepareSendMessagesRequest: ({ body, id, messages, trigger, messageId }) => ({
      body: {
        ...body,
        id,
        messages: capChatImages(messages),
        trigger,
        messageId,
        clientTime: chatTimestamp(),
      },
    }),
  });
}

function capChatImages(messages: ChatMessage[]): ChatMessage[] {
  // useChat retains the full transcript in memory. Mirror the server's storage
  // budget so repeated image sends don't eventually exceed its JSON body limit.
  let budget = 8_000_000;
  const capped = [...messages];
  for (let i = capped.length - 1; i >= 0; i--) {
    const message = capped[i];
    const parts = message.parts.filter((part) => {
      if (
        part.type !== "file" ||
        !part.mediaType?.startsWith("image/") ||
        !part.url?.startsWith("data:")
      ) {
        return true;
      }
      const bytes = dataUrlBytes(part.url);
      if (bytes > budget) return false;
      budget -= bytes;
      return true;
    });
    if (parts.length !== message.parts.length) capped[i] = { ...message, parts };
  }
  return capped;
}

export function listSessions() {
  return apiFetch<{ sessions: SessionListItem[] }>("/api/sessions").then((d) => d.sessions);
}

export function getSession(uuid: string) {
  return apiFetch<ChatSessionDetail>(`/api/sessions/${uuid}`);
}

export function createSession(mode?: SessionMode) {
  return apiFetch<SessionListItem>("/api/sessions", {
    method: "POST",
    ...(mode ? { body: JSON.stringify({ mode }) } : {}),
  });
}

export function forkSession(uuid: string, messageId: string, mode?: SessionMode) {
  return apiFetch<ChatSessionDetail>(`/api/sessions/${uuid}/fork`, {
    method: "POST",
    body: JSON.stringify({ messageId, ...(mode ? { mode } : {}) }),
  });
}

export function getCurrentModel() {
  return apiFetch<ModelInfo>("/api/models/current");
}

export interface ScenarioSuggestionBody {
  starter: Pick<
    Starter,
    "title" | "openerLine" | "why" | "nextMove" | "gracefulExit"
  >;
  overview?: string;
  sessionId?: string;
  /** Scenario labels the user already has; AI reuses one when it fits. */
  existing?: string[];
}

/** Ask the AI to name the scenario a saved opener belongs to. Needs network. */
export function suggestScenario(body: ScenarioSuggestionBody) {
  return apiFetch<{ scenario: string }>("/api/scenarios/suggest", {
    method: "POST",
    body: JSON.stringify(body),
  }).then((d) => d.scenario);
}

/** The signed-in user's saved approaches, newest first. */
export function listSavedApproaches() {
  return apiFetch<{ approaches: SavedApproach[] }>("/api/saved-approaches").then(
    (d) => d.approaches,
  );
}

/**
 * Save (or move) an approach. The server dedupes by opener line, so re-saving
 * the same opener updates its scenario instead of duplicating it.
 */
export function saveSavedApproach(body: SaveSavedApproachBody) {
  return apiFetch<SavedApproach>("/api/saved-approaches", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function deleteSavedApproach(uuid: string) {
  return apiFetch<void>(`/api/saved-approaches/${uuid}`, { method: "DELETE" });
}

export function getModelSettings() {
  return apiFetch<ModelSettings>("/api/models");
}

export function getVeniceModels() {
  return apiFetch<{ models: VeniceCatalogModel[] }>("/api/models/venice").then(({ models }) => models);
}

export function saveModelSettings(settings: ModelSelection) {
  return apiFetch<ModelSettings>("/api/models", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

export function renameSession(uuid: string, title: string) {
  return apiFetch<{ uuid: string; title: string }>(`/api/sessions/${uuid}`, {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });
}

export function moveSessionToTopLevel(uuid: string) {
  return apiFetch<{ uuid: string; parentSessionId: null }>(`/api/sessions/${uuid}`, {
    method: "PATCH",
    body: JSON.stringify({ parentSessionId: null }),
  });
}

/** Remember the picker's model choice on the session itself. */
export function setSessionModel(uuid: string, model: string) {
  return apiFetch<{ uuid: string; title: string; model?: string | null }>(
    `/api/sessions/${uuid}`,
    { method: "PATCH", body: JSON.stringify({ model }) },
  );
}

export interface ActiveConnectionInfo {
  uuid: string;
  name: string;
  stage: ConnectionStage;
}

/**
 * When a session delete is rejected because the chat is linked to a connection,
 * the API returns 409 with the blocking connection. Pull it out of the error.
 */
export function activeConnectionFromError(err: unknown): ActiveConnectionInfo | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const body = err.body as { connection?: Partial<ActiveConnectionInfo> } | null;
  const connection = body?.connection;
  if (!connection?.uuid || !connection.name || !connection.stage) return null;
  return {
    uuid: connection.uuid,
    name: connection.name,
    stage: connection.stage,
  };
}

export function deleteSession(uuid: string, opts?: { confirm?: string }) {
  const query = opts?.confirm ? `?confirm=${encodeURIComponent(opts.confirm)}` : "";
  return apiFetch<void>(`/api/sessions/${uuid}${query}`, { method: "DELETE" });
}

export function listConnections(sessionId?: string) {
  const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : "";
  return apiFetch<{ connections: Connection[] }>(`/api/connections${qs}`).then(
    (d) => d.connections,
  );
}

export function getConnection(uuid: string) {
  return apiFetch<Connection>(`/api/connections/${uuid}`);
}

export function createConnection(body: CreateConnectionBody) {
  return apiFetch<Connection>("/api/connections", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function addConnectionEvent(uuid: string, body: AddEventBody) {
  return apiFetch<Connection>(`/api/connections/${uuid}/events`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateConnection(
  uuid: string,
  body: Partial<CreateConnectionBody> & { closedReason?: string },
) {
  return apiFetch<Connection>(`/api/connections/${uuid}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deleteConnection(uuid: string, opts?: { confirm?: string }) {
  const query = opts?.confirm ? `?confirm=${encodeURIComponent(opts.confirm)}` : "";
  return apiFetch<void>(`/api/connections/${uuid}${query}`, { method: "DELETE" });
}

export function deleteConnectionEvent(uuid: string, eventId: string) {
  return apiFetch<Connection>(`/api/connections/${uuid}/events/${eventId}`, {
    method: "DELETE",
  });
}

/** Target ceiling for an attached image's decoded size (1 MB). */
export const MAX_IMAGE_BYTES = 1_000_000;

/** Byte size of a data URL's base64 payload. */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Downscale and re-encode an image (screenshot or photo) to a data URL no
 * larger than `maxBytes` (default 1 MB), so it stays cheap to store and send.
 */
export function fileToDataUrl(
  file: File,
  opts: { maxBytes?: number; maxDim?: number } = {},
): Promise<string> {
  const maxBytes = opts.maxBytes ?? MAX_IMAGE_BYTES;
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas not supported"));
        return;
      }

      // WebP compresses screenshots (and keeps text crisp) better than JPEG;
      // fall back to JPEG where the browser can't encode WebP.
      const encode = (w: number, h: number, quality: number) => {
        canvas.width = w;
        canvas.height = h;
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const webp = canvas.toDataURL("image/webp", quality);
        if (webp.startsWith("data:image/webp")) return webp;
        return canvas.toDataURL("image/jpeg", quality);
      };

      let maxDim = opts.maxDim ?? 1600;
      for (let attempt = 0; attempt < 6; attempt++) {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        for (const quality of [0.8, 0.68, 0.55, 0.42, 0.32]) {
          const dataUrl = encode(w, h, quality);
          if (dataUrlBytes(dataUrl) <= maxBytes) {
            resolve(dataUrl);
            return;
          }
        }
        maxDim = Math.round(maxDim * 0.72);
      }
      reject(new Error("Image is too large to attach"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not read image"));
    };
    img.src = objectUrl;
  });
}
