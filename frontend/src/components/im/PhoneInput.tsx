import { useEffect, useId, useRef, useState } from "react";
import { api } from "@/lib/api";
import { checkPhone, normalizePhone, type PhoneKind } from "@/lib/phone";
import { inputClass } from "./formUtils";
import { cx } from "./ui";

export type PhoneStatus = {
  /** The number as it will be saved, or null when empty or not valid. */
  number: string | null;
  /** True when saving must wait: the number is wrong, or another account already uses it. */
  blocking: boolean;
};

type ServerCheck = {
  valid: boolean;
  duplicate: boolean;
  blocking: boolean;
  duplicate_message: string | null;
};

/**
 * The one phone number box: digits only, at most 11 (letters and symbols cannot be typed; a pasted +63 number
 * becomes 09...). A wrong start is explained under the box as you type, "too short" once you leave the box, and
 * a valid number shows how it will be saved. It also asks the server whether the number is already used:
 * another account's personal number blocks saving; another company's number is only a warning.
 */
export function PhoneInput({
  value,
  defaultValue = "",
  onChange,
  onStatus,
  kind,
  checkFor,
  hostId,
  name,
  id,
  required = false,
  className,
}: {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  onStatus?: (status: PhoneStatus) => void;
  kind: PhoneKind;
  /** Ask the server about duplicates: "profile" (blocking) or "host" (warning). */
  checkFor?: "profile" | "host";
  hostId?: number;
  name?: string;
  id?: string;
  required?: boolean;
  className?: string;
}) {
  const own = useId();
  const inputId = id ?? own;
  const [inner, setInner] = useState(defaultValue);
  const text = value ?? inner;
  const [left, setLeft] = useState(false);
  const [server, setServer] = useState<ServerCheck | null>(null);
  const local = checkPhone(text, kind, left);
  const latest = useRef(0);

  // Ask the server once typing pauses, only for a number that is valid here.
  useEffect(() => {
    setServer(null);
    if (!checkFor || local.state !== "valid" || !local.number) return;
    const ticket = ++latest.current;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ number: local.number ?? "", for: checkFor });
      if (hostId) params.set("host_id", String(hostId));
      api<ServerCheck>(`/phone-numbers/check?${params}`)
        .then((result) => {
          if (ticket === latest.current) setServer(result);
        })
        .catch(() => undefined);
    }, 400);
    return () => clearTimeout(timer);
  }, [checkFor, hostId, local.state, local.number]);

  const blocking = local.state === "invalid" || local.state === "partial" || !!server?.blocking;
  useEffect(() => {
    onStatus?.({ number: local.state === "valid" ? local.number : null, blocking });
  }, [onStatus, local.state, local.number, blocking]);

  const error = local.state === "invalid" || !!server?.blocking;
  const warning = !error && !!server?.duplicate;
  const helpId = `${inputId}-help`;
  return (
    <>
      <input
        id={inputId}
        name={name}
        type="tel"
        inputMode="numeric"
        autoComplete="tel"
        required={required}
        placeholder={kind === "mobile" ? "09171234567" : "09171234567 or 0846551234"}
        aria-invalid={error || undefined}
        aria-describedby={helpId}
        className={cx(inputClass, className)}
        value={text}
        onChange={(event) => {
          // Digits only, at most 11: letters and symbols are dropped as they are typed. A pasted +63 number
          // becomes 09... ("+63 917 123 4567" -> "09171234567").
          const typed = event.target.value;
          const normalized = normalizePhone(typed.replace(/[^\d+]/g, ""));
          const clean = normalized.replace(/\D/g, "").slice(0, 11);
          if (value === undefined) setInner(clean);
          onChange?.(clean);
        }}
        onBlur={() => setLeft(true)}
        onFocus={() => setLeft(false)}
      />
      <span
        id={helpId}
        aria-live="polite"
        className={cx(
          "mt-1 block text-xs",
          error
            ? "text-brand"
            : warning
              ? "text-warn"
              : local.state === "valid"
                ? "text-success"
                : "text-muted-foreground",
        )}
      >
        {server?.blocking || warning ? server?.duplicate_message : local.message}
      </span>
    </>
  );
}
