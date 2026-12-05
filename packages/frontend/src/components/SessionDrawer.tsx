import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  BookmarkIcon,
  CalendarDaysIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisVerticalIcon,
  FlameIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  SettingsIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  activeConnectionFromError,
  createSession,
  deleteSession,
  listSessions,
  moveSessionToTopLevel,
  renameSession,
  sessionsKeys,
  STAGE_LABELS,
  type ActiveConnectionInfo,
  type SessionListItem,
} from "@/lib/api";
import { groupSavedApproaches, useSavedApproaches } from "@/lib/saved-approaches";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

interface SessionBranch {
  session: SessionListItem;
  children: SessionBranch[];
  latestActivity: string;
  containsActiveChat: boolean;
  depth: number;
}

function buildSessionTree(sessions: SessionListItem[], activeUuid: string | null) {
  const branches = new Map<string, SessionBranch>();
  for (const session of sessions) {
    branches.set(session.uuid, {
      session,
      children: [],
      latestActivity: session.updatedAt,
      containsActiveChat: session.uuid === activeUuid,
      depth: 0,
    });
  }
  const roots: SessionBranch[] = [];
  for (const branch of branches.values()) {
    const parentId = branch.session.parentSessionId;
    const parent = parentId ? branches.get(parentId) : undefined;
    if (parent) parent.children.push(branch);
    else roots.push(branch);
  }

  function sortBranches(siblings: SessionBranch[], depth: number) {
    for (const branch of siblings) {
      branch.depth = depth;
      sortBranches(branch.children, depth + 1);
      const latestChild = branch.children[0]?.latestActivity;
      if (latestChild && latestChild > branch.latestActivity) branch.latestActivity = latestChild;
      branch.containsActiveChat ||= branch.children.some((child) => child.containsActiveChat);
    }
    // A reply in a fork brings the whole conversation family into Recents.
    siblings.sort((a, b) => b.latestActivity.localeCompare(a.latestActivity));
  }

  sortBranches(roots, 0);
  return roots;
}

export function SessionDrawer({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const activeUuid = pathname.startsWith("/s/") ? pathname.slice(3) : null;
  const [editingUuid, setEditingUuid] = useState<string | null>(null);
  const [menuUuid, setMenuUuid] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [blockedDelete, setBlockedDelete] = useState<
    { uuid: string; title: string; connection: ActiveConnectionInfo } | null
  >(null);
  const [confirmText, setConfirmText] = useState("");
  const [savedApproachesExpanded, setSavedApproachesExpanded] = useState(false);
  const [collapsedBranches, setCollapsedBranches] = useState(() => new Map<string, string | null>());
  const savedApproaches = useSavedApproaches();
  const savedGroups = useMemo(
    () => groupSavedApproaches(savedApproaches),
    [savedApproaches],
  );

  const listQuery = useQuery({
    queryKey: sessionsKeys.list,
    queryFn: listSessions,
    enabled: open,
    staleTime: 30_000,
  });
  const sessionTree = useMemo(
    () => buildSessionTree(listQuery.data ?? [], activeUuid),
    [listQuery.data, activeUuid],
  );

  function close() {
    setMenuUuid(null);
    setEditingUuid(null);
    setConfirmDelete(null);
    setBlockedDelete(null);
    setConfirmText("");
    onOpenChange(false);
  }

  const invalidateList = () =>
    void queryClient.invalidateQueries({ queryKey: sessionsKeys.all });

  const createMutation = useMutation({
    mutationFn: createSession,
    onSuccess: (s) => {
      invalidateList();
      close();
      void navigate({ to: "/s/$sessionId", params: { sessionId: s.uuid } });
    },
  });

  const renameMutation = useMutation({
    mutationFn: ({ uuid, title }: { uuid: string; title: string }) =>
      renameSession(uuid, title),
    onSuccess: (_data, vars) => {
      setEditingUuid(null);
      invalidateList();
      void queryClient.invalidateQueries({
        queryKey: sessionsKeys.detail(vars.uuid),
      });
    },
  });

  const moveMutation = useMutation({
    mutationFn: moveSessionToTopLevel,
    onSuccess: (_data, uuid) => {
      setMenuUuid((openUuid) => openUuid === uuid ? null : openUuid);
      setConfirmDelete(null);
      invalidateList();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ uuid, confirm }: { uuid: string; confirm?: string }) =>
      deleteSession(uuid, confirm ? { confirm } : undefined),
    onSuccess: (_data, vars) => {
      setConfirmDelete(null);
      setMenuUuid(null);
      setBlockedDelete(null);
      setConfirmText("");
      invalidateList();
      void queryClient.removeQueries({ queryKey: sessionsKeys.detail(vars.uuid) });
      if (activeUuid === vars.uuid) void navigate({ to: "/" });
    },
    onError: (err, vars) => {
      // The chat is linked to a connection: the API blocks the delete and asks
      // for a typed confirmation. Surface the warning + CONFIRM gate.
      const connection = activeConnectionFromError(err);
      if (!connection) return;
      const item = listQuery.data?.find((s) => s.uuid === vars.uuid);
      setConfirmDelete(null);
      setConfirmText("");
      setBlockedDelete({
        uuid: vars.uuid,
        title: item?.title ?? "This chat",
        connection,
      });
    },
  });

  function startRename(s: SessionListItem) {
    setMenuUuid(null);
    setConfirmDelete(null);
    setEditingUuid(s.uuid);
    setDraft(s.title === "New chat" ? "" : s.title);
  }

  function submitRename(uuid: string) {
    const title = draft.trim();
    if (!title || title.length > 80) return;
    renameMutation.mutate({ uuid, title });
  }

  return (
    <Drawer open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())} swipeDirection="left">
      <DrawerContent
        // Full-bleed panel: override the registry default inset, width and
        // rounding (inline style so it beats the stylesheet-declared vars).
        style={
          {
            "--drawer-inset": "0px",
            "--drawer-content-width": "100%",
            "--drawer-content-height": "100dvh",
            borderRadius: 0,
            borderWidth: 0,
          } as CSSProperties
        }
        className="w-full max-w-none p-0"
      >
        <div className="flex h-full min-h-0 flex-col bg-popover">
          <header className="flex items-center justify-between gap-3 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-3">
            <DrawerTitle className="font-heading text-2xl font-semibold tracking-tight">
              Recents
            </DrawerTitle>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Close recents"
              onClick={close}
            >
              <XIcon />
            </Button>
          </header>
          <DrawerDescription className="sr-only">
            Your previous coaching chats, newest first.
          </DrawerDescription>

          <div className="px-5 pb-3">
            <Button
              className="h-11 w-full text-[15px]"
              onClick={() => createMutation.mutate("devil")}
              disabled={createMutation.isPending}
            >
              <MessageSquarePlusIcon data-icon="inline-start" />
              New chat
            </Button>
            {createMutation.isError && (
              <p className="text-destructive mt-2 text-xs">
                Couldn&apos;t create a chat — try again.
              </p>
            )}
          </div>

          {savedApproaches.length > 0 && (
            <div className="border-border/60 border-t px-5 py-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  aria-expanded={savedApproachesExpanded}
                  aria-controls="saved-approaches-list"
                  onClick={() => setSavedApproachesExpanded((expanded) => !expanded)}
                  className="-ml-2 flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left hover:bg-muted/60"
                >
                  <ChevronDownIcon
                    className={`text-muted-foreground size-4 shrink-0 transition-transform ${
                      savedApproachesExpanded ? "rotate-0" : "-rotate-90"
                    }`}
                  />
                  <span className="font-heading truncate text-sm font-semibold tracking-tight">
                    Saved approaches
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {savedApproaches.length}
                  </span>
                </button>
                {savedApproachesExpanded && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="-mr-2 shrink-0 text-xs"
                    nativeButton={false}
                    render={<Link to="/saved" onClick={close} />}
                  >
                    View all
                  </Button>
                )}
              </div>
              {savedApproachesExpanded && (
                <ul id="saved-approaches-list" className="mt-1 flex flex-col gap-0.5">
                  {savedGroups.slice(0, 4).map((group) => (
                    <li key={group.scenario}>
                      <Link
                        to="/saved"
                        onClick={close}
                        className="hover:bg-muted/60 flex items-center gap-2.5 rounded-xl px-2 py-2 transition-colors"
                      >
                        <BookmarkIcon className="text-muted-foreground size-4 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium">
                              {group.scenario}
                            </span>
                            <span className="text-muted-foreground text-xs">
                              {group.items.length}
                            </span>
                          </span>
                          <span className="text-muted-foreground block truncate text-xs">
                            “{group.items[0].starter.openerLine}”
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="border-border/60 min-h-0 flex-1 overflow-y-auto overscroll-contain border-t">
            {listQuery.isPending && (
              <div className="flex flex-col gap-1 p-4" aria-label="Loading recents">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            )}
            {listQuery.isError && (
              <p className="text-muted-foreground px-5 py-10 text-center text-sm">
                Couldn&apos;t load recents. Close and retry.
              </p>
            )}
            {listQuery.data?.length === 0 && (
              <p className="text-muted-foreground px-5 py-10 text-center text-sm">
                No chats yet — start a new one.
              </p>
            )}

            <ul aria-label="Recent chats">
              {sessionTree.map(function renderBranch(branch): ReactNode {
                const { session: s, children, depth, containsActiveChat } = branch;
                const isFork = Boolean(s.parentSessionId);
                const isActive = s.uuid === activeUuid;
                const isEditing = editingUuid === s.uuid;
                const isMenuOpen = menuUuid === s.uuid;
                const isConfirming = confirmDelete === s.uuid;
                const hasForks = children.length > 0;
                // Reveal a newly opened descendant, while still allowing its
                // branch to be collapsed explicitly from the current chat.
                const forksOpen = !collapsedBranches.has(s.uuid) ||
                  (containsActiveChat && !isActive && collapsedBranches.get(s.uuid) !== activeUuid);
                const row = (
                  <div
                    key={`row-${s.uuid}`}
                    className={cn(
                      "transition-colors",
                      isFork ? "me-1 rounded-lg" : "border-border/50 border-l-[3px]",
                      !isFork && !hasForks && "border-b",
                      isActive
                        ? "border-l-primary bg-primary/10"
                        : isMenuOpen
                          ? "border-l-transparent bg-muted/50"
                          : "border-l-transparent",
                    )}
                  >
                    {isEditing ? (
                      <div className={cn("flex items-center gap-2 px-4", isFork ? "py-1.5" : "py-3")}>
                        <input
                          // eslint-disable-next-line jsx-a11y/no-autofocus -- explicit user action
                          autoFocus
                          value={draft}
                          maxLength={80}
                          onChange={(e) => setDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") submitRename(s.uuid);
                            if (e.key === "Escape") setEditingUuid(null);
                          }}
                          aria-label="Chat title"
                          className="bg-background border-input min-w-0 flex-1 rounded-md border px-2.5 py-2 text-sm"
                        />
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label="Save title"
                          disabled={!draft.trim() || renameMutation.isPending}
                          onClick={() => submitRename(s.uuid)}
                        >
                          <CheckIcon />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label="Cancel rename"
                          onClick={() => setEditingUuid(null)}
                        >
                          <XIcon />
                        </Button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-stretch">
                          {hasForks && (
                            <Collapsible.Trigger
                              className={cn(
                                "text-muted-foreground focus-visible:ring-ring inline-flex shrink-0 items-center justify-center self-center rounded-md outline-none focus-visible:ring-2",
                                isFork ? "ms-1 size-8" : "ms-2 size-9",
                              )}
                              aria-label={`${forksOpen ? "Collapse" : "Expand"} forks for ${s.title}`}
                            >
                              <ChevronRightIcon className={cn("size-4", forksOpen && "rotate-90")} />
                            </Collapsible.Trigger>
                          )}
                          <Link
                            to="/s/$sessionId"
                            params={{ sessionId: s.uuid }}
                            onClick={close}
                            aria-current={isActive ? "page" : undefined}
                            className={cn(
                              "flex min-w-0 flex-1 items-center",
                              isFork
                                ? cn("min-h-10 pe-2", !hasForks && "ps-9")
                                : cn("gap-3 pe-4 py-3", hasForks ? "ps-2" : "ps-4"),
                            )}
                          >
                            {!isFork && !hasForks && (
                              <MessageSquareIcon className="text-muted-foreground size-5 shrink-0" />
                            )}
                            {isFork ? (
                              <span className="flex min-w-0 items-center gap-1.5">
                                {s.mode === "devil" && (
                                  <FlameIcon className="text-destructive size-3.5 shrink-0" aria-label="Devil mode" />
                                )}
                                <span className="min-w-0 truncate text-sm" title={s.title}>
                                  {s.title}
                                </span>
                              </span>
                            ) : (
                              <span className="min-w-0 flex-1">
                                <span className="flex min-w-0 items-center gap-2">
                                  <span className="truncate text-[15px] font-medium">
                                    {s.title}
                                  </span>
                                  {s.mode === "devil" ? (
                                    <Badge variant="destructive" className="shrink-0 gap-1">
                                      <FlameIcon className="size-3" />
                                      Devil
                                    </Badge>
                                  ) : (
                                    <Badge variant="secondary" className="shrink-0">
                                      Wingman
                                    </Badge>
                                  )}
                                  {s.connectionName && (
                                    <Badge
                                      variant="secondary"
                                      className="max-w-32 truncate"
                                    >
                                      {s.connectionName}
                                    </Badge>
                                  )}
                                </span>
                                <span className="text-muted-foreground mt-0.5 block truncate text-xs">
                                  {s.messageCount === 0
                                    ? "No messages yet"
                                    : s.preview || `${s.messageCount} messages`}
                                  {" · "}
                                  {timeAgo(s.updatedAt)}
                                </span>
                              </span>
                            )}
                          </Link>
                          <div className="flex items-center pr-2">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Actions for ${s.title}`}
                              aria-expanded={isMenuOpen}
                              onClick={() => {
                                setConfirmDelete(null);
                                setMenuUuid(isMenuOpen ? null : s.uuid);
                              }}
                            >
                              <EllipsisVerticalIcon />
                            </Button>
                          </div>
                        </div>

                        {isMenuOpen && (
                          <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => startRename(s)}
                            >
                              Rename
                            </Button>
                            {isFork && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={moveMutation.isPending}
                                onClick={() => moveMutation.mutate(s.uuid)}
                              >
                                {moveMutation.isPending && moveMutation.variables === s.uuid
                                  ? "Moving…"
                                  : "Move to top level"}
                              </Button>
                            )}
                            {isConfirming ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="destructive"
                                  disabled={deleteMutation.isPending}
                                  onClick={() => deleteMutation.mutate({ uuid: s.uuid })}
                                >
                                  Delete
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setConfirmDelete(null)}
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => setConfirmDelete(s.uuid)}
                              >
                                <Trash2Icon data-icon="inline-start" />
                                Delete
                              </Button>
                            )}
                            {moveMutation.isError && moveMutation.variables === s.uuid && (
                              <p role="alert" className="text-destructive w-full text-xs">
                                Couldn&apos;t move the chat. Try again.
                              </p>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
                if (!hasForks) return <li key={s.uuid}>{row}</li>;

                return (
                  <Collapsible.Root
                    key={s.uuid}
                    render={<li />}
                    open={forksOpen}
                    onOpenChange={(expanded) => setCollapsedBranches((current) => {
                      const next = new Map(current);
                      if (expanded) next.delete(s.uuid);
                      else next.set(s.uuid, activeUuid);
                      return next;
                    })}
                  >
                    {row}
                    <Collapsible.Panel
                      render={<ul />}
                      className={depth < 4 ? "border-border/60 ms-4 border-s" : undefined}
                    >
                      {children.map(renderBranch)}
                    </Collapsible.Panel>
                  </Collapsible.Root>
                );
              })}
            </ul>
          </div>

          <footer className="border-border/60 border-t px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button variant="ghost" className="h-11 w-full justify-start" nativeButton={false} render={<Link to="/shifts" onClick={close} />}><CalendarDaysIcon data-icon="inline-start" />Shift tracker</Button>
            <Button
              variant="ghost"
              className="h-11 w-full justify-start text-[15px]"
              nativeButton={false}
              render={<Link to="/settings" onClick={close} />}
            >
              <SettingsIcon data-icon="inline-start" />
              Settings
            </Button>
          </footer>
        </div>

        <AlertDialog
          open={blockedDelete !== null}
          onOpenChange={(o) => {
            if (!o) {
              setBlockedDelete(null);
              setConfirmText("");
            }
          }}
        >
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>This chat is linked to a connection</AlertDialogTitle>
              <AlertDialogDescription>
                “{blockedDelete?.title}” is the origin of the{" "}
                <span className="text-foreground font-medium">
                  {blockedDelete?.connection.name}
                </span>{" "}
                connection
                {blockedDelete
                  ? ` (${STAGE_LABELS[blockedDelete.connection.stage]})`
                  : ""}
                . Deleting the chat erases its coaching history but keeps the
                connection tracked. Type <span className="font-medium">CONFIRM</span> to
                delete anyway.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <Input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="CONFIRM"
              aria-label="Type CONFIRM to delete this chat"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
            />
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={confirmText !== "CONFIRM" || deleteMutation.isPending}
                onClick={() => {
                  if (blockedDelete) {
                    deleteMutation.mutate({ uuid: blockedDelete.uuid, confirm: "CONFIRM" });
                  }
                }}
              >
                Delete chat
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DrawerContent>
    </Drawer>
  );
}
