import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  FileText,
  Image as ImageIcon,
  MessageSquarePlus,
  Paperclip,
  Reply,
  Search,
  Send,
  Settings2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, mutate, upload, ApiError } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import { Button, Modal, Pill, cx } from "./ui";
import { ConfirmButton } from "./actions";

type Person = { id: number; name: string; role: string; is_admin?: boolean };
type Summary = {
  id: number;
  type: "internship" | "direct" | "group";
  title: string;
  name?: string | null;
  program?: string;
  host?: string | null;
  writable: boolean;
  is_admin: boolean;
  participants: Person[];
  updated_at: string;
  unread_count?: number;
  last_message?: {
    sender: string | null;
    sender_id: number;
    body: string;
    kind: string;
    created_at: string;
  } | null;
};
type Message = {
  id: number;
  sender_id: number;
  sender: string;
  body: string;
  kind: "text" | "system";
  created_at: string;
  reply_to: { id: number; sender: string | null; body: string } | null;
  attachment: { name: string; mime: string | null; size: number } | null;
};
type Thread = {
  conversation: Summary;
  has_older: boolean;
  messages: Message[];
  reads: { user_id: number; name: string; last_message_id: number }[];
};

const ROLE: Record<string, string> = {
  student: "Student",
  coordinator: "Practicum Coordinator",
  supervisor: "HTE Supervisor",
  dean: "Dean",
};
const FILTERS: [string, string][] = [
  ["all", "All"],
  ["unread", "Unread"],
  ["direct", "Direct"],
  ["groups", "Groups"],
  ["internship", "Interns"],
];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
const timeOf = (value: string) =>
  new Date(value).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
const dayOf = (value: string) => {
  const d = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-PH", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};
const shortWhen = (value: string) => {
  const d = new Date(value);
  return d.toDateString() === new Date().toDateString()
    ? timeOf(value)
    : d.toLocaleDateString("en-PH", { month: "short", day: "numeric" });
};
const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
        (Number(c) ^ ((Math.random() * 16) >> (Number(c) / 4))).toString(16),
      );

function Avatar({
  name,
  group = false,
  size = 40,
}: {
  name: string;
  group?: boolean;
  size?: number;
}) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={cx(
        "flex shrink-0 items-center justify-center rounded-full text-sm font-semibold",
        group ? "bg-info-soft text-info" : "bg-brand-soft text-brand",
      )}
    >
      {group ? <Users size={size * 0.45} /> : initials(name) || "?"}
    </span>
  );
}

/**
 * Messages: internship chats (made by the system), one-on-one chats and group chats. List on the left with search
 * and filters; the conversation on the right with replies, images and PDFs, read receipts and the group settings.
 */
export function ChatWorkspace({ compact = false }: { compact?: boolean }) {
  const user = useSessionUser();
  const [list, setList] = useState<Summary[] | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  // A notification link opens its conversation: /inbox?conversation=12.
  const [openId, setOpenId] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    const id = Number(new URLSearchParams(window.location.search).get("conversation"));
    return Number.isInteger(id) && id > 0 ? id : null;
  });
  const [error, setError] = useState("");
  // "Send message" of a student without a conversation yet: /inbox?new=direct.
  const [dialog, setDialog] = useState<"direct" | "group" | null>(() =>
    typeof window !== "undefined" &&
    !compact &&
    new URLSearchParams(window.location.search).get("new") === "direct"
      ? "direct"
      : null,
  );
  const [tick, setTick] = useState(0);
  const refreshList = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (filter !== "all") params.set("show", filter);
    const timer = setTimeout(() => {
      api<{ data: Summary[] }>(`/chat/conversations?${params}`)
        .then((r) => {
          if (!active) return;
          setList(r.data);
          setError("");
        })
        .catch((e: Error) => active && setError(e instanceof ApiError ? e.message : e.message));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, filter, tick]);
  // New messages arrive without reloading the page.
  useEffect(() => {
    const timer = setInterval(refreshList, 15000);
    return () => clearInterval(timer);
  }, [refreshList]);

  const showList = !compact || openId === null;
  const showThread = !compact || openId !== null;
  return (
    <div
      className={cx(
        "flex overflow-hidden rounded-xl border border-border bg-card",
        compact ? "h-full" : "h-[calc(100dvh-11rem)] min-h-[420px]",
      )}
    >
      {showList && (
        <aside
          className={cx(
            "flex min-h-0 flex-col border-border",
            compact ? "w-full" : "w-full max-w-sm border-r",
          )}
        >
          <div className="space-y-3 border-b border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Messages</h2>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setDialog("direct")}>
                  <MessageSquarePlus size={15} aria-hidden="true" />
                  New message
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDialog("group")}>
                  <Users size={15} aria-hidden="true" />
                  New group
                </Button>
              </div>
            </div>
            <label className="relative block">
              <Search
                size={15}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                aria-label="Search conversations"
                placeholder="Search people, groups or messages"
                className="w-full rounded-lg border border-input bg-background py-2 pr-3 pl-9 text-sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Show conversations">
              {FILTERS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => {
                    if (value !== filter) setList(null); // never show the old list under the new filter
                    setFilter(value);
                  }}
                  className={cx(
                    "rounded-full px-2.5 py-1 text-xs font-medium",
                    filter === value
                      ? "bg-brand-solid text-brand-solid-foreground"
                      : "bg-muted/70 text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {error && (
              <p role="alert" className="p-4 text-sm">
                {error}
              </p>
            )}
            {!list && !error && (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                Loading conversations…
              </p>
            )}
            {list?.length === 0 && (
              <div className="p-6 text-center text-sm text-muted-foreground">
                {search || filter !== "all"
                  ? "No conversation matches."
                  : "No conversations yet. Start one with New message."}
              </div>
            )}
            <ul>
              {list?.map((c) => {
                const mine = c.last_message?.sender_id === user.id;
                const unread = c.unread_count ?? 0;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setOpenId(c.id)}
                      className={cx(
                        "flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50",
                        openId === c.id && "bg-brand-soft/60",
                      )}
                    >
                      <Avatar name={c.title} group={c.type === "group"} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span
                            className={cx("truncate text-sm", unread ? "font-bold" : "font-medium")}
                          >
                            {c.title}
                          </span>
                          {c.last_message && (
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              {shortWhen(c.last_message.created_at)}
                            </span>
                          )}
                        </span>
                        <span className="flex items-center justify-between gap-2">
                          <span
                            className={cx(
                              "truncate text-xs",
                              unread ? "text-foreground" : "text-muted-foreground",
                            )}
                          >
                            {c.last_message
                              ? `${c.last_message.kind === "system" ? "" : mine ? "You: " : c.type === "group" && c.last_message.sender ? `${c.last_message.sender.split(" ")[0]}: ` : ""}${c.last_message.body}`
                              : c.type === "internship"
                                ? "Intern chat"
                                : "No messages yet"}
                          </span>
                          {unread > 0 && (
                            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-solid px-1.5 text-[11px] font-bold text-brand-solid-foreground">
                              {unread > 99 ? "99+" : unread}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>
      )}
      {showThread && (
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          {openId === null ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
              <MessageSquarePlus size={36} aria-hidden="true" />
              <p className="font-medium text-foreground">Choose a conversation</p>
              <p className="max-w-xs text-sm">
                Or start one with New message, or make a group for several people.
              </p>
            </div>
          ) : (
            <ThreadView
              key={openId}
              id={openId}
              compact={compact}
              onBack={() => setOpenId(null)}
              onChanged={refreshList}
              onLeft={() => {
                setOpenId(null);
                refreshList();
              }}
            />
          )}
        </section>
      )}
      {dialog && (
        <PeoplePicker
          mode={dialog}
          onClose={() => setDialog(null)}
          onOpened={(id) => {
            setDialog(null);
            setOpenId(id);
            refreshList();
          }}
        />
      )}
    </div>
  );
}

function ThreadView({
  id,
  compact,
  onBack,
  onChanged,
  onLeft,
}: {
  id: number;
  compact: boolean;
  onBack: () => void;
  onChanged: () => void;
  onLeft: () => void;
}) {
  const user = useSessionUser();
  const [thread, setThread] = useState<Thread | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [sending, setSending] = useState(false);
  const [manage, setManage] = useState(false);
  const [older, setOlder] = useState<Message[]>([]);
  const [hasOlder, setHasOlder] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const lastSeen = useRef(0);

  const load = useCallback(() => {
    api<Thread>(`/chat/conversations/${id}`)
      .then((t) => {
        setThread(t);
        setError("");
        setHasOlder((h) => (h === null ? t.has_older : h));
        const last = t.messages[t.messages.length - 1];
        if (last && last.id > lastSeen.current) {
          lastSeen.current = last.id;
          void mutate(`/chat/conversations/${id}/read`, { last_message_id: last.id })
            .then(() => {
              onChanged();
              window.dispatchEvent(new Event("internmatch:notifications-changed"));
            })
            .catch(() => undefined);
          setTimeout(() => bottom.current?.scrollIntoView({ block: "end" }), 30);
        }
      })
      .catch((e: Error) => setError(e.message));
  }, [id, onChanged]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 6000);
    return () => clearInterval(timer);
  }, [load]);

  const c = thread?.conversation;
  const others = c?.participants.filter((p) => p.id !== user.id) ?? [];
  const subtitle = !c
    ? ""
    : c.type === "group"
      ? `${c.participants.length} members`
      : c.type === "direct"
        ? (ROLE[others[0]?.role ?? ""] ?? "")
        : [c.program, c.host, others.map((p) => p.name).join(", ")].filter(Boolean).join(" · ");
  // Read receipts for my latest message: "Seen" (one-on-one) or "Seen by 2" (group).
  const myLast = [...(thread?.messages ?? [])]
    .reverse()
    .find((m) => m.sender_id === user.id && m.kind === "text");
  const seenBy = myLast ? (thread?.reads ?? []).filter((r) => r.last_message_id >= myLast.id) : [];

  async function send() {
    if (!c || sending || (!text.trim() && !file)) return;
    setSending(true);
    try {
      const form = new FormData();
      form.append("client_id", newId());
      if (text.trim()) form.append("body", text.trim());
      if (replyTo) form.append("reply_to_id", String(replyTo.id));
      if (file) form.append("file", file);
      const t = await upload<Thread>(`/chat/conversations/${id}/messages`, form);
      setThread(t);
      setText("");
      setFile(null);
      setReplyTo(null);
      onChanged();
      setTimeout(() => bottom.current?.scrollIntoView({ block: "end" }), 30);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The message was not sent.");
    } finally {
      setSending(false);
    }
  }

  let lastDay = "";
  return (
    <>
      <header className="flex items-center gap-3 border-b border-border px-3 py-2.5">
        {compact && (
          <button
            type="button"
            aria-label="Back to conversations"
            onClick={onBack}
            className="rounded p-1 hover:bg-muted"
          >
            <ArrowLeft size={18} />
          </button>
        )}
        {c && <Avatar name={c.title} group={c.type === "group"} size={36} />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{c?.title ?? "Loading…"}</p>
          <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {c?.type === "group" && (
          <Button size="sm" variant="outline" onClick={() => setManage(true)}>
            <Settings2 size={15} aria-hidden="true" />
            Group
          </Button>
        )}
      </header>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-muted/20 px-3 py-3">
        {error && <p role="alert">{error}</p>}
        {hasOlder && (
          <div className="mb-2 text-center">
            <Button
              size="sm"
              variant="outline"
              disabled={loadingOlder}
              onClick={async () => {
                const first = older[0] ?? thread?.messages[0];
                if (!first) return;
                setLoadingOlder(true);
                try {
                  const page = await api<Thread>(`/chat/conversations/${id}?before=${first.id}`);
                  setOlder((o) => [...page.messages, ...o]);
                  setHasOlder(page.has_older);
                } finally {
                  setLoadingOlder(false);
                }
              }}
            >
              {loadingOlder ? "Loading…" : "Show earlier messages"}
            </Button>
          </div>
        )}
        {thread?.messages.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            No messages yet. Say hello.
          </p>
        )}
        {[
          ...older,
          ...(thread?.messages ?? []).filter((m) => !older.some((o) => o.id === m.id)),
        ].map((m) => {
          const day = dayOf(m.created_at);
          const separator = day !== lastDay;
          lastDay = day;
          const mine = m.sender_id === user.id;
          return (
            <div key={m.id}>
              {separator && (
                <p className="my-3 text-center text-[11px] font-medium text-muted-foreground">
                  <span className="rounded-full bg-card px-3 py-1 shadow-xs">{day}</span>
                </p>
              )}
              {m.kind === "system" ? (
                <p className="my-2 text-center text-xs text-muted-foreground">{m.body}</p>
              ) : (
                <div
                  className={cx(
                    "group flex items-end gap-2",
                    mine ? "justify-end" : "justify-start",
                  )}
                >
                  {!mine && c?.type !== "direct" && <Avatar name={m.sender} size={28} />}
                  <div className={cx("max-w-[78%]", mine && "order-1")}>
                    {!mine && c?.type !== "direct" && (
                      <p className="mb-0.5 ml-1 text-[11px] font-medium text-muted-foreground">
                        {m.sender}
                      </p>
                    )}
                    <div
                      className={cx(
                        "rounded-2xl px-3 py-2 text-sm shadow-xs",
                        mine
                          ? "rounded-br-md bg-brand-solid text-brand-solid-foreground"
                          : "rounded-bl-md bg-card",
                      )}
                    >
                      {m.reply_to && (
                        <p
                          className={cx(
                            "mb-1.5 rounded-lg border-l-2 px-2 py-1 text-xs",
                            mine ? "border-white/60 bg-white/15" : "border-brand bg-muted/60",
                          )}
                        >
                          <span className="font-semibold">{m.reply_to.sender ?? "Message"}</span>
                          <span className="block truncate opacity-90">{m.reply_to.body}</span>
                        </p>
                      )}
                      {m.attachment && <AttachmentView message={m} mine={mine} />}
                      {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                      <p
                        className={cx(
                          "mt-0.5 text-right text-[10px]",
                          mine ? "text-white/75" : "text-muted-foreground",
                        )}
                      >
                        {timeOf(m.created_at)}
                      </p>
                    </div>
                  </div>
                  {c?.writable && (
                    <button
                      type="button"
                      aria-label={`Reply to ${m.sender}`}
                      title="Reply"
                      onClick={() => setReplyTo(m)}
                      className={cx(
                        "rounded-full p-1 text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-muted",
                        mine && "order-0",
                      )}
                    >
                      <Reply size={15} />
                    </button>
                  )}
                </div>
              )}
              {myLast?.id === m.id && (
                <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
                  {seenBy.length ? (
                    <CheckCheck size={13} className="text-info" />
                  ) : (
                    <Check size={13} />
                  )}
                  {seenBy.length === 0
                    ? "Sent"
                    : c?.type === "group"
                      ? `Seen by ${seenBy.map((r) => r.name.split(" ")[0]).join(", ")}`
                      : "Seen"}
                </p>
              )}
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      {c && !c.writable ? (
        <p className="border-t border-border px-4 py-3 text-center text-sm text-muted-foreground">
          This conversation is read-only because the enrollment or internship has ended.
        </p>
      ) : (
        <footer className="border-t border-border p-2.5">
          {replyTo && (
            <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border-l-2 border-brand bg-muted/50 px-3 py-1.5 text-xs">
              <span className="min-w-0">
                <span className="font-semibold">
                  Replying to {replyTo.sender_id === user.id ? "yourself" : replyTo.sender}
                </span>
                <span className="block truncate text-muted-foreground">
                  {replyTo.body || "Attachment"}
                </span>
              </span>
              <button type="button" aria-label="Cancel reply" onClick={() => setReplyTo(null)}>
                <X size={14} />
              </button>
            </div>
          )}
          {file && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-1.5 text-xs">
              <span className="flex min-w-0 items-center gap-1.5">
                {file.type === "application/pdf" ? <FileText size={14} /> : <ImageIcon size={14} />}
                <span className="truncate">{file.name}</span>
              </span>
              <button type="button" aria-label="Remove attachment" onClick={() => setFile(null)}>
                <X size={14} />
              </button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <label
              className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
              title="Attach a picture or PDF (up to 10 MB)"
            >
              <Paperclip size={18} aria-hidden="true" />
              <span className="sr-only">Attach a picture or PDF</span>
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.pdf"
                className="sr-only"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  e.target.value = "";
                  if (chosen && chosen.size > 10 * 1024 * 1024) {
                    toast.error("Choose a file no larger than 10 MB.");
                    return;
                  }
                  setFile(chosen);
                }}
              />
            </label>
            <textarea
              aria-label="Message"
              rows={1}
              maxLength={2000}
              placeholder="Type a message… (Enter to send, Shift+Enter for a new line)"
              className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2 text-sm"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <Button
              disabled={sending || (!text.trim() && !file)}
              onClick={() => void send()}
              aria-label="Send"
            >
              <Send size={16} aria-hidden="true" />
            </Button>
          </div>
        </footer>
      )}
      {manage && c && (
        <GroupSettings
          conversation={c}
          onClose={() => setManage(false)}
          onChanged={() => {
            load();
            onChanged();
          }}
          onLeft={onLeft}
        />
      )}
    </>
  );
}

function AttachmentView({ message, mine }: { message: Message; mine: boolean }) {
  const a = message.attachment!;
  const url = `/api/v1/chat/messages/${message.id}/attachment`;
  if (a.mime?.startsWith("image/")) {
    return (
      <a href={`${url}?inline=1`} target="_blank" rel="noreferrer" className="mb-1 block">
        <img
          src={`${url}?inline=1`}
          alt={a.name}
          className="max-h-60 max-w-full rounded-lg object-cover"
          loading="lazy"
        />
      </a>
    );
  }
  return (
    <a
      href={`${url}?inline=1`}
      target="_blank"
      rel="noreferrer"
      className={cx(
        "mb-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs",
        mine ? "bg-white/15 hover:bg-white/25" : "bg-muted/70 hover:bg-muted",
      )}
    >
      <FileText size={18} aria-hidden="true" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{a.name}</span>
        <span className="opacity-80">PDF · {Math.max(1, Math.round(a.size / 1024))} KB · Open</span>
      </span>
    </a>
  );
}

/** New message (pick one person) or New group (name + several people). Only people you may message are listed. */
function PeoplePicker({
  mode,
  onClose,
  onOpened,
}: {
  mode: "direct" | "group";
  onClose: () => void;
  onOpened: (id: number) => void;
}) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [find, setFind] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ data: Person[] }>("/chat/contacts")
      .then((r) => setPeople(r.data))
      .catch((e: Error) => setError(e.message));
  }, []);
  const shown = useMemo(
    () =>
      (people ?? []).filter((p) =>
        `${p.name} ${ROLE[p.role] ?? p.role}`.toLowerCase().includes(find.trim().toLowerCase()),
      ),
    [people, find],
  );
  async function open(target?: number) {
    setBusy(true);
    setError("");
    try {
      const result =
        mode === "direct"
          ? await mutate<Thread>("/chat/direct", { user_id: target })
          : await mutate<Thread>("/chat/groups", { name: name.trim(), member_ids: [...picked] });
      onOpened(result.conversation.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the conversation.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={mode === "direct" ? "New message" : "New group"}
      description={
        mode === "direct"
          ? "Choose who to message. Only people you are allowed to chat with are listed."
          : "Name the group and choose its members. You will be the group admin."
      }
      footer={
        mode === "group" ? (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={busy || !name.trim() || picked.size === 0}
              onClick={() => void open()}
            >
              Create group ({picked.size})
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {mode === "group" && (
          <input
            aria-label="Group name"
            placeholder="Group name, e.g. BSA interns at EA Bookkeepers"
            maxLength={120}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
        <input
          type="search"
          aria-label="Find a person"
          placeholder="Find a person"
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!people && !error && (
          <p role="status" className="text-sm text-muted-foreground">
            Loading people…
          </p>
        )}
        {people?.length === 0 && (
          <p className="text-sm text-muted-foreground">There is nobody you can message yet.</p>
        )}
        <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {shown.map((p) => (
            <li key={p.id}>
              {mode === "direct" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void open(p.id)}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/50"
                >
                  <PersonRow person={p} />
                </button>
              ) : (
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/50">
                  <input
                    type="checkbox"
                    checked={picked.has(p.id)}
                    onChange={(e) =>
                      setPicked((s) => {
                        const next = new Set(s);
                        if (e.target.checked) next.add(p.id);
                        else next.delete(p.id);
                        return next;
                      })
                    }
                  />
                  <PersonRow person={p} />
                </label>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

function PersonRow({ person, extra }: { person: Person; extra?: ReactNode }) {
  return (
    <>
      <Avatar name={person.name} size={32} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{person.name}</span>
        <span className="text-xs text-muted-foreground">{ROLE[person.role] ?? person.role}</span>
      </span>
      {extra}
    </>
  );
}

/** Group settings: rename, members (add, remove, make admin), leave. Admin-only actions are hidden for others. */
function GroupSettings({
  conversation,
  onClose,
  onChanged,
  onLeft,
}: {
  conversation: Summary;
  onClose: () => void;
  onChanged: () => void;
  onLeft: () => void;
}) {
  const user = useSessionUser();
  const [name, setName] = useState(conversation.name ?? conversation.title);
  const [adding, setAdding] = useState(false);
  const [contacts, setContacts] = useState<Person[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const admin = conversation.is_admin;
  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toast.success(done);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work.");
    }
  };
  useEffect(() => {
    if (adding && !contacts)
      api<{ data: Person[] }>("/chat/contacts")
        .then((r) => setContacts(r.data))
        .catch(() => setContacts([]));
  }, [adding, contacts]);
  const inGroup = new Set(conversation.participants.map((p) => p.id));
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title="Group settings"
      description={`${conversation.participants.length} members`}
    >
      <div className="space-y-4">
        {admin && (
          <div className="flex gap-2">
            <input
              aria-label="Group name"
              maxLength={120}
              className="flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              variant="outline"
              disabled={!name.trim() || name.trim() === conversation.title}
              onClick={() =>
                void run(
                  () =>
                    mutate(
                      `/chat/conversations/${conversation.id}`,
                      { name: name.trim() },
                      "PATCH",
                    ),
                  "Group renamed",
                )
              }
            >
              Rename
            </Button>
          </div>
        )}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-sm font-semibold">Members</p>
            {admin && (
              <Button size="sm" variant="outline" onClick={() => setAdding((v) => !v)}>
                {adding ? "Close" : "Add members"}
              </Button>
            )}
          </div>
          {adding && (
            <div className="mb-3 rounded-lg border border-border p-2">
              {!contacts && <p className="text-sm text-muted-foreground">Loading…</p>}
              <ul className="max-h-48 overflow-y-auto">
                {contacts
                  ?.filter((p) => !inGroup.has(p.id))
                  .map((p) => (
                    <li key={p.id}>
                      <label className="flex cursor-pointer items-center gap-3 px-2 py-1.5 hover:bg-muted/50">
                        <input
                          type="checkbox"
                          checked={picked.has(p.id)}
                          onChange={(e) =>
                            setPicked((s) => {
                              const next = new Set(s);
                              if (e.target.checked) next.add(p.id);
                              else next.delete(p.id);
                              return next;
                            })
                          }
                        />
                        <PersonRow person={p} />
                      </label>
                    </li>
                  ))}
              </ul>
              <Button
                size="sm"
                className="mt-2"
                disabled={picked.size === 0}
                onClick={() =>
                  void run(
                    () =>
                      mutate(`/chat/conversations/${conversation.id}/members`, {
                        user_ids: [...picked],
                      }),
                    "Members added",
                  ).then(() => {
                    setPicked(new Set());
                    setAdding(false);
                  })
                }
              >
                Add {picked.size || ""} to the group
              </Button>
            </div>
          )}
          <ul className="divide-y divide-border rounded-lg border border-border">
            {conversation.participants.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <PersonRow
                  person={p}
                  extra={
                    <span className="flex items-center gap-1.5">
                      {p.is_admin && <Pill tone="info">Admin</Pill>}
                      {admin && p.id !== user.id && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void run(
                                () =>
                                  mutate(
                                    `/chat/conversations/${conversation.id}/admins/${p.id}`,
                                    { admin: !p.is_admin },
                                    "PUT",
                                  ),
                                p.is_admin ? "Admin removed" : "Made admin",
                              )
                            }
                          >
                            {p.is_admin ? "Remove admin" : "Make admin"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void run(
                                () =>
                                  mutate(
                                    `/chat/conversations/${conversation.id}/members/${p.id}`,
                                    undefined,
                                    "DELETE",
                                  ),
                                "Member removed",
                              )
                            }
                          >
                            Remove
                          </Button>
                        </>
                      )}
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        </div>
        <ConfirmButton
          variant="outline"
          tone="danger"
          title="Leave this group?"
          description="You stop receiving its messages and can no longer read it. An admin can add you again."
          confirmLabel="Leave group"
          success="You left the group"
          onConfirm={() =>
            mutate(`/chat/conversations/${conversation.id}/members/${user.id}`, undefined, "DELETE")
          }
          onDone={() => {
            onClose();
            onLeft();
          }}
        >
          Leave group
        </ConfirmButton>
      </div>
    </Modal>
  );
}

export function ChatSettings() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ enabled: boolean }>("/chat/settings")
      .then((v) => setEnabled(v.enabled))
      .catch((e: Error) => setError(e.message));
  }, []);
  return (
    <section className="rounded-xl border bg-card p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Chat availability</h1>
        {enabled !== null && (
          <Pill tone={enabled ? "success" : "muted"}>{enabled ? "Chat is on" : "Chat is off"}</Pill>
        )}
      </div>
      <p className="my-4 text-muted-foreground">
        Enable or disable messaging for students, coordinators, host supervisors and deans.
        Administrators cannot read conversations. Changes are audit logged.
      </p>
      {error && <p role="alert">{error}</p>}
      {enabled === null ? (
        <p>Loading settings…</p>
      ) : (
        <ConfirmButton
          variant="primary"
          tone={enabled ? "danger" : "primary"}
          title={enabled ? "Disable chat for everyone?" : "Enable chat for everyone?"}
          description={
            enabled
              ? "Students, coordinators and supervisors will no longer be able to send or read messages. Existing messages are kept and chat can be turned back on at any time."
              : "Students, coordinators and assigned supervisors can send and read messages again in their current conversations."
          }
          confirmLabel={enabled ? "Disable chat" : "Enable chat"}
          success={enabled ? "Chat disabled" : "Chat enabled"}
          onConfirm={async () => {
            const v = await mutate<{ enabled: boolean }>(
              "/chat/settings",
              { enabled: !enabled },
              "PUT",
            );
            setEnabled(v.enabled);
          }}
        >
          {enabled ? "Disable chat" : "Enable chat"}
        </ConfirmButton>
      )}
    </section>
  );
}
