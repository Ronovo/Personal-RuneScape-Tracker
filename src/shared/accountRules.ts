// The sign-up rules of ronovo_portfolio_auth 2.0.0, the package the portfolio's Python apps share. The tracker
// runs without Python, so they are written out here. `npm run import:account-rules` reads the package's rules
// again, and accountRules.test.ts fails where these differ.

export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 20;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const USERNAME_RULE = `Usernames are ${MIN_USERNAME_LENGTH}-${MAX_USERNAME_LENGTH} letters, numbers, _ or -.`;
export const PASSWORD_RULE = `Passwords are ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} characters with at least one symbol, such as ! or ?`;

// What Python's str.strip() and str.split() count as a space. JavaScript's trim() and \s leave out U+001C to
// U+001F and U+0085, and add U+FEFF.
const SPACE = '\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGE_SPACES = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'g');
const SPACES = new RegExp(`[${SPACE}]+`);

export function trimSpaces(text: string): string {
  return text.replace(EDGE_SPACES, '');
}

export function splitWords(text: string): Array<string> {
  return text.split(SPACES).filter(Boolean);
}

/** A text's length in characters. String.length counts an emoji as two. */
export function characters(text: string): number {
  return [...text].length;
}

const USERNAME_RE = new RegExp(`^[A-Za-z0-9_-]{${MIN_USERNAME_LENGTH},${MAX_USERNAME_LENGTH}}$`);

/** Whether a username, already trimmed, may be registered. */
export function usernameAccepted(username: string): boolean {
  return USERNAME_RE.test(username);
}

export function passwordAccepted(password: string): boolean {
  const length = characters(password);
  return length >= MIN_PASSWORD_LENGTH && length <= MAX_PASSWORD_LENGTH && /[^A-Za-z0-9]/.test(password);
}
