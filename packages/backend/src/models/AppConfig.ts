import mongoose, { Schema, type InferSchemaType } from "mongoose";

export const LEGACY_CONFIG_KEYS = ["OPENROUTER_MODEL", "OPENROUTER_MODELS"] as const;
export type LegacyConfigKey = (typeof LEGACY_CONFIG_KEYS)[number];
const CONFIG_KEYS = [...LEGACY_CONFIG_KEYS, "MODEL_SETTINGS"] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];

const appConfigSchema = new Schema(
  {
    key: {
      type: String,
      enum: CONFIG_KEYS,
      unique: true,
      required: true,
    },
    value: {
      type: String,
      required: true,
    },
  },
  { timestamps: true },
);

export type AppConfigDoc = InferSchemaType<typeof appConfigSchema>;

export const AppConfig =
  mongoose.models.AppConfig ?? mongoose.model("AppConfig", appConfigSchema);
