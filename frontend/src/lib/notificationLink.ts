import { mutate } from "@/lib/api";

/**
 * Where a notification takes you when you click it: the page it is about, for your role. Chat messages open the
 * conversation; a notification that names its own page (`url`) goes there; otherwise the subject is read from the
 * title and text (requirements, evaluations, the internship, agreements, recommendations, hours…).
 */
type Data = { title: string; body: string; conversation_id?: number; url?: string };

const RULES: { match: RegExp; pages: Partial<Record<string, string>> }[] = [
  {
    match: /requirement|document|submission|endorsement letter|resubmit|returned/i,
    pages: { student: "requirements", coordinator: "requirements", admin: "students" },
  },
  {
    match: /evaluation|rubric|rating/i,
    pages: {
      student: "internship",
      supervisor: "evaluations",
      coordinator: "evaluations",
      dean: "performance",
    },
  },
  {
    match: /agreement|moa\b|memorandum/i,
    pages: { coordinator: "moa", supervisor: "moa", admin: "moa", dean: "hosts" },
  },
  {
    match: /recommendation|suggested compan/i,
    pages: { student: "recommendations", coordinator: "recommendations" },
  },
  {
    match: /time log|hours|attendance|journal|weekly report|accomplishment/i,
    pages: { student: "internship", supervisor: "attendance", coordinator: "progress" },
  },
  {
    match: /placement|deploy|internship|extended|approved|approval|proposal|company|assigned/i,
    pages: {
      student: "internship",
      supervisor: "interns",
      coordinator: "approvals",
      dean: "performance",
    },
  },
  {
    match: /opportunit/i,
    pages: {
      student: "opportunities",
      coordinator: "opportunities",
      supervisor: "opportunities",
      admin: "opportunities",
    },
  },
  {
    match: /account|password|activation|profile|privacy/i,
    pages: {
      student: "profile",
      coordinator: "profile",
      supervisor: "profile",
      dean: "profile",
      admin: "profile",
    },
  },
];

export function notificationLink(role: string, data: Data): string | null {
  if (data.conversation_id && ["student", "coordinator", "supervisor"].includes(role))
    return `/${role}/inbox?conversation=${data.conversation_id}`;
  if (data.url && data.url.startsWith("/")) return data.url;
  const text = `${data.title} ${data.body}`;
  for (const rule of RULES) {
    const page = rule.pages[role];
    if (page && rule.match.test(text)) return `/${role}/${page}`;
  }
  return null;
}

/** Opening a notification marks it read, then goes to the page it is about. */
export async function openNotification(
  role: string,
  item: {
    id: string;
    read_at: string | null;
    data: { title: string; body: string; conversation_id?: number; url?: string };
  },
) {
  const link = notificationLink(role, item.data);
  if (!item.read_at) {
    try {
      await mutate(`/notifications/${item.id}/read`, undefined, "PATCH");
      window.dispatchEvent(new Event("internmatch:notifications-changed"));
    } catch {
      // Still open the page; it can be marked read later.
    }
  }
  if (link) window.location.assign(link);
}
