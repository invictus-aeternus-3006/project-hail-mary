const BLOCKED_CALLSIGNS = new Set([
  'admin',
  'administrator',
  'test',
  'user',
  'guest',
  'asdf',
  'qwerty',
  'nothing',
  'unknown',
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'xxx',
  'abc',
  'abcd',
  '1234',
]);

const BLOCKED_SUBSTRINGS = ['qwerty', 'asdfgh', 'zxcvbn', 'abcdef', '123456'];

export function validCallsign(value: string): boolean {
  const n = value.trim();
  const low = n.toLowerCase();
  return (
    // any script's letters; spaces, dots, apostrophes, _ and - inside; 2–24 characters
    /^[\p{L}][\p{L}\p{M}0-9 ._'’-]{1,23}$/u.test(n) &&
    !/\s{2,}/.test(n) &&
    !/^([a-z0-9])\1+$/i.test(n) &&
    !/(.)\1{4,}/i.test(n) &&
    !BLOCKED_CALLSIGNS.has(low) &&
    !BLOCKED_SUBSTRINGS.some((x) => low.includes(x))
  );
}

export function escHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return c;
    }
  });
}
