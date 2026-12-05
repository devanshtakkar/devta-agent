import { useEffect, useMemo, useRef, useState } from "react";
import type { FileUIPart, ReasoningUIPart, TextUIPart } from "ai";
import { useChat } from "@ai-sdk/react";
import { cn } from "cn";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Menu } from "@base-ui/react/menu";
import {
  ChevronRightIcon,
  CpuIcon,
  FeatherIcon,
  FlameKindlingIcon,
  GitForkIcon,
  HeartIcon,
  RotateCcwIcon,
  SendHorizontalIcon,
  SparklesIcon,
  SquareIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import {
  chatTimestamp,
  chatTransport,
  connectionsKeys,
  createSession,
  fileToDataUrl,
  forkSession,
  getModelSettings,
  getSession,
  listConnections,
  messageModel,
  modelsKeys,
  sessionsKeys,
  setSessionModel,
  STAGE_LABELS,
  type ApproachToolPart,
  type BranchToolPart,
  type ChatMessage,
  type ChatSessionDetail,
  type ConnectionStage,
  type ConnectionToolPart,
  type Starter,
} from "@/lib/api";
import { chatErrorMessage } from "@/lib/chat-errors";
import { modelAttribution } from "@/lib/model-label";
import {
  setPendingDraft,
  takePendingDraft,
  type PendingDraft,
} from "@/lib/pending-draft";
import { ApproachOptions } from "@/components/ApproachOptions";
import { BranchScenarios } from "@/components/BranchScenarios";
import { ComposerMenu } from "@/components/ComposerMenu";
import { ConnectionDraftCard } from "@/components/ConnectionDraftCard";
import { ModelPicker } from "@/components/ModelPicker";
import { Response } from "@/components/Response";
import { Thinking } from "@/components/Thinking";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Message, MessageContent, MessageFooter, MessageGroup } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Spinner } from "@/components/ui/spinner";

const QUICK = ["Cafe", "Restaurant", "Street", "Party", "Campus"];
const MAX_COMPOSER_IMAGES = 5;

const APPROACH_PROMPT =
  "Give me 5 concrete approaches for what to do right now, based on our conversation.";

const CAPTURE_PROMPT =
  "Save what we discussed as a connection I can track. Summarize who she is, what happened and where it stands, then show me the draft to review.";

function imagePart(dataUrl: string): FileUIPart {
  const mediaType = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "image/jpeg";
  const ext = mediaType.split("/")[1] ?? "jpg";
  return { type: "file", mediaType, url: dataUrl, filename: `image.${ext}` };
}

function draftMessage({ text, files, metadata }: PendingDraft) {
  return text ? { text, files, metadata } : { files, metadata };
}

function stageVariant(stage: ConnectionStage) {
  if (stage === "failed" || stage === "ghosted" || stage === "flaked" || stage === "declined")
    return "destructive" as const;
  if (stage === "married" || stage === "engaged" || stage === "relationship")
    return "default" as const;
  return "secondary" as const;
}

function UserParts({ message }: { message: ChatMessage }) {
  const images = message.parts.filter(
    (part): part is FileUIPart => part.type === "file" && part.mediaType?.startsWith("image/"),
  );
  return (
    <>
      {images.length > 0 && (
        <AttachmentGroup className="max-w-full self-end" tabIndex={0} role="group" aria-label="Attached images">
          {images.map((image, i) => (
            <Attachment key={i} state="done" size="sm">
              <AttachmentMedia variant="image">
                <img src={image.url} alt={`Attached image ${i + 1}`} />
              </AttachmentMedia>
            </Attachment>
          ))}
        </AttachmentGroup>
      )}
      {message.parts.map((part, i) =>
        part.type === "text" && part.text.trim() ? (
          <Bubble key={i} variant="default" align="end">
            <BubbleContent>{part.text}</BubbleContent>
          </Bubble>
        ) : null,
      )}
    </>
  );
}

function AssistantParts({
  message,
  onBranch,
  sessionId,
  canPromoteSession,
}: {
  message: ChatMessage;
  onBranch: (starter: Starter) => void;
  sessionId: string | null;
  canPromoteSession: boolean;
}) {
  const reasoning = message.parts.filter(
    (p) => p.type === "reasoning",
  ) as ReasoningUIPart[];
  const reasoningText = reasoning.map((r) => r.text).join("\n").trim();
  const reasoningStreaming = reasoning.some((r) => r.state === "streaming");

  const tools = message.parts.filter(
    (p) => p.type === "tool-proposeApproaches",
  ) as unknown as ApproachToolPart[];

  const branchTools = message.parts.filter(
    (p) => p.type === "tool-proposeBranches",
  ) as unknown as BranchToolPart[];

  const connectionTools = message.parts.filter(
    (p) => p.type === "tool-proposeConnection",
  ) as unknown as ConnectionToolPart[];

  const text = message.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as TextUIPart).text)
    .join("");

  return (
    <>
      {(reasoningText || reasoningStreaming) && (
        <Thinking text={reasoningText} streaming={reasoningStreaming} />
      )}
      {tools.map((tool) => (
        <ApproachOptions
          key={tool.toolCallId}
          part={tool}
          onBranch={onBranch}
          sessionId={sessionId}
        />
      ))}
      {branchTools.map((tool) => (
        <BranchScenarios key={tool.toolCallId} part={tool} />
      ))}
      {connectionTools.map((tool) => (
        <ConnectionDraftCard
          key={tool.toolCallId}
          part={tool}
          sessionId={sessionId}
          canPromoteSession={canPromoteSession}
        />
      ))}
      {text.trim() && (
        <div className="w-full min-w-0">
          <Response>{text}</Response>
        </div>
      )}
    </>
  );
}

export function CoachChat({ sessionId }: { sessionId: string | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [situation, setSituation] = useState("");
  const [images, setImages] = useState<{ id: number; name: string; part: FileUIPart }[]>([]);
  const [preparingImages, setPreparingImages] = useState(false);
  const [imageError, setImageError] = useState<string | undefined>();
  const [approachActive, setApproachActive] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [modelOverride, setModelOverride] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const nextImageId = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const firstMessageRef = useRef(false);

  // Hydrate synchronously from the route loader's warmed cache.
  const [initialMessages] = useState<ChatMessage[]>(() => {
    if (!sessionId) return [];
    const cached = queryClient.getQueryData<ChatSessionDetail>(
      sessionsKeys.detail(sessionId),
    );
    return cached?.messages ?? [];
  });
  firstMessageRef.current = initialMessages.length === 0;

  const transport = useMemo(
    () => (sessionId ? chatTransport(sessionId) : undefined),
    [sessionId],
  );

  const detailQuery = useQuery({
    queryKey: sessionsKeys.detail(sessionId ?? ""),
    queryFn: () => getSession(sessionId ?? ""),
    enabled: sessionId !== null,
    staleTime: 10_000,
  });
  const session = detailQuery.data;
  const sessionMode: "wingman" | "devil" = session?.mode === "wingman" ? "wingman" : "devil";
  // Older forks may still be awaiting lineage recovery in Recents.
  const canPromoteSession = Boolean(
    session?.parentSessionId ||
    (session?.parentSessionId === undefined && session?.title.startsWith("Fork: ")),
  );

  // A session owns at most one connection; surface its status in the composer.
  const connectionQuery = useQuery({
    queryKey: connectionsKeys.list(sessionId ?? undefined),
    queryFn: () => listConnections(sessionId ?? undefined),
    enabled: sessionId !== null,
    staleTime: 15_000,
  });
  const connection = connectionQuery.data?.[0];

  // Models configured in Settings, plus the default used for new chats.
  const modelSettingsQuery = useQuery({
    queryKey: modelsKeys.settings,
    queryFn: getModelSettings,
    staleTime: 60_000,
  });
  const availableModels = modelSettingsQuery.data?.models ?? [];
  const selectedModel =
    modelOverride ??
    detailQuery.data?.model ??
    modelSettingsQuery.data?.defaultModel ??
    null;

  // Remember a mid-chat model switch on the session itself.
  const modelMutation = useMutation({
    mutationFn: ({ uuid, model }: { uuid: string; model: string }) =>
      setSessionModel(uuid, model),
    onSuccess: (data, vars) => {
      queryClient.setQueryData<ChatSessionDetail>(
        sessionsKeys.detail(vars.uuid),
        (old) => (old ? { ...old, model: data.model ?? vars.model } : old),
      );
    },
  });
  const createMutation = useMutation({ mutationFn: createSession });
  const creating = createMutation.isPending;

  const forkMutation = useMutation({
    mutationFn: ({ uuid, messageId, mode }: { uuid: string; messageId: string; mode?: "wingman" | "devil" }) =>
      forkSession(uuid, messageId, mode),
    onSuccess: (fork) => {
      queryClient.setQueryData(sessionsKeys.detail(fork.uuid), fork);
      void queryClient.invalidateQueries({ queryKey: sessionsKeys.list });
    },
  });

  function pickModel(model: string) {
    setModelOverride(model);
    if (sessionId) modelMutation.mutate({ uuid: sessionId, model });
  }

  /** Request body shared by every send: intent + the picker's model. */
  function requestOptions(intent?: "approaches" | "branches" | "capture") {
    const body: { intent?: string; model?: string } = {};
    if (intent) body.intent = intent;
    if (selectedModel) body.model = selectedModel;
    return Object.keys(body).length > 0 ? { body } : undefined;
  }

  const { messages, sendMessage, status, error, stop, regenerate } = useChat({
    id: sessionId ?? "new",
    messages: initialMessages,
    transport,
    onFinish: ({ isAbort }) => {
      setStopped(isAbort);
      if (sessionId) {
        void queryClient.invalidateQueries({ queryKey: sessionsKeys.detail(sessionId) });
        // Token usage lands just after the messages write; refetch once more.
        window.setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: sessionsKeys.detail(sessionId) });
        }, 1200);
      }
      void queryClient.invalidateQueries({ queryKey: sessionsKeys.list });
      if (firstMessageRef.current) {
        firstMessageRef.current = false;
        window.setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: sessionsKeys.list });
        }, 8000);
      }
    },
  });

  // Fire the first message of a brand-new chat after it has been routed.
  useEffect(() => {
    if (!sessionId) return;
    const draft = takePendingDraft();
    if (!draft) return;
    const body: { intent?: string; model?: string } = {};
    if (draft.intent) body.intent = draft.intent;
    if (draft.model) {
      body.model = draft.model;
      setModelOverride(draft.model);
    }
    void sendMessage(
      draftMessage(draft),
      Object.keys(body).length > 0 ? { body } : undefined,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const busy = status === "submitted" || status === "streaming";
  const isFirstMessage = messages.length === 0;
  const composerBusy = busy || creating || preparingImages || forkMutation.isPending;
  const hasSendableDraft = Boolean(situation.trim() || images.length || (approachActive && !isFirstMessage));

  // Offer a retry on the last turn when the generation failed or the user
  // stopped it partway (an aborted stream ends in `ready`, not `error`).
  const canRetry = !busy && (status === "error" || stopped);

  async function onPickImages(files: File[]) {
    if (composerBusy || files.length === 0) return;
    const remaining = MAX_COMPOSER_IMAGES - images.length;
    setImageError(undefined);
    setPreparingImages(true);
    const added: typeof images = [];
    let failed = 0;
    // Decode one image at a time to avoid keeping several full-size photos in memory.
    for (const file of files.slice(0, remaining)) {
      try {
        const part = imagePart(await fileToDataUrl(file));
        added.push({ id: nextImageId.current++, name: file.name, part });
      } catch {
        failed++;
      }
    }
    setImages((current) => [...current, ...added]);
    const warnings = [];
    if (files.length > remaining) {
      warnings.push(`You can attach up to ${MAX_COMPOSER_IMAGES} images per message.`);
    }
    if (failed > 0) {
      warnings.push(`Couldn't attach ${failed === 1 ? "one image" : `${failed} images`}. Try a different file.`);
    }
    setImageError(warnings.join(" ") || undefined);
    setPreparingImages(false);
  }

  function clearComposer() {
    setSituation("");
    setImages([]);
    setImageError(undefined);
    setApproachActive(false);
  }

  function startNewChat(draft: PendingDraft) {
    // Keep the composer intact if creating the session fails.
    createMutation.mutate(undefined, {
      onSuccess: (created) => {
        queryClient.setQueryData<ChatSessionDetail>(sessionsKeys.detail(created.uuid), {
          uuid: created.uuid,
          title: created.title,
          model: created.model,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
          messages: [],
        });
        setPendingDraft(draft);
        clearComposer();
        void navigate({
          to: "/s/$sessionId",
          params: { sessionId: created.uuid },
          replace: true,
        });
      },
    });
  }

  function sendDraft(text: string, intent?: PendingDraft["intent"]) {
    const draft: PendingDraft = {
      text,
      files: images.map(({ part }) => part),
      metadata: chatTimestamp(),
      intent,
      model: selectedModel ?? undefined,
    };
    if (sessionId === null) {
      startNewChat(draft);
      return;
    }
    clearComposer();
    void sendMessage(draftMessage(draft), requestOptions(intent));
  }

  function submit(prefill?: string) {
    if (composerBusy) return;
    const text = (prefill ?? situation).trim();
    if (!text && !hasSendableDraft) return;
    sendDraft(text || (approachActive ? APPROACH_PROMPT : ""), approachActive ? "approaches" : undefined);
  }

  function saveApproach() {
    if (composerBusy) return;
    sendDraft(situation.trim() || CAPTURE_PROMPT, "capture");
  }

  function toggleApproaches() {
    if (busy || creating) return;
    setApproachActive((active) => {
      if (!active) textareaRef.current?.focus();
      return !active;
    });
  }

  function retry() {
    if (busy || forkMutation.isPending) return;
    setStopped(false);
    void regenerate(selectedModel ? { body: { model: selectedModel } } : undefined);
  }

  function branchFromStarter(starter: Starter) {
    if (busy || creating || forkMutation.isPending || !sessionId) return;
    void sendMessage(
      {
        text: `I'm about to open with: “${starter.openerLine}”. Brainstorm how this conversation could branch out — give me a couple of scenarios so I'm prepared for however she reacts.`,
        metadata: chatTimestamp(),
      },
      requestOptions("branches"),
    );
  }

  function forkInto(messageId: string, mode?: "wingman" | "devil") {
    if (!sessionId || busy || forkMutation.isPending) return;
    forkMutation.mutate(
      { uuid: sessionId, messageId, mode },
      {
        onSuccess: (fork) => {
          void navigate({ to: "/s/$sessionId", params: { sessionId: fork.uuid } });
        },
      },
    );
  }

  const last = messages[messages.length - 1];
  const showWorking =
    busy && (!last || last.role !== "assistant" || last.parts.length === 0);
  let composerError: string | undefined;
  if (status === "error") {
    const hasImages = messages.some(({ parts }) =>
      parts.some((part) => part.type === "file" && part.mediaType?.startsWith("image/")),
    );
    composerError = chatErrorMessage(error, "send", hasImages);
  } else if (createMutation.isError) {
    composerError = chatErrorMessage(createMutation.error, "create");
  } else if (modelMutation.isError && detailQuery.data?.model !== selectedModel) {
    composerError = chatErrorMessage(modelMutation.error, "save-model");
  }

  return (
    <MessageScrollerProvider autoScroll>
      <div className="mx-auto flex h-full min-h-0 w-full max-w-md flex-1 flex-col">
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport>
            <MessageScrollerContent
              className="gap-4 px-4 pt-4 pb-4"
              aria-busy={busy}
            >
              {messages.length === 0 && (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      {sessionMode === "devil" ? <FlameKindlingIcon /> : <SparklesIcon />}
                    </EmptyMedia>
                    <EmptyTitle>
                      {sessionMode === "devil" ? "Devil mode" : "Your wingman is here"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {sessionMode === "devil"
                        ? "Devil mode plays to close. Tell the scene, get the exact move — line first, then why. Fork any answer back to wingman anytime."
                        : "Tell me the scene or ask anything about the moment. Attach a screenshot of your chat to get help with the next text, or tap + for ready-to-use approach options."}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}

              {messages.map((m, i) => {
                const model = m.role === "user" ? undefined : messageModel(m);
                const attribution = model ? modelAttribution(model) : undefined;
                const canFork = sessionId !== null && m.role === "assistant" && m.parts.length > 0;
                const showRetry = m.id === last?.id && canRetry;
                const selectedForFork = forkMutation.variables?.messageId === m.id;
                const isForking = selectedForFork && forkMutation.isPending;
                return (
                  <MessageScrollerItem
                    key={m.id}
                    messageId={m.id}
                    scrollAnchor={m.role === "user" || i === 0}
                  >
                    <MessageGroup className="gap-3">
                      <Message align={m.role === "user" ? "end" : "start"}>
                        <MessageContent>
                          {m.role === "user" ? (
                            <UserParts message={m} />
                          ) : (
                            <AssistantParts
                              message={m}
                              onBranch={branchFromStarter}
                              sessionId={sessionId}
                              canPromoteSession={canPromoteSession}
                            />
                          )}
                          {(attribution || canFork) && (
                            <MessageFooter className="gap-2 px-1">
                              {attribution && (
                                <span
                                  className="text-muted-foreground/70 flex min-w-0 items-center gap-1 text-[11px]"
                                  title={`Generated by ${attribution}`}
                                >
                                  <CpuIcon className="size-3 shrink-0" />
                                  <span className="truncate">{attribution}</span>
                                </span>
                              )}
                              {canFork && (
                                <Menu.Root>
                                  <Menu.Trigger
                                    render={
                                      <Button
                                        type="button"
                                        size="icon-xs"
                                        variant="ghost"
                                        className="ml-auto"
                                        aria-label={isForking ? "Forking chat" : "Fork chat"}
                                        title="Fork chat"
                                        disabled={busy || forkMutation.isPending}
                                      />
                                    }
                                  >
                                    {isForking ? <Spinner aria-hidden="true" /> : <GitForkIcon />}
                                  </Menu.Trigger>
                                  <Menu.Portal>
                                    <Menu.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
                                      <Menu.Popup
                                        className={cn(
                                          "min-w-52 rounded-2xl border border-popover bg-popover p-1 text-popover-foreground shadow-lg outline-none",
                                          "transition-[transform,opacity] duration-150 ease-out",
                                          "data-starting-style:scale-95 data-starting-style:opacity-0",
                                          "data-ending-style:scale-95 data-ending-style:opacity-0",
                                        )}
                                      >
                                        <div className="text-muted-foreground px-3 pt-2 pb-1 text-xs">
                                          Fork this chat as
                                        </div>
                                        <Menu.Item
                                          onClick={() => forkInto(m.id, "wingman")}
                                          className={cn(
                                            "flex cursor-default items-center gap-2.5 rounded-xl px-3 py-2 text-sm outline-none select-none",
                                            "data-highlighted:bg-accent data-highlighted:text-accent-foreground",
                                            "data-disabled:pointer-events-none data-disabled:opacity-50",
                                            sessionMode === "wingman" && "text-primary",
                                          )}
                                        >
                                          <FeatherIcon className="size-4" />
                                          <span className="flex flex-1 flex-col">
                                            Wingman
                                            <span className="text-muted-foreground text-xs">
                                              Classic polite wingman
                                            </span>
                                          </span>
                                        </Menu.Item>
                                        <Menu.Item
                                          onClick={() => forkInto(m.id, "devil")}
                                          className={cn(
                                            "flex cursor-default items-center gap-2.5 rounded-xl px-3 py-2 text-sm outline-none select-none",
                                            "data-highlighted:bg-accent data-highlighted:text-accent-foreground",
                                            "data-disabled:pointer-events-none data-disabled:opacity-50",
                                            sessionMode === "devil" && "text-primary",
                                          )}
                                        >
                                          <FlameKindlingIcon className="size-4" />
                                          <span className="flex flex-1 flex-col">
                                            Devil
                                            <span className="text-muted-foreground text-xs">
                                              Ruthless closer (Venice)
                                            </span>
                                          </span>
                                        </Menu.Item>
                                      </Menu.Popup>
                                    </Menu.Positioner>
                                  </Menu.Portal>
                                </Menu.Root>
                              )}
                            </MessageFooter>
                          )}
                        </MessageContent>
                      </Message>
                      {showRetry && (
                        <div
                          className={cn(
                            "flex px-1",
                            m.role === "user" ? "justify-end" : "justify-start",
                          )}
                        >
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Retry response"
                            title="Retry"
                            disabled={forkMutation.isPending}
                            onClick={retry}
                          >
                            <RotateCcwIcon />
                          </Button>
                        </div>
                      )}
                      {selectedForFork && forkMutation.isError && (
                        <Alert variant="destructive">
                          <TriangleAlertIcon />
                          <AlertDescription>Couldn't fork this chat. Try again.</AlertDescription>
                        </Alert>
                      )}
                    </MessageGroup>
                  </MessageScrollerItem>
                );
              })}

              {showWorking && (
                <MessageScrollerItem messageId="working">
                  <Message align="start">
                    <MessageContent>
                      <p className="text-muted-foreground flex items-center gap-2 text-sm">
                        <Spinner /> {messages.length === 0 ? "Composing…" : "Thinking…"}
                      </p>
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              )}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>

        {/* composer */}
        <div className="border-border bg-background w-full shrink-0 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {composerError && (
            <Alert variant="destructive" className="mb-2">
              <TriangleAlertIcon />
              <AlertDescription>{composerError}</AlertDescription>
            </Alert>
          )}
          {messages.length === 0 && (
            <div className="mb-2 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {QUICK.map((q) => (
                <Button
                  key={q}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0 rounded-full"
                  disabled={composerBusy}
                  onClick={() =>
                    submit(
                      `I'm in a ${q.toLowerCase()}. There's a girl nearby I'd like to talk to politely. Quick context: `,
                    )
                  }
                >
                  {q}
                </Button>
              ))}
            </div>
          )}
          {images.length > 0 && (
            <AttachmentGroup className="mb-2" role="group" aria-label="Images to send">
              {images.map(({ id, name, part }) => (
                <Attachment key={id} state="done" size="sm" className="max-w-48 flex-nowrap">
                  <AttachmentMedia variant="image">
                    <img src={part.url} alt="" />
                  </AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle title={name}>{name}</AttachmentTitle>
                  </AttachmentContent>
                  <AttachmentActions>
                    <AttachmentAction
                      type="button"
                      size="icon-sm"
                      disabled={creating}
                      aria-label={`Remove ${name}`}
                      onClick={() => {
                        setImages((current) => current.filter((image) => image.id !== id));
                        setImageError(undefined);
                      }}
                    >
                      <XIcon />
                    </AttachmentAction>
                  </AttachmentActions>
                </Attachment>
              ))}
            </AttachmentGroup>
          )}
          {preparingImages && (
            <p role="status" className="text-muted-foreground mb-2 flex items-center gap-2 text-xs">
              <Spinner /> Preparing images…
            </p>
          )}
          {imageError && (
            <p role="status" className="text-destructive mb-2 text-xs">{imageError}</p>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              void onPickImages(files);
            }}
          />
          {approachActive && (
            <div className="border-primary/30 bg-primary/5 text-primary mb-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
              <SparklesIcon className="size-4 shrink-0" />
              <span className="flex flex-1 flex-col">
                Approach options active
                <span className="text-muted-foreground text-xs">
                  {isFirstMessage
                    ? "Describe the scene or attach images"
                    : "Send with or without a message"}
                </span>
              </span>
              <button
                type="button"
                aria-label="Remove approach options"
                className="hover:bg-primary/10 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-full transition-colors"
                onClick={() => setApproachActive(false)}
              >
                <XIcon className="size-4" />
              </button>
            </div>
          )}
          {connection && (
            <Link
              to="/connections/$connectionId"
              params={{ connectionId: connection.uuid }}
              className="border-border bg-muted/40 hover:bg-muted mb-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition-colors"
            >
              <HeartIcon className="text-primary size-4 shrink-0" />
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate font-medium">{connection.name}</span>
                <Badge variant={stageVariant(connection.stage)}>
                  {STAGE_LABELS[connection.stage]}
                </Badge>
              </span>
              <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
            </Link>
          )}
          <div className="mb-0.5 flex min-w-0 items-center">
            <ModelPicker
              model={selectedModel}
              veniceEnabled={modelSettingsQuery.data?.veniceEnabled}
              models={availableModels}
              onSelect={pickModel}
              disabled={creating}
            />
          </div>
          <InputGroup>
            <InputGroupAddon align="inline-start" className="py-0 pl-2">
              <ComposerMenu
                disabled={composerBusy}
                approachActive={approachActive}
                onApproaches={toggleApproaches}
                onSaveApproach={saveApproach}
                onAddImages={() => fileRef.current?.click()}
                imageLimit={MAX_COMPOSER_IMAGES}
                imageLimitReached={images.length >= MAX_COMPOSER_IMAGES}
              />
            </InputGroupAddon>
            <InputGroupTextarea
              ref={textareaRef}
              value={situation}
              onChange={(e) => setSituation(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
              rows={1}
              enterKeyHint="send"
              placeholder="Ask your wingman…"
              aria-label="Message your wingman"
              style={{ fieldSizing: "content" }}
              className="max-h-32 min-h-10 overflow-y-auto px-2 py-2 text-[16px]"
            />
            <InputGroupAddon align="inline-end" className="py-0 pr-2">
              {busy ? (
                <InputGroupButton
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label="Stop"
                  onClick={() => stop()}
                >
                  <SquareIcon />
                </InputGroupButton>
              ) : (
                <InputGroupButton
                  type="button"
                  variant="default"
                  size="icon-sm"
                  aria-label="Send"
                  disabled={composerBusy || !hasSendableDraft}
                  onClick={() => void submit()}
                >
                  {creating ? <Spinner /> : <SendHorizontalIcon />}
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        </div>
      </div>
    </MessageScrollerProvider>
  );
}
