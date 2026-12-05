import mongoose, { Schema } from "mongoose";

/** Coaching personas a chat can run. Fixed at creation, chosen again on fork. */
export const SESSION_MODES = ["wingman", "devil"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

const messageSubSchema = new Schema(
  {
    id: { type: String, required: true },
    role: { type: String, enum: ["system", "user", "assistant"], required: true },
    parts: { type: [Schema.Types.Mixed], default: [] },
    metadata: { type: Schema.Types.Mixed },
  },
  { _id: false },
);

const usageSubSchema = new Schema(
  {
    model: { type: String },
    contextLength: { type: Number },
    inputTokens: { type: Number },
    outputTokens: { type: Number },
    totalTokens: { type: Number },
  },
  { _id: false },
);

const chatSessionSchema = new Schema(
  {
    uuid: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    title: { type: String, required: true, default: "New chat" },
    parentSessionId: { type: String },
    /**
     * Coaching persona, fixed for the chat's lifetime. The API creates new
     * chats as "devil" and a fork can pick either. "devil" runs the frozen
     * uncensored doctrine on a Venice model, "wingman" runs the consent-first
     * prompt on OpenRouter. Documents without a mode predate this field and
     * read as "wingman".
     */
    mode: { type: String, enum: SESSION_MODES },
    model: { type: String },
    messages: { type: [messageSubSchema], default: [] },
    usage: { type: usageSubSchema, default: undefined },
  },
  { timestamps: true },
);

chatSessionSchema.index({ userId: 1, updatedAt: -1 });

export type ChatSessionDoc = mongoose.InferSchemaType<typeof chatSessionSchema>;

export const ChatSession =
  mongoose.models.ChatSession ??
  mongoose.model("ChatSession", chatSessionSchema);
