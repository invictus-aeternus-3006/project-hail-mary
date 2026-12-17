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
    /^[A-Za-z][A-Za-z0-9_-]{2,15}$/.test(n) &&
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
