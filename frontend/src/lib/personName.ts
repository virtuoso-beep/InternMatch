/**
 * As a person's name is typed, each word starts with a capital ("rhea palomo" -> "Rhea Palomo"); also after a
 * hyphen or apostrophe ("Ana-Marie", "O'Brien"). Letters the person typed in capitals stay. The server saves names
 * in the same title case. Only for names of people (not e-mail addresses, usernames or passwords).
 */
export const capitalizeName = (text: string) =>
  text.replace(
    /(^|[\s\-'’])(\p{Ll})/gu,
    (_, before: string, letter: string) => before + letter.toUpperCase(),
  );
