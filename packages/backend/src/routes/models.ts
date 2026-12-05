import { Router, type Request, type Response } from "express";
import { requireAuth } from "../auth.js";
import {
  getVeniceModels,
  isVeniceModel,
  ModelSelectionError,
  requireVeniceModel,
} from "../ai/model-provider.js";
import {
  getCurrentModelInfo,
  getModelSettings,
  modelSettingsSchema,
  saveModelSettings,
} from "../services/model-info.js";

const router: Router = Router();

router.get("/", requireAuth, async (_req: Request, res: Response) => {
  try {
    return res.json(await getModelSettings());
  } catch (err) {
    console.error("GET /api/models failed:", err);
    return res.status(500).json({ error: "Failed to read model settings" });
  }
});

router.get("/venice", requireAuth, async (_req: Request, res: Response) => {
  try {
    const models = await getVeniceModels();
    return res.json({
      models: models.map(({ model, name, maxImages }) => ({ model, name, supportsVision: maxImages > 0 })),
    });
  } catch (err) {
    if (err instanceof ModelSelectionError) return res.status(err.status).json({ error: err.message });
    console.error("GET /api/models/venice failed:", err);
    return res.status(500).json({ error: "Couldn’t load Venice models." });
  }
});

router.put("/", requireAuth, async (req: Request, res: Response) => {
  const parsed = modelSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "Invalid request", details: parsed.error.flatten() });
  }
  const { models, defaultModel } = parsed.data;
  if (new Set(models).size !== models.length) {
    return res.status(400).json({ error: "Some models are duplicated." });
  }
  if (!models.includes(defaultModel)) {
    return res.status(400).json({ error: "The default model must be in the list" });
  }
  if (parsed.data.smallModel && !models.includes(parsed.data.smallModel)) {
    return res.status(400).json({ error: "The small model must be in the list" });
  }
  if (parsed.data.devilModel && !models.includes(parsed.data.devilModel)) {
    return res.status(400).json({ error: "The Devil model must be in the list" });
  }
  try {
    const current = await getModelSettings();
    const previousSmallModel = current.smallModel && models.includes(current.smallModel) ? current.smallModel : null;
    const smallModel = parsed.data.smallModel === undefined ? previousSmallModel : parsed.data.smallModel;
    const previousDevilModel = current.devilModel && models.includes(current.devilModel) ? current.devilModel : null;
    const devilModel = parsed.data.devilModel === undefined ? previousDevilModel : parsed.data.devilModel;
    const toValidate = models.filter((model) =>
      isVeniceModel(model) &&
      (
        !current.models.includes(model) ||
        (model === defaultModel && model !== current.defaultModel) ||
        (model === smallModel && model !== current.smallModel) ||
        (model === devilModel && model !== current.devilModel)
      ),
    );
    if (toValidate.length) {
      const catalog = await getVeniceModels();
      for (const model of toValidate) requireVeniceModel(catalog, model);
    }
    await saveModelSettings({ models, defaultModel, smallModel, devilModel });
    return res.json({ models, defaultModel, smallModel, devilModel, veniceEnabled: current.veniceEnabled });
  } catch (err) {
    if (err instanceof ModelSelectionError) return res.status(err.status).json({ error: err.message });
    console.error("PUT /api/models failed:", err);
    return res.status(500).json({ error: "Failed to save model settings" });
  }
});

router.get("/current", requireAuth, async (_req: Request, res: Response) => {
  try {
    const info = await getCurrentModelInfo();
    return res.json(info);
  } catch (err) {
    console.error("GET /api/models/current failed:", err);
    return res.status(500).json({ error: "Failed to read model info" });
  }
});

export default router;
