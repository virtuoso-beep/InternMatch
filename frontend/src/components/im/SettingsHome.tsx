import {
  BookOpen,
  CalendarRange,
  ChartSpline,
  ChevronRight,
  DatabaseBackup,
  MessageSquare,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  type LucideIcon,
} from "lucide-react";
import { SETTINGS_PAGES } from "./ShellChrome";
import { AppLink } from "./ds";
import { PageHeader } from "./ui";

const ICONS: Record<string, LucideIcon> = {
  "monitoring-settings": SlidersHorizontal,
  programs: BookOpen,
  terms: CalendarRange,
  users: UserCog,
  roles: ShieldCheck,
  "ai-model": ChartSpline,
  "chat-settings": MessageSquare,
  backup: DatabaseBackup,
};

/** Coordinator: every settings page in one place. */
export function SettingsHome() {
  return (
    <>
      <PageHeader title="Settings" subtitle="Choose what you want to change." />
      <ul className="grid gap-4 md:grid-cols-2">
        {SETTINGS_PAGES.map((page) => {
          const Icon = ICONS[page.section] ?? Settings;
          return (
            <li key={page.section}>
              <AppLink
                to={page.to}
                className="flex h-full items-center gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:bg-muted"
              >
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
                  <Icon size={21} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{page.label}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{page.about}</span>
                </span>
                <ChevronRight size={18} aria-hidden="true" className="text-muted-foreground" />
              </AppLink>
            </li>
          );
        })}
      </ul>
    </>
  );
}
