/*
 * Philippine phone numbers, the same rule as the server (backend/app/Support/PhoneNumber.php).
 * Only formatting is tidied: spaces, dashes, dots and brackets are ignored and +63 / 63 is written as 0.
 * Digits are never added, removed or changed, and the leading 0 is kept.
 */
export type PhoneKind = "mobile" | "any";

export const PHONE_HINT: Record<PhoneKind, string> = {
  mobile: "11 digits starting with 09, for example 09171234567. Numbers only.",
  any: "Mobile (09171234567) or landline with area code (0846551234). Numbers only.",
};

export function normalizePhone(value: string): string {
  const text = value.trim();
  const compact = text.replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(compact)) return text;
  const international = /^\+?63(\d{9,10})$/.exec(compact);
  return international ? `0${international[1]}` : compact;
}

export const isMobile = (number: string) => /^09\d{9}$/.test(number);
export const isLandline = (number: string) => /^0[2-8]\d{8}$/.test(number);

/** Grouped for reading: 0917 123 4567, 02 8123 4567, 084 655 1234. */
export function displayPhone(number: string | null | undefined): string {
  if (!number) return "";
  if (isMobile(number)) return `${number.slice(0, 4)} ${number.slice(4, 7)} ${number.slice(7)}`;
  if (isLandline(number))
    return number.startsWith("02")
      ? `02 ${number.slice(2, 6)} ${number.slice(6)}`
      : `${number.slice(0, 3)} ${number.slice(3, 6)} ${number.slice(6)}`;
  return number;
}

export type PhoneCheck = {
  /** empty: nothing typed; partial: fine so far but not finished; invalid: cannot become valid; valid. */
  state: "empty" | "partial" | "invalid" | "valid";
  message: string;
  number: string | null;
};

/**
 * Checks as the user types or pastes. Wrong characters, a wrong start or too many digits are errors at
 * once; a number that is only too short is "partial" while typing and an error once the box is left.
 */
export function checkPhone(raw: string, kind: PhoneKind, finished: boolean): PhoneCheck {
  const text = raw.trim();
  if (!text) return { state: "empty", message: PHONE_HINT[kind], number: null };
  const bad = [...new Set(text.replace(/[\d\s\-().+]/g, ""))];
  if (bad.length)
    return {
      state: "invalid",
      message: `Only digits, spaces, dashes and + can be used. Remove: ${bad.join(" ")}`,
      number: null,
    };
  if (/\+/.test(text.slice(1)))
    return { state: "invalid", message: "A + can only be the first character.", number: null };
  const number = normalizePhone(text);
  const digits = number.replace(/\D/g, "");
  const international = /^\+?63/.test(text.replace(/[\s\-().]/g, ""));
  if (kind === "mobile" ? isMobile(number) : isMobile(number) || isLandline(number))
    return { state: "valid", message: `Saved as ${displayPhone(number)}`, number };

  // Not valid yet: say why, without changing anything the user typed.
  if (!international && digits.length >= 1 && digits[0] !== "0")
    return {
      state: "invalid",
      message:
        kind === "mobile"
          ? "Start with 09 (or +63 9). The first 0 cannot be left out."
          : "Start with 0 and the area code (or +63). The first 0 cannot be left out.",
      number: null,
    };
  if (kind === "mobile" && digits.length >= 2 && !international && !digits.startsWith("09"))
    return {
      state: "invalid",
      message: "A Philippine mobile number starts with 09.",
      number: null,
    };
  const mobileLike =
    kind === "mobile" || digits.startsWith("09") || (international && digits[2] === "9");
  const target = mobileLike ? 11 : 10;
  if (digits.length > (international ? target + 1 : target))
    return {
      state: "invalid",
      message: `Too many digits: ${digits.length} of ${international ? target + 1 : target}. Check the number.`,
      number: null,
    };
  return finished
    ? {
        state: "invalid",
        message: `Too short: ${digits.length} of ${international ? target + 1 : target} digits.`,
        number: null,
      }
    : {
        state: "partial",
        message: `${digits.length} of ${international ? target + 1 : target} digits`,
        number: null,
      };
}
