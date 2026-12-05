import { useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, CheckIcon, ChevronDownIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { queryClient } from "@/lib/query-client";
import {
  getBrowserTimeZone,
  getModelSettings,
  getVeniceModels,
  modelsKeys,
  saveModelSettings,
  type ModelSelection,
  type VeniceCatalogModel,
} from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { modelAttribution, modelLabel, isVeniceModel } from "@/lib/model-label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";

export const Route = createFileRoute("/settings")({
  loader: () =>
    queryClient
      .ensureQueryData({
        queryKey: modelsKeys.settings,
        queryFn: getModelSettings,
      })
      .catch(() => null),
  component: SettingsView,
});

const providers = [
  { value: "openrouter", label: "OpenRouter" },
  { value: "venice", label: "Venice" },
] as const;

const AUTOMATIC_SMALL_MODEL = "automatic";

function SettingsView() {
  const initial = Route.useLoaderData();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [veniceDraft, setVeniceDraft] = useState<string | null>(null);
  const [provider, setProvider] = useState<"openrouter" | "venice">("openrouter");
  const [formError, setFormError] = useState<string | undefined>();
  const { contains } = Combobox.useFilter();
  const timeZone = getBrowserTimeZone();

  const settingsQuery = useQuery({
    queryKey: modelsKeys.settings,
    queryFn: getModelSettings,
    initialData: initial ?? undefined,
  });
  const settings = settingsQuery.data;
  const addingVenice = settings?.veniceEnabled === true && provider === "venice";
  const catalogQuery = useQuery({
    queryKey: modelsKeys.venice,
    queryFn: getVeniceModels,
    enabled: addingVenice,
    staleTime: 5 * 60_000,
  });
  const veniceOptions = catalogQuery.data?.filter(({ model }) => !settings?.models.includes(model)) ?? [];
  const selectedVenice = veniceOptions.find(({ model }) => model === veniceDraft);

  const saveMutation = useMutation({
    mutationFn: saveModelSettings,
    onSuccess: (data) => {
      queryClient.setQueryData(modelsKeys.settings, data);
      void queryClient.invalidateQueries({ queryKey: modelsKeys.current });
    },
  });

  const smallModelOptions = [
    { value: AUTOMATIC_SMALL_MODEL, label: "Automatic" },
    ...(settings?.models ?? []).map((value) => ({ value, label: modelAttribution(value) })),
  ];
  const devilModelOptions = (settings?.models ?? [])
    .filter(isVeniceModel)
    .map((value) => ({ value, label: modelAttribution(value) }));

  function persist(next: ModelSelection) {
    saveMutation.mutate(next);
  }

  function addModel() {
    if (!settings) return;
    const id = addingVenice ? selectedVenice?.model : draft.trim();
    if (!id) return;
    if (!addingVenice && (id.length > 160 || !/^~?[^\s/]+\/[^\s]+$/.test(id))) {
      setFormError("Use an OpenRouter model id like vendor/model.");
      return;
    }
    if (settings.models.includes(id)) {
      setFormError("That model is already in the list.");
      return;
    }
    setFormError(undefined);
    saveMutation.mutate({
      models: [...settings.models, id],
      defaultModel: settings.defaultModel,
      smallModel: settings.smallModel,
      devilModel: settings.devilModel,
    }, {
      onSuccess: () => {
        if (addingVenice) setVeniceDraft(null);
        else setDraft("");
      },
    });
  }

  function makeDefault(id: string) {
    if (!settings || settings.defaultModel === id) return;
    persist({
      models: settings.models,
      defaultModel: id,
      smallModel: settings.smallModel,
      devilModel: settings.devilModel,
    });
  }

  function makeDevilModel(id: string) {
    if (!settings || settings.devilModel === id) return;
    persist({
      models: settings.models,
      defaultModel: settings.defaultModel,
      smallModel: settings.smallModel,
      devilModel: id,
    });
  }

  function removeModel(id: string) {
    if (!settings || settings.models.length <= 1) return;
    const models = settings.models.filter((m) => m !== id);
    persist({
      models,
      defaultModel: settings.defaultModel === id ? models[0] : settings.defaultModel,
      smallModel: settings.smallModel === id ? null : settings.smallModel,
      devilModel: settings.devilModel === id ? null : settings.devilModel,
    });
  }

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-md flex-1 flex-col overflow-y-auto px-4 py-4">
      <header className="mb-4 flex items-center gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Go back"
          onClick={() => router.history.back()}
        >
          <ArrowLeftIcon />
        </Button>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          Settings
        </h1>
      </header>

      <Card size="sm" className="mb-4 shrink-0">
        <CardHeader>
          <CardTitle>Time zone</CardTitle>
          <CardDescription>
            Detected automatically from your browser for chat. If it looks
            wrong, check your device&apos;s time zone settings.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="wrap-anywhere font-medium">{timeZone || "Not detected"}</p>
        </CardContent>
      </Card>

      {!settings && settingsQuery.isPending && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Spinner /> Loading model settings…
        </p>
      )}

      {!settings && settingsQuery.isError && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm">Couldn&apos;t load model settings.</p>
          <Button
            variant="outline"
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: modelsKeys.settings })
            }
          >
            Retry
          </Button>
        </div>
      )}

      {settings && (
        <div className="flex flex-col gap-4 pb-4">
          <Card size="sm">
            <CardHeader>
              <CardTitle>Small model</CardTitle>
              <CardDescription>
                Used for quick tasks like chat titles and scenario names. Choose
                a saved OpenRouter or Venice model, or leave it on Automatic.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Select
                items={smallModelOptions}
                value={settings.smallModel ?? AUTOMATIC_SMALL_MODEL}
                disabled={saveMutation.isPending}
                onValueChange={(value) => {
                  if (value === null) return;
                  persist({
                    models: settings.models,
                    defaultModel: settings.defaultModel,
                    smallModel: value === AUTOMATIC_SMALL_MODEL ? null : value,
                    devilModel: settings.devilModel,
                  });
                }}
              >
                <SelectTrigger aria-label="Small model" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {smallModelOptions.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {saveMutation.isError && saveMutation.variables.smallModel !== undefined && (
                <FieldError className="mt-2" role="alert">
                  {settingsErrorMessage(saveMutation.error)}
                </FieldError>
              )}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>Devil mode model</CardTitle>
              <CardDescription>
                Every new chat is a Devil chat. It runs on Venice with the
                uncensored doctrine; Wingman chats are created by forking. Add a
                Venice model below if the list is empty.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {devilModelOptions.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  No Venice model saved yet. Add one under “Add a model”.
                </p>
              ) : (
                <Select
                  items={devilModelOptions}
                  value={settings.devilModel ?? devilModelOptions[0].value}
                  disabled={saveMutation.isPending}
                  onValueChange={(value) => {
                    if (value !== null) makeDevilModel(value);
                  }}
                >
                  <SelectTrigger aria-label="Devil mode model" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {devilModelOptions.map(({ value, label }) => (
                        <SelectItem key={value} value={value}>{label}</SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              )}
              {saveMutation.isError && saveMutation.variables.devilModel !== undefined && (
                <FieldError className="mt-2" role="alert">
                  {settingsErrorMessage(saveMutation.error)}
                </FieldError>
              )}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>Add a model</CardTitle>
              <CardDescription>
                {addingVenice
                  ? "Choose a Venice model that supports Devta’s coaching tools."
                  : "Paste a model ID from openrouter.ai/models."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addModel();
                }}
              >
                <FieldGroup className="gap-2">
                  {settings.veniceEnabled && (
                    <Field>
                      <Select
                        items={providers}
                        value={provider}
                        disabled={saveMutation.isPending}
                        onValueChange={(value) => {
                          if (value) setProvider(value);
                          setFormError(undefined);
                          saveMutation.reset();
                        }}
                      >
                        <SelectTrigger aria-label="Model provider" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {providers.map(({ value, label }) => (
                              <SelectItem key={value} value={value}>{label}</SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                  <Field orientation="horizontal" data-invalid={Boolean(formError)}>
                    {addingVenice ? (
                      <Combobox.Root
                        items={veniceOptions}
                        value={selectedVenice ?? null}
                        onValueChange={(item) => setVeniceDraft(item?.model ?? null)}
                        itemToStringLabel={(item) => item.name}
                        filter={(item, query) => contains(item.name, query) || contains(item.model, query)}
                        disabled={!veniceOptions.length || saveMutation.isPending}
                        autoHighlight
                      >
                        <Combobox.Trigger
                          aria-label="Venice model"
                          render={<Button type="button" variant="secondary" className="min-w-0 flex-1 justify-between" />}
                        >
                          <span className="truncate">
                            <Combobox.Value placeholder={catalogQuery.isPending ? "Loading models…" : "Choose a Venice model"} />
                          </span>
                          <ChevronDownIcon data-icon="inline-end" />
                        </Combobox.Trigger>
                        <Combobox.Portal>
                          <Combobox.Positioner
                            align="start"
                            sideOffset={4}
                            collisionPadding={{ top: 64, right: 8, bottom: 8, left: 8 }}
                          >
                            <Combobox.Popup
                              aria-label="Choose a Venice model"
                              className="flex max-h-[min(22rem,var(--available-height))] w-[min(max(var(--anchor-width),16rem),var(--available-width))] flex-col overflow-hidden rounded-3xl border bg-popover text-popover-foreground shadow-lg"
                            >
                              <div className="shrink-0 p-2">
                                <InputGroup>
                                  <Combobox.Input
                                    render={<InputGroupInput />}
                                    aria-label="Search Venice models"
                                    placeholder="Search name or ID"
                                    autoCapitalize="off"
                                    autoCorrect="off"
                                    spellCheck={false}
                                  />
                                  <InputGroupAddon><SearchIcon /></InputGroupAddon>
                                </InputGroup>
                              </div>
                              <Combobox.Empty className="px-3 pb-3 text-sm text-muted-foreground empty:hidden">
                                No matching models.
                              </Combobox.Empty>
                              <Combobox.List className="min-h-0 overflow-y-auto overscroll-contain px-1 pb-1 empty:p-0">
                                {(item: VeniceCatalogModel) => (
                                  <Combobox.Item
                                    key={item.model}
                                    value={item}
                                    className="flex cursor-default items-center gap-2 rounded-xl px-3 py-2 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                                  >
                                    <span className="flex min-w-0 flex-1 flex-col">
                                      <span className="truncate">{item.name}</span>
                                      <span className="text-muted-foreground text-xs">
                                        {item.supportsVision ? "Supports screenshots" : "Text only"}
                                      </span>
                                    </span>
                                    <Combobox.ItemIndicator>
                                      <CheckIcon className="size-4" />
                                    </Combobox.ItemIndicator>
                                  </Combobox.Item>
                                )}
                              </Combobox.List>
                            </Combobox.Popup>
                          </Combobox.Positioner>
                        </Combobox.Portal>
                      </Combobox.Root>
                    ) : (
                      <Input
                        value={draft}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          setFormError(undefined);
                        }}
                        placeholder="anthropic/claude-sonnet-4.5"
                        aria-label="OpenRouter model ID"
                        aria-invalid={Boolean(formError)}
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                      />
                    )}
                    <Button
                      type="submit"
                      disabled={(addingVenice ? !selectedVenice : !draft.trim()) || saveMutation.isPending}
                    >
                      <PlusIcon data-icon="inline-start" />
                      Add
                    </Button>
                  </Field>
                </FieldGroup>
              </form>
              {addingVenice && catalogQuery.isError && (
                <div className="mt-2 flex items-center gap-2">
                  <FieldError>Couldn’t load Venice models.</FieldError>
                  <Button size="xs" variant="outline" onClick={() => void catalogQuery.refetch()}>
                    Retry
                  </Button>
                </div>
              )}
              {addingVenice && catalogQuery.isSuccess && veniceOptions.length === 0 && (
                <p className="text-muted-foreground mt-2 text-xs">
                  No more compatible Venice models are available.
                </p>
              )}
              {formError && <FieldError className="mt-2">{formError}</FieldError>}
              {saveMutation.isError && saveMutation.variables.smallModel === undefined && (
                <FieldError className="mt-2">
                  {settingsErrorMessage(saveMutation.error)}
                </FieldError>
              )}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>Models in the picker</CardTitle>
              <CardDescription>
                The default starts Wingman chats. Devil chats only offer Venice
                models. You can switch models any time from the chat input.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {settings.models.map((id) => {
                const isDefault = id === settings.defaultModel;
                const model = modelLabel(id);
                return (
                  <div
                    key={id}
                    className="border-border flex items-center gap-2 rounded-2xl border px-3 py-2"
                  >
                    <span className="flex min-w-0 flex-1 flex-col" title={modelAttribution(id)}>
                      <span className="truncate text-sm font-medium">{model.id}</span>
                      <span className="text-muted-foreground text-xs">{model.provider}</span>
                    </span>
                    {isDefault ? (
                      <Badge className="shrink-0 gap-1">
                        <CheckIcon />
                        Default
                      </Badge>
                    ) : (
                      <Button
                        size="xs"
                        variant="outline"
                        className="shrink-0"
                        disabled={saveMutation.isPending}
                        onClick={() => makeDefault(id)}
                      >
                        Make default
                      </Button>
                    )}
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive shrink-0"
                      aria-label={`Remove ${id}`}
                      title={
                        settings.models.length <= 1
                          ? "Keep at least one model"
                          : "Remove"
                      }
                      disabled={
                        settings.models.length <= 1 || saveMutation.isPending
                      }
                      onClick={() => removeModel(id)}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

function settingsErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as { error?: unknown } | null | undefined;
    if (typeof body?.error === "string") return body.error;
  }
  return "Couldn’t save model settings. Try again.";
}
