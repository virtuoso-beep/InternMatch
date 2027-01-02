import {
  isValidElement,
  useContext,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { usePhone } from "@/lib/smallScreen";
import { ScreenPaging } from "./screenPaging";
import { useFitRows } from "./useFitRows";
import { useSemesterSpot, useSimpleLook } from "./look";
import {
  LoaderCircle,
  Clock,
  FileX2,
  ChevronDown,
  CalendarDays,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { FormError } from "./formUtils";
import { api } from "@/lib/api";
import { statusTone as sharedStatusTone, type Tone as SharedTone } from "@/lib/status";

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export function downloadText(filename: string, content: string, type = "text/plain") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function PageHeader({
  title,
  subtitle,
  action,
  aside,
  headingLevel = 1,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  /** Under the subtitle, on the left: the current semester (or the History term dropdown). */
  aside?: ReactNode;
  headingLevel?: 1 | 2;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const simple = useSimpleLook();
  const spot = useSemesterSpot();
  const semester = headingLevel === 1 ? spot : null;
  const heading = (
    <div className="max-w-3xl min-w-0">
      <Heading
        className={cx(
          "tracking-tight text-foreground",
          simple && headingLevel === 1 ? "text-[1.75rem] leading-9 font-bold" : "font-semibold",
          headingLevel === 1 ? !simple && "text-2xl" : "text-lg",
        )}
      >
        {title}
      </Heading>
      {subtitle && (
        <p
          className={cx(
            "leading-relaxed text-muted-foreground",
            simple ? "mt-0.5 text-[0.9375rem]" : "mt-1.5 text-sm",
          )}
        >
          {subtitle}
        </p>
      )}
    </div>
  );
  // With a semester (or batch) to show: title on top, then ONE row with the semester on the left and the
  // buttons on the right, centred on the same line.
  if (aside && !simple) {
    return (
      <div className="mb-6 space-y-3">
        {heading}
        {/* Same line from tablet width up: the semester keeps its size, only the buttons wrap (on the right). */}
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between md:gap-6">
          <div className="flex min-h-10 shrink-0 items-center">{aside}</div>
          {action && (
            <div className="flex min-w-0 flex-wrap items-center gap-2 md:justify-end">{action}</div>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      {simple && aside ? (
        <div className="min-w-0 space-y-2">
          {heading}
          <div className="empty:hidden">{aside}</div>
        </div>
      ) : (
        heading
      )}
      {(action || semester) && (
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 empty:hidden max-sm:w-full">
          {action}
          {semester}
        </div>
      )}
    </div>
  );
}

/** A short message above a list: yellow for "keep in mind", red for something missing. */
export function Notice({
  tone = "warn",
  children,
  action,
}: {
  tone?: "warn" | "problem";
  children: ReactNode;
  /** A button at the end of the line. */
  action?: ReactNode;
}) {
  const Icon = tone === "warn" ? Clock : FileX2;
  return (
    <div
      className={cx(
        "mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-current/20 px-5 py-3 text-[0.9375rem]",
        tone === "warn"
          ? "bg-warn-soft text-warn"
          : "bg-[var(--problem-soft)] text-[var(--problem)]",
      )}
    >
      <Icon size={19} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
      <p className="min-w-0 flex-1">{children}</p>
      {action}
    </div>
  );
}

export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string | undefined;
}) {
  return (
    <div
      data-card
      className={cx(
        "min-w-0 rounded-xl border border-border bg-card p-5 text-card-foreground shadow-xs",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function CardTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div data-card-title className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold text-foreground">{children}</h2>
      {right}
    </div>
  );
}

/** Badge colours by tone (the system's existing status colours). */
const toneMap = {
  brand: "bg-brand-solid text-brand-solid-foreground",
  success: "bg-success-soft text-success",
  warn: "bg-warn-soft text-warn",
  danger: "bg-brand-solid text-brand-solid-foreground",
  info: "bg-info-soft text-info",
  muted: "bg-muted text-muted-foreground",
} as const;

const dotMap = {
  brand: "bg-brand",
  success: "bg-success",
  warn: "bg-warn",
  danger: "bg-brand-solid-foreground",
  info: "bg-info",
  muted: "bg-muted-foreground/40",
} as const;

export type Tone = SharedTone;

/** The coordinator's labels: soft green for done, yellow for waiting, red for missing. */
const softTone = {
  ...toneMap,
  brand: "bg-[var(--problem-soft)] text-[var(--problem)]",
  danger: "bg-[var(--problem-soft)] text-[var(--problem)]",
} as const;

/** "under_review" -> "Under review". For machine status codes shown to people. */
export function formatStatus(value: string): string {
  const text = value.replaceAll("_", " ").trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

const STATUS_CODE = /^[a-z]+(?:[_ ][a-z]+)*$/;

/** Status badge. The dot repeats the colour so status is never shown by colour alone without text. */
export function Pill({ children, tone = "muted" }: { children: ReactNode; tone?: Tone }) {
  const simple = useSimpleLook();
  // Plain lowercase status codes ("active", "under_review") read as labels; other content is untouched.
  const content =
    typeof children === "string" && STATUS_CODE.test(children) ? formatStatus(children) : children;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap",
        simple ? cx("px-3 py-1", softTone[tone]) : toneMap[tone],
      )}
    >
      {tone !== "brand" && !simple && (
        <span aria-hidden="true" className={cx("size-1.5 rounded-full", dotMap[tone])} />
      )}
      {content}
    </span>
  );
}

/** Status -> tone. One mapping for badges and charts; see lib/status.ts. */
export function statusTone(status: string): Tone {
  return sharedStatusTone(status);
}

/** Raw cosine similarity to two decimals (spec §8): never a "% match", no strength labels. */
export function formatSimilarity(score: number | string | null | undefined): string {
  const value = Number(score);
  return score === null || score === undefined || Number.isNaN(value) ? "—" : value.toFixed(2);
}

export function StatCard({ label, value, tone }: { label: string; value: string; tone?: Tone }) {
  const color =
    tone === "success"
      ? "text-success"
      : tone === "warn"
        ? "text-warn"
        : tone === "danger"
          ? "text-brand"
          : tone === "brand"
            ? "text-brand"
            : "text-foreground";
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cx("mt-1 text-3xl font-semibold tracking-tight tabular-nums", color)}>
        {value}
      </p>
    </Card>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>;
}

export function Button({
  children,
  variant = "primary",
  size = "md",
  onClick,
  type = "button",
  form,
  disabled = false,
  className,
  title,
  autoFocus = false,
  "aria-label": ariaLabel,
  "aria-pressed": ariaPressed,
  ...rest
}: {
  children: ReactNode;
  variant?: "primary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md";
  onClick?: () => void;
  type?: "button" | "submit";
  /** Id of a form outside the button (e.g. a modal footer submitting the modal's form). */
  form?: string;
  disabled?: boolean;
  className?: string;
  title?: string;
  /** Marks the control the modal focuses first. */
  autoFocus?: boolean;
  "aria-label"?: string;
  /** For a button that stays chosen, such as an answer. */
  "aria-pressed"?: boolean;
  /** For a button that opens a menu or a panel. */
  "aria-expanded"?: boolean;
  "data-discard-keep"?: boolean;
}) {
  const simple = useSimpleLook();
  const styles = {
    primary: "bg-brand-solid text-brand-solid-foreground shadow-xs hover:opacity-90",
    outline: "border border-input bg-card text-foreground shadow-xs hover:bg-muted",
    ghost: "text-brand hover:bg-brand-soft",
    danger: "bg-destructive text-destructive-foreground shadow-xs hover:opacity-90",
  }[variant];
  return (
    <button
      type={type}
      form={form}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      aria-expanded={rest["aria-expanded"]}
      {...(autoFocus ? { "data-autofocus": "" } : {})}
      {...(rest["data-discard-keep"] ? { "data-discard-keep": "" } : {})}
      className={cx(
        // relative: keeps any sr-only text positioned inside the button (no page-wide overflow in scrolled tables)
        "relative inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:shrink-0",
        size === "sm"
          ? simple
            ? "h-9 px-3.5 text-[0.8125rem]"
            : "h-8 px-3 text-xs"
          : simple
            ? "min-h-11 px-5 py-2 text-sm"
            : "min-h-10 px-4 py-2 text-sm",
        styles,
        className,
      )}
    >
      {children}
    </button>
  );
}

export type ModalSize = "sm" | "md" | "lg" | "record" | "xl";
/** What a record window (one person, with tabs) shows in its header besides the name. */
export type ModalHeaderParts = {
  lead?: ReactNode;
  aside?: ReactNode;
  tabs?: ReactNode;
  /** The body has no padding, and from 768 px up its parts scroll by themselves. */
  flush?: boolean;
};
/**
 * Small 400 px (confirmations), medium 560 px (forms), large 880 px (details), record 1000 px (one person, with
 * tabs; its height stays the same on every tab), extra large 1200 px (document review).
 */
const MODAL_WIDTH: Record<ModalSize, string> = {
  sm: "sm:max-w-[25rem]",
  md: "sm:max-w-[35rem]",
  lg: "sm:max-w-[55rem]",
  record: "sm:max-w-[62.5rem]",
  xl: "sm:max-w-[75rem]",
};
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * The one modal for the whole app (docs/DESIGN_SYSTEM.md, "Modals").
 * - Header (title, optional description, close button) and footer stay fixed; only the body scrolls.
 * - Centred with a dimmed backdrop from 640 px up; below that it is a full-screen sheet.
 * - Focus moves in when it opens, stays inside while it is open, and returns to the opener on close.
 * - Esc and the close button ask "Discard changes?" first when `isDirty` reports edits.
 * - The backdrop closes only simple view and confirmation modals (`closeOnBackdrop`), never forms.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  dismissible = true,
  closeOnBackdrop = false,
  isDirty,
  header,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string | undefined;
  children: ReactNode;
  footer?: ReactNode;
  size?: ModalSize;
  /** False while an action is running: Esc, the backdrop and the close button are ignored. */
  dismissible?: boolean;
  closeOnBackdrop?: boolean;
  /** Returns true when the user has unsaved edits. */
  isDirty?: () => boolean;
  header?: ModalHeaderParts | undefined;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const discardId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [discarding, setDiscarding] = useState(false);
  const latest = useRef({ onClose, isDirty, dismissible });
  latest.current = { onClose, isDirty, dismissible };
  const requestClose = useCallback(() => {
    const { onClose: close, isDirty: dirty, dismissible: allowed } = latest.current;
    if (!allowed) return;
    if (dirty?.()) setDiscarding(true);
    else close();
  }, []);

  useEffect(() => {
    if (!open) {
      setDiscarding(false);
      return;
    }
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => {
      const root = panel.current;
      if (!root) return;
      const target =
        root.querySelector<HTMLElement>("[data-autofocus]") ??
        root.querySelector<HTMLElement>(
          '[data-modal-body] input:not([type="hidden"]):not([disabled]),[data-modal-body] select:not([disabled]),[data-modal-body] textarea:not([disabled])',
        ) ??
        root;
      target.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!discarding) return;
    panel.current?.querySelector<HTMLElement>("[data-discard-keep]")?.focus();
  }, [discarding]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const root = panel.current;
      if (!root) return;
      // When a window opens on top of another, keys belong to the top one only.
      const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (open[open.length - 1] !== root) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (discarding) setDiscarding(false);
        else requestClose();
        return;
      }
      if (event.key !== "Tab") return;
      const scope = discarding ? root.querySelector<HTMLElement>("[data-discard]") : root;
      const items = Array.from(scope?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (!active || !scope?.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, discarding, requestClose]);

  if (!open) return null;
  const closeButton = (
    <button
      type="button"
      onClick={requestClose}
      disabled={!dismissible}
      aria-label="Close"
      title="Close"
      className="-mr-1 shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
    >
      <X size={18} aria-hidden="true" />
    </button>
  );
  // Rendered into <body> so a modal never nests inside a page <form>, <details> or overflow container.
  const host = typeof document === "undefined" ? null : document.body;
  const content = (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-foreground/30 dark:bg-background/75 animate-in fade-in-0 duration-150 sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && closeOnBackdrop) requestClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cx(
          "relative flex h-dvh w-full flex-col overflow-hidden bg-popover text-popover-foreground shadow-lg outline-none animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none sm:max-h-[calc(100dvh-2rem)] sm:border sm:border-border",
          size === "record" ? "sm:h-[40rem] sm:rounded-2xl" : "sm:h-auto sm:rounded-xl",
          MODAL_WIDTH[size],
        )}
      >
        {header ? (
          <div className="shrink-0 border-b border-border px-7 pt-5 max-sm:px-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              {header.lead}
              <div className="min-w-0 flex-1">
                <h2
                  id={titleId}
                  className="text-[1.375rem] leading-tight font-semibold break-words"
                >
                  {title}
                </h2>
                {description && (
                  <p id={descriptionId} className="mt-0.5 text-[0.9375rem] text-muted-foreground">
                    {description}
                  </p>
                )}
              </div>
              {header.aside && (
                <div className="max-sm:order-last max-sm:w-full">{header.aside}</div>
              )}
              {closeButton}
            </div>
            {header.tabs}
          </div>
        ) : (
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold break-words">
                {title}
              </h2>
              {description && (
                <p id={descriptionId} className="mt-1 text-sm text-muted-foreground">
                  {description}
                </p>
              )}
            </div>
            {closeButton}
          </div>
        )}
        <div
          data-modal-body
          className={cx(
            "min-h-0 flex-1 overflow-y-auto",
            size === "record" ? "bg-muted/50" : "px-5 py-4",
            size === "record" && (header?.flush ? "md:overflow-hidden" : "px-7 py-5 max-sm:px-4"),
          )}
        >
          {children}
        </div>
        {footer && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:[&>button]:flex-1">
            {footer}
          </div>
        )}
        {discarding && (
          <div
            data-discard
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={discardId}
            className="absolute inset-0 z-10 flex items-center justify-center bg-popover/80 p-4"
          >
            <div className="w-full max-w-[340px] rounded-xl border border-border bg-popover p-5 shadow-lg">
              <h3 id={discardId} className="text-base font-semibold">
                Discard changes?
              </h3>
              <p className="mt-1.5 text-sm text-muted-foreground">
                You have unsaved changes. If you close now, they will be lost.
              </p>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={() => setDiscarding(false)} data-discard-keep>
                  Keep editing
                </Button>
                <Button variant="danger" onClick={onClose}>
                  Discard changes
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
  return host ? createPortal(content, host) : content;
}

/** Read-only modal (details, history): a Close button in the footer; the backdrop also closes it. */
export function ViewModal({
  open,
  onClose,
  title,
  description,
  size = "md",
  actions,
  header,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string | undefined;
  size?: ModalSize;
  actions?: ReactNode;
  header?: ModalHeaderParts | undefined;
  children: ReactNode;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size={size}
      closeOnBackdrop
      header={header}
      footer={actions ? <>{actions}</> : undefined}
    >
      {children}
    </Modal>
  );
}

/**
 * Confirmation for destructive or irreversible actions. Name the item in `description`
 * (for example: "Remove Bank Reconciliation from your competencies? This cannot be undone.").
 * A server error keeps the dialog open and is shown inside it.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  tone = "danger",
  busy = false,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  error?: string | undefined;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      dismissible={!busy}
      closeOnBackdrop
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={busy} autoFocus>
            Cancel
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "Working…" : confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
      {error && (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-brand/20 bg-brand-soft px-3 py-2 text-sm text-brand"
        >
          {error}
        </p>
      )}
    </Modal>
  );
}

/** Label above the control, required marker, optional helper text. Errors are shown under the control. */
export function FormField({
  label,
  required = false,
  helper,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  helper?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1.5 block text-sm font-medium text-foreground">
        {label}
        {required && (
          <span aria-hidden="true" className="text-brand">
            {" "}
            *
          </span>
        )}
      </span>
      {children}
      {helper && <span className="mt-1 block text-xs text-muted-foreground">{helper}</span>}
    </label>
  );
}

/** Small section heading inside a form. */
export function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="min-w-0 space-y-3 border-0 p-0">
      <legend className="mb-1 text-sm font-semibold text-foreground">{title}</legend>
      {description && <p className="-mt-1 text-xs text-muted-foreground">{description}</p>}
      {children}
    </fieldset>
  );
}

/** One column on phones; two columns from 640 px up. Use only for short fields. */
export function FormGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
}

function snapshotForm(form: HTMLFormElement | null): string {
  if (!form) return "";
  return Array.from(form.elements)
    .map((el, i) => {
      const control = el as HTMLInputElement;
      if (!("value" in control) || control.type === "button" || control.type === "submit")
        return "";
      return `${i}:${control.type}:${control.type === "checkbox" || control.type === "radio" ? control.checked : control.value}`;
    })
    .join("|");
}

/**
 * Form in a modal. Pass the same `onSubmit` the form used before; keep browser validation.
 * - Submit shows `busyLabel` and is disabled while saving, so a double click cannot submit twice.
 * - `error` (from `toFormError`) puts each Laravel field error under its control (matched by the
 *   control's `name`, or `data-field` on a group) and focuses the first invalid one; messages that
 *   match no control appear in a short summary at the top. The modal stays open and keeps the input.
 * - Closing a form with edits asks "Discard changes?" first.
 */
export function FormModal({
  open,
  onClose,
  title,
  description,
  size = "md",
  submitLabel = "Save",
  busyLabel = "Saving…",
  busy = false,
  submitDisabled = false,
  tone = "primary",
  confirmDiscard = true,
  onSubmit,
  error,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string | undefined;
  size?: ModalSize;
  submitLabel?: string;
  busyLabel?: string;
  busy?: boolean;
  submitDisabled?: boolean;
  tone?: "primary" | "danger";
  /** False: the X, Esc and Cancel close the window at once, without "Discard changes?". */
  confirmDiscard?: boolean;
  onSubmit: () => void | Promise<void>;
  error?: FormError | null | undefined;
  children: ReactNode;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const baseline = useRef("");
  const [unmatched, setUnmatched] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      baseline.current = snapshotForm(form.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useLayoutEffect(() => {
    const root = form.current;
    if (!root) return;
    const injected: HTMLElement[] = [];
    const flagged: Element[] = [];
    const rest: string[] = [];
    const fields = error?.fields ?? {};
    for (const [key, messages] of Object.entries(fields)) {
      const lookup = (k: string) =>
        root.querySelector<HTMLElement>(
          `[name="${CSS.escape(k)}"],[data-field="${CSS.escape(k)}"]`,
        );
      const target = lookup(key) ?? lookup(key.replace(/\.\d+(\.[^.]+)?$/, ""));
      if (!target || !messages[0]) {
        rest.push(...messages);
        continue;
      }
      const note = document.createElement("p");
      note.id = `${formId}-${key.replace(/\W/g, "-")}`;
      note.setAttribute("role", "alert");
      note.setAttribute("data-field-error", key);
      note.className = "mt-1 block text-sm text-brand";
      note.textContent = messages[0];
      target.insertAdjacentElement("afterend", note);
      target.setAttribute("aria-invalid", "true");
      target.setAttribute("aria-describedby", note.id);
      injected.push(note);
      flagged.push(target);
    }
    setUnmatched(rest);
    const first = flagged[0] as HTMLElement | undefined;
    first?.focus?.();
    const clear = (event: Event) => {
      const el = event.target as HTMLElement;
      if (el.getAttribute?.("aria-invalid") !== "true") return;
      el.removeAttribute("aria-invalid");
      el.removeAttribute("aria-describedby");
      injected
        .find((n) => n.id === `${formId}-${(el.getAttribute("name") ?? "").replace(/\W/g, "-")}`)
        ?.remove();
    };
    root.addEventListener("input", clear);
    root.addEventListener("change", clear);
    return () => {
      root.removeEventListener("input", clear);
      root.removeEventListener("change", clear);
      injected.forEach((n) => n.remove());
      flagged.forEach((el) => {
        el.removeAttribute("aria-invalid");
        el.removeAttribute("aria-describedby");
      });
    };
  }, [error, formId]);

  const summary = error && Object.keys(error.fields).length === 0 ? [error.message] : unmatched;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size={size}
      dismissible={!busy}
      isDirty={() =>
        confirmDiscard && !!form.current && snapshotForm(form.current) !== baseline.current
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={tone === "danger" ? "danger" : "primary"}
            disabled={busy || submitDisabled}
          >
            {busy ? busyLabel : submitLabel}
          </Button>
        </>
      }
    >
      {summary.length > 0 && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-brand/20 bg-brand-soft px-3 py-2 text-sm text-brand"
        >
          {summary.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      <form
        id={formId}
        ref={form}
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void onSubmit();
        }}
      >
        {children}
      </form>
    </Modal>
  );
}

/**
 * The one filter bar for lists (Requirements, Recommendations, Pending Approvals, Internship Progress,
 * Accounts, Audit log): rounded tabs, each with the number of records it shows across the whole list
 * (never only the current page). Options are [value, label, count].
 */
export function FilterTabs({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<readonly [string, string, number | undefined]>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div
      className="im-hide-scrollbar inline-flex min-h-9 flex-wrap items-center gap-0.5 rounded-lg bg-muted p-0.5 max-md:max-w-full max-md:flex-nowrap max-md:overflow-x-auto"
      role="group"
      aria-label={label}
    >
      {options.map(([key, text, count], index) => {
        // A tab with nothing in it cannot be chosen (the first tab, usually "All", always can).
        const empty = count === 0 && value !== key && index > 0;
        // A long row of tabs shows only the ones that hold something.
        if (empty && options.length > 6) return null;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            disabled={empty}
            title={empty ? "Nothing here" : undefined}
            onClick={() => onChange(key)}
            className={cx(
              "rounded-md px-2.5 py-1 text-xs font-medium transition-colors max-md:min-h-9 max-md:shrink-0 max-md:px-3 max-md:whitespace-nowrap",
              value === key
                ? "bg-card text-foreground shadow-sm"
                : empty
                  ? "cursor-default text-muted-foreground/50"
                  : "text-muted-foreground hover:text-foreground",
            )}
          >
            {text}
            {count !== undefined && (
              <span className="ml-1 inline-block min-w-[2ch] text-left tabular-nums text-muted-foreground">
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Compact control height shared by the list toolbar's search box and dropdowns. */
export const toolbarControl =
  "h-9 rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-xs outline-none transition-colors placeholder:text-muted-foreground focus:border-brand focus:ring-2 focus:ring-brand/20";

/**
 * The one toolbar above every list: filter tabs and the search box on the first row, extra filters (dropdowns,
 * switches) on a second row. Compact, and the same on every list page.
 */
export function ListToolbar({
  tabs,
  search,
  children,
  filtered,
}: {
  tabs?: ReactNode;
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    label?: string;
  };
  children?: ReactNode;
  /** Name of a filter chosen among `children`, for the coordinator's Filter button. */
  filtered?: string | undefined;
}) {
  const simple = useSimpleLook();
  // Filters wait behind one button. It says so when a tab other than the first is chosen.
  const chosen =
    isValidElement<Parameters<typeof FilterTabs>[0]>(tabs) && tabs.type === FilterTabs
      ? tabs.props.options.find(([key], index) => index > 0 && key === tabs.props.value)?.[1]
      : undefined;
  const active = chosen ?? filtered;
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (simple && search)
    return (
      <div className="im-toolbar mb-4 space-y-3">
        <div className="relative flex items-center">
          <Search
            size={18}
            aria-hidden="true"
            className="pointer-events-none absolute left-4 text-muted-foreground"
          />
          <input
            type="search"
            aria-label={search.label ?? search.placeholder}
            placeholder={search.placeholder}
            className={cx(
              "h-12 w-full rounded-xl border border-input bg-card pl-11 text-[0.9375rem] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-brand focus:ring-2 focus:ring-brand/20",
              tabs || children ? "pr-28" : "pr-4",
            )}
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
          />
          {(tabs || children) && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panel}
              onClick={() => setOpen(!open)}
              className={cx(
                "absolute right-1.5 inline-flex h-9 max-w-[45%] items-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-muted",
                active || open ? "bg-card text-brand" : "bg-card text-muted-foreground",
              )}
            >
              <SlidersHorizontal size={16} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{active ?? "Filter"}</span>
            </button>
          )}
        </div>
        {(tabs || children) && (
          // Kept in place while closed: some filters have buttons that open their own window.
          <div id={panel} hidden={!open} className="space-y-2">
            {tabs}
            {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
          </div>
        )}
      </div>
    );
  return (
    <div className="im-toolbar mb-3 flex flex-wrap items-center gap-2">
      {tabs}
      {search && (
        <div className="relative min-w-[14rem] flex-1">
          <Search
            size={15}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            aria-label={search.label ?? search.placeholder}
            placeholder={search.placeholder}
            className={toolbarControl + " w-full pl-8"}
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
          />
        </div>
      )}
      {children && <div className="flex w-full flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/**
 * Current term or History: lists show the open semester by default; earlier semesters stay available under
 * History (nothing is deleted). Sends ?period=history to the server.
 */
export function PeriodTabs({
  value,
  onChange,
}: {
  value: "current" | "history";
  onChange: (value: "current" | "history") => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {value === "current" && <CurrentTerm />}
      <FilterTabs
        label="Semester"
        options={[
          ["current", "Current term", undefined],
          ["history", "History", undefined],
        ]}
        value={value}
        onChange={(next) => onChange(next as "current" | "history")}
      />
    </div>
  );
}

/** Which semester "current" means on this page, e.g. AY 2026–2027 · 1st Semester · Aug 10 – Dec 19, 2026. */
export function CurrentTerm() {
  const current = useCurrentTerm();
  if (!current) return null;
  return (
    <p className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      <CalendarDays size={14} aria-hidden="true" />
      <span className="font-medium text-foreground">{current.label}</span>
      {current.dates && <span>· {current.dates}</span>}
    </p>
  );
}

/** The current semester (the server's rule: the real open term that includes today), for page headers. */
function useCurrentTerm(): { label: string; dates: string } | null {
  const [term, setTerm] = useState<{ label: string; dates: string } | null>(null);
  useEffect(() => {
    let active = true;
    api<{
      data: { id: number; label: string; label_with_dates: string }[];
      current_id: number | null;
    }>("/batches")
      .then((result) => {
        const found = result.data.find((item) => item.id === result.current_id);
        if (!active || !found) return;
        const dates = found.label_with_dates
          .slice(found.label.length)
          .trim()
          .replace(/^·\s*|^\(|\)$/g, "");
        setTerm({ label: found.label, dates });
      })
      .catch(() => {
        // Without it the tabs still work; only the semester name is not shown.
      });
    return () => {
      active = false;
    };
  }, []);
  return term;
}

function MoreButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex h-11 items-center gap-2 rounded-full border bg-card px-5 text-sm font-medium shadow-sm active:bg-muted"
    >
      {busy ? (
        <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
      ) : (
        <ChevronDown size={16} aria-hidden="true" />
      )}
      {busy ? "Loading" : "Show more"}
    </button>
  );
}

/**
 * The end of a list on a phone: the next records load by themselves just before the reader gets there. A list with
 * something under it grows only when asked, so what follows can still be reached.
 */
function GrowingList({
  page,
  lastPage,
  total,
  perPage,
  noun,
  onPage,
}: {
  page: number;
  lastPage: number;
  total?: number | undefined;
  perPage?: number | undefined;
  noun: string;
  onPage: (page: number) => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(() => {});
  latest.current = () => {
    if (busy || page >= lastPage) return;
    setBusy(true);
    onPage(page + 1);
  };
  // The new records are there once the page has grown. If they do not come, the button is offered again.
  useEffect(() => {
    if (!busy) return;
    const content = end.current?.closest<HTMLElement>("[data-screen-content]");
    const timer = setTimeout(() => setBusy(false), content ? 8000 : 400);
    if (!content) return () => clearTimeout(timer);
    const before = content.offsetHeight;
    const observer = new ResizeObserver(() => {
      if (content.offsetHeight > before + 24) setBusy(false);
    });
    observer.observe(content);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [busy]);
  useEffect(() => {
    const mark = end.current;
    const view = mark?.closest<HTMLElement>("[data-screen]");
    if (!mark || !view || busy || page >= lastPage) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const content = mark.closest("[data-screen-content]")!.getBoundingClientRect();
        if (entry?.isIntersecting && content.bottom - mark.getBoundingClientRect().bottom < 320)
          latest.current();
      },
      { root: view, rootMargin: "0px 0px 500px 0px" },
    );
    observer.observe(mark);
    return () => observer.disconnect();
  }, [busy, page, lastPage]);
  if (lastPage <= 1) return null;
  return (
    <div ref={end} className="mt-4 flex flex-col items-center gap-3 text-sm text-muted-foreground">
      {page < lastPage && <MoreButton busy={busy} onClick={() => latest.current()} />}
      {total !== undefined && perPage && (
        <p role="status">
          {page < lastPage ? `${page * perPage} of ${total} ${noun}` : `All ${total} ${noun}`}
        </p>
      )}
    </div>
  );
}

/** How every pager in the system looks: what is shown on the left; Previous, page number and Next on the right. */
export function PagerRow({
  label,
  text = "",
  page,
  lastPage,
  onPage,
  className,
}: {
  label: string;
  text?: string;
  page: number;
  lastPage: number;
  onPage: (page: number) => void;
  className?: string;
}) {
  const phone = usePhone();
  if (phone)
    return page < lastPage ? (
      <div className={cx("flex justify-center", className)}>
        <MoreButton onClick={() => onPage(page + 1)} />
      </div>
    ) : null;
  return (
    <nav
      aria-label={label}
      className={cx(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm",
        className,
      )}
    >
      <p className="text-muted-foreground">{text}</p>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <span aria-live="polite" className="whitespace-nowrap tabular-nums">
          Page {page} of {lastPage}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={page >= lastPage}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </nav>
  );
}

/** The one pager for lists: "Showing 1-20 of 101 students", then Previous, page number, Next. */
export function ListPager({
  page,
  lastPage,
  total,
  perPage,
  noun,
  onPage,
  loose = false,
}: {
  page: number;
  lastPage: number;
  total?: number | undefined;
  perPage?: number | undefined;
  noun: string;
  onPage: (page: number) => void;
  /** Under separate cards instead of one table, so it is not drawn as the end of a card. */
  loose?: boolean;
}) {
  // As many rows as the window has room for: one page of records can take several screens.
  const phone = usePhone();
  const simple = useSimpleLook();
  const fit = useFitRows({ page, total, perPage: phone ? undefined : perPage });
  if (fit.split) {
    lastPage = fit.lastPage;
    page = fit.page;
  }
  const open = (next: number) => (fit.split ? fit.open(next, onPage) : onPage(next));
  const text =
    total === undefined || !perPage
      ? ""
      : simple
        ? `${total} ${total === 1 ? noun.replace(/ies$/, "y").replace(/s$/, "") : noun}`
        : `Showing ${fit.from}–${fit.to} of ${total} ${noun}`;
  // The last list of a page that takes several screens is paged by the pager at the bottom of the window.
  const id = useId();
  const { joined, register } = useContext(ScreenPaging);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const anchor = fit.anchor.current;
    if (!anchor || anchor.closest("[role=dialog]")) return;
    register(id, { anchor, page, lastPage, text, open: (next) => latest.current(next) });
  }, [id, register, page, lastPage, text, fit.anchor]);
  useEffect(() => () => register(id, null), [id, register]);
  if (phone)
    return (
      <GrowingList
        page={page}
        lastPage={lastPage}
        total={total}
        perPage={perPage}
        noun={noun}
        onPage={onPage}
      />
    );
  if (simple)
    return (
      // The last line of the list's card (see [data-list-end] in styles.css).
      <div
        ref={fit.anchor}
        data-list-end={joined !== id && (text || lastPage > 1) ? (loose ? "loose" : "") : undefined}
      >
        {joined !== id &&
          (lastPage > 1 ? (
            <PagerRow
              label={`${noun} pages`}
              text={text}
              page={page}
              lastPage={lastPage}
              onPage={open}
            />
          ) : (
            text && <p className="text-sm text-muted-foreground">{text}</p>
          ))}
      </div>
    );
  return (
    <div ref={fit.anchor} className={lastPage > 1 && joined !== id ? "mt-3" : undefined}>
      {lastPage > 1 && joined !== id && (
        <PagerRow
          label={`${noun} pages`}
          text={text}
          page={page}
          lastPage={lastPage}
          onPage={open}
        />
      )}
    </div>
  );
}

export function FilterChips({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="mb-5 flex flex-wrap gap-2" role="group">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={o === value}
          onClick={() => onChange(o)}
          className={cx(
            "rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
            o === value
              ? "border-brand bg-brand-solid text-brand-solid-foreground"
              : "border-input bg-card text-foreground hover:bg-muted",
          )}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-border text-left">
            {head.map((h, index) => (
              <th
                key={typeof h === "string" ? h : index}
                scope="col"
                className="pr-4 pb-2.5 align-bottom text-xs font-semibold text-muted-foreground last:pr-0"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return (
    <tr className="border-b border-border/70 transition-colors last:border-0 hover:bg-muted/50 [&>td]:py-3 [&>td]:pr-4 [&>td]:align-top [&>td:last-child]:pr-0">
      {children}
    </tr>
  );
}

export function Meter({
  value,
  tone = "brand",
}: {
  value: number;
  tone?: "brand" | "success" | "warn" | "danger" | "info";
}) {
  const bg = {
    brand: "bg-brand",
    success: "bg-success",
    warn: "bg-warn",
    danger: "bg-brand",
    info: "bg-info",
  }[tone];
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={cx("h-full rounded-full transition-[width] duration-300", bg)}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

export function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium break-words text-foreground">{value}</p>
    </div>
  );
}

export function Bars({ data }: { data: Array<{ label: string; value: number; max?: number }> }) {
  return (
    <div className="space-y-3">
      {data.map((d) => (
        <div key={d.label}>
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="text-foreground">{d.label}</span>
            <span className="font-semibold text-muted-foreground tabular-nums">{d.value}%</span>
          </div>
          <Meter value={(d.value / (d.max ?? 100)) * 100} />
        </div>
      ))}
    </div>
  );
}

/** Human-readable local date/time for API timestamps; falls back to the raw value. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** "chat.availability_updated" -> "Chat · availability updated". Codes stay raw in exports. */
export function formatAction(action: string): string {
  const [area = "", ...rest] = action.split(".");
  const words = (value: string) => value.replaceAll("_", " ");
  const head =
    area === "moa" ? "Memorandum of Agreement" : words(area).replace(/^./, (c) => c.toUpperCase());
  return rest.length ? `${head} · ${rest.map(words).join(" · ")}` : head;
}

/** Display name for a student's account; archived (soft-deleted) accounts come back as null. */
export function studentName(user: { name?: string | null } | null | undefined): string {
  return user?.name ?? "Archived student account";
}

/**
 * Spec §13A: show the weighted result as a 1–5 rating with its descriptor
 * (4.50–5.00 Outstanding; 3.50–4.49 Very Satisfactory; 2.50–3.49 Satisfactory; 1.50–2.49 Fair; below 1.50 Poor).
 */
export function formatRating(percentage: number | string): string {
  const rating = (Number(percentage) / 100) * 5;
  const descriptor =
    rating >= 4.5
      ? "Outstanding"
      : rating >= 3.5
        ? "Very Satisfactory"
        : rating >= 2.5
          ? "Satisfactory"
          : rating >= 1.5
            ? "Fair"
            : "Poor";
  return `${rating.toFixed(2)} / 5 · ${descriptor} (${Number(percentage).toFixed(1)}%)`;
}
