/** Programs are always listed BSA, BSCRIM, BSIT (then any other program by code), never alphabetically. */
const ORDER = ["BSA", "BSCRIM", "BSIT"];
export const programRank = (code: string) => {
  const i = ORDER.indexOf(code.toUpperCase());
  return i === -1 ? ORDER.length : i;
};
export const byProgram = (a: string, b: string) =>
  programRank(a) - programRank(b) || a.localeCompare(b);
