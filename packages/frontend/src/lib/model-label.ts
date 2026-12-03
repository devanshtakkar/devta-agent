/** Old and current OpenRouter model IDs keep their original vendor/model format. */
export function isVeniceModel(model: string): boolean {
  return model.startsWith("venice:") && !model.includes("/");
}

export function modelLabel(model: string) {
  if (isVeniceModel(model)) return { provider: "Venice", id: model.slice("venice:".length) };
  return { provider: "OpenRouter", id: model };
}

export function modelAttribution(model: string): string {
  const { provider, id } = modelLabel(model);
  return `${provider} · ${id}`;
}
