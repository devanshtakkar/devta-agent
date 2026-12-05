import mongoose, { Schema } from "mongoose";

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
    model: { type: String },
    /**
     * Coaching persona; fixed for the chat's lifetime. "devil" runs the frozen
     * uncensored doctrine (DEVIL_SYSTEM_PROMPT) on Venice models; "wingman"
     * runs the consent-first SYSTEM_PROMPT on OpenRouter.
     */
    mode: { type: String, enum: ["wingman", "devil"], default: "devil" },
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
