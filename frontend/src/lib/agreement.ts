/**
 * An active agreement must have an end date in the database. In-campus training is at the university itself and
 * does not end, so the server stores this day (Moa::NO_EXPIRY) and every screen shows "No expiration".
 */
const NO_EXPIRY = "2099-12-31";

export const neverExpires = (value: string | null | undefined) => value?.slice(0, 10) === NO_EXPIRY;

/** The end date as text: "No expiration", the date (formatted when asked), or the text for a missing date. */
export const expiryText = (
  value: string | null | undefined,
  missing = "Not recorded",
  format: (day: string) => string = (day) => day,
) => (!value ? missing : neverExpires(value) ? "No expiration" : format(value.slice(0, 10)));
