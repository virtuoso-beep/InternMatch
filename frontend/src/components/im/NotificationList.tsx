import { Select } from "./Select";
import { useEffect, useState } from "react";
import {
  Bell,
  Briefcase,
  Check,
  ClipboardList,
  FileCheck2,
  MessageSquare,
  Sparkles,
  Star,
  UserRound,
} from "lucide-react";
import { api, mutate } from "@/lib/api";
import { Button, Card, cx, FilterTabs, ListPager, ListToolbar, PageHeader } from "./ui";
import { selectClass } from "./formUtils";
import { useSessionUser } from "./SessionGuard";
import { notificationLink, openNotification } from "@/lib/notificationLink";

export type NotificationPage = {
  data: {
    id: string;
    data: { title: string; body: string; conversation_id?: number; url?: string };
    created_at: string;
    read_at: string | null;
  }[];
  unread_count: number;
  last_page: number;
  counts?: { all: number; unread: number; read: number };
};

function timeAgo(dateString: string) {
  const seconds = Math.floor((Date.now() - new Date(dateString).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateString).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function dayGroup(value: string) {
  const d = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return "Earlier";
}

/** What a notification is about, from its link and title: icon, colour and a short label. */
function kindOf(data: { title: string; conversation_id?: number }) {
  const t = data.title.toLowerCase();
  if (data.conversation_id || /message|chat/.test(t))
    return { icon: MessageSquare, tone: "bg-info-soft text-info", label: "Message" };
  if (/requirement|document|submission|endorsement|letter/.test(t))
    return { icon: FileCheck2, tone: "bg-warn-soft text-warn", label: "Requirements" };
  if (/placement|placed|deploy|proposal|slot/.test(t))
    return { icon: Briefcase, tone: "bg-success-soft text-success", label: "Placement" };
  if (/evaluation|rating|score/.test(t))
    return { icon: Star, tone: "bg-brand-soft text-brand", label: "Evaluation" };
  if (/recommend|match/.test(t))
    return { icon: Sparkles, tone: "bg-brand-soft text-brand", label: "Recommendations" };
  if (/account|password|activation|sign/.test(t))
    return { icon: UserRound, tone: "bg-muted text-muted-foreground", label: "Account" };
  return { icon: ClipboardList, tone: "bg-muted text-muted-foreground", label: "Update" };
}

export function NotificationList() {
  const user = useSessionUser();
  const [result, setResult] = useState<NotificationPage | null>(null);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("All");
  const [markingAll, setMarkingAll] = useState(false);
  const [marking, setMarking] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [notice, setNotice] = useState("");

  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    setError("");
    // Keep what is on screen until the new results arrive, so nothing jumps.
    const params = new URLSearchParams({ page: String(page), status: filter.toLowerCase() });
    if (term) params.set("search", term);
    if (category) params.set("type", category);
    api<NotificationPage>(`/notifications?${params}`)
      .then((value) => {
        if (active) setResult(value);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [page, revision, filter, term, category]);

  // The server applied the tab, search and type to the whole inbox.
  const visible = result?.data ?? [];

  async function markAllRead() {
    if (!result || markingAll) return;
    if (result.unread_count === 0) return;
    setMarkingAll(true);
    try {
      await mutate("/notifications/read-all", undefined, "PATCH");
      setNotice("All notifications marked as read.");
      setPage(1);
      window.dispatchEvent(new Event("internmatch:notifications-changed"));
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to mark notifications.");
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle="Keep track of internship updates, requirements and conversations."
        action={
          <>
            {result && result.unread_count > 0 && (
              <Button variant="outline" disabled={markingAll || !!marking} onClick={markAllRead}>
                {markingAll ? "Marking…" : `Mark all as read (${result.unread_count})`}
              </Button>
            )}
          </>
        }
      />
      <ListToolbar
        tabs={
          <FilterTabs
            label="Read status"
            value={filter}
            onChange={(value) => {
              setFilter(value);
              setPage(1);
            }}
            options={[
              ["All", "All", result?.counts?.all],
              ["Unread", "Unread", result?.counts?.unread ?? result?.unread_count ?? 0],
              ["Read", "Read", result?.counts?.read ?? 0],
            ]}
          />
        }
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Find a title or message",
        }}
      >
        <Select
          aria-label="Notification type"
          className={selectClass}
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All types</option>
          <option value="messages">Conversations</option>
          <option value="events">System updates</option>
        </Select>
      </ListToolbar>
      {notice && (
        <p role="status" className="mb-3 text-sm text-success">
          {notice}
        </p>
      )}
      {result && (
        <p className="mb-3 text-xs text-muted-foreground">
          Showing {visible.length} of {result.data.length} updates on page {page}.
        </p>
      )}
      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-brand-soft p-4 text-sm text-brand">
          {error}
          <button className="ml-3 underline" onClick={() => setRevision((value) => value + 1)}>
            Try again
          </button>
        </p>
      )}
      {!result && !error && <p role="status">Loading notifications…</p>}
      {result?.data.length === 0 && (
        <Card className="py-16 text-center">
          <Bell
            size={44}
            strokeWidth={1.5}
            className="mx-auto mb-4 text-muted-foreground/60"
            aria-hidden="true"
          />
          <p className="text-lg font-semibold">
            {filter === "All" ? "No notifications yet" : `No ${filter.toLowerCase()} notifications`}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            System events and updates will appear here.
          </p>
        </Card>
      )}
      {result && result.data.length > 0 && visible.length === 0 && (
        <Card className="py-10 text-center">
          <p className="text-sm text-muted-foreground">
            No notifications match your search and type on this page.
          </p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => {
              setSearch("");
              setCategory("");
            }}
          >
            Reset search and type
          </Button>
        </Card>
      )}
      {visible.length > 0 && (
        <Card className="overflow-hidden p-0">
          {visible.map((item, index) => {
            const day = dayGroup(item.created_at);
            const header = index === 0 || dayGroup(visible[index - 1]!.created_at) !== day;
            const kind = kindOf(item.data);
            const Icon = kind.icon;
            const link = notificationLink(user.role, item.data);
            return (
              <div key={item.id}>
                {header && (
                  <p className="border-b border-border bg-muted/40 px-4 py-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                    {day}
                  </p>
                )}
                <div
                  role={link ? "button" : undefined}
                  tabIndex={link ? 0 : undefined}
                  onClick={() => link && void openNotification(user.role, item)}
                  onKeyDown={(e) => {
                    if (link && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      void openNotification(user.role, item);
                    }
                  }}
                  className={cx(
                    "group flex items-start gap-3 border-b border-border px-4 py-3 last:border-b-0",
                    link && "cursor-pointer hover:bg-muted/40",
                    !item.read_at && "bg-brand-soft/25",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cx(
                      "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full",
                      kind.tone,
                    )}
                  >
                    <Icon size={17} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <p
                        className={cx(
                          "text-sm break-words",
                          !item.read_at ? "font-semibold" : "font-medium",
                        )}
                      >
                        {item.data.title}
                      </p>
                      <span className="flex shrink-0 items-center gap-2">
                        <span
                          className="text-xs text-muted-foreground"
                          title={new Date(item.created_at).toLocaleString("en-PH", {
                            timeZone: "Asia/Manila",
                          })}
                        >
                          {timeAgo(item.created_at)}
                        </span>
                        {!item.read_at && (
                          <span className="size-2 rounded-full bg-info" aria-label="Unread" />
                        )}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-sm break-words text-muted-foreground">
                      {item.data.body}
                    </p>
                    <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{kind.label}</span>
                      {link && <span className="font-medium text-brand">· Click to open</span>}
                    </p>
                  </div>
                  {!item.read_at && (
                    <button
                      type="button"
                      title="Mark as read"
                      aria-label={`Mark "${item.data.title}" as read`}
                      disabled={!!marking || markingAll}
                      onClick={async (e) => {
                        e.stopPropagation();
                        setMarking(item.id);
                        try {
                          await mutate(`/notifications/${item.id}/read`, undefined, "PATCH");
                          window.dispatchEvent(new Event("internmatch:notifications-changed"));
                          setRevision((value) => value + 1);
                        } catch (cause) {
                          setError(
                            cause instanceof Error
                              ? cause.message
                              : "Unable to mark notification read.",
                          );
                        } finally {
                          setMarking(null);
                        }
                      }}
                      className="mt-0.5 rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <Check size={15} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </Card>
      )}
      {result && (
        <ListPager page={page} lastPage={result.last_page} noun="notifications" onPage={setPage} />
      )}
    </>
  );
}
