/**
 * Returns a greeting message for the given target.
 */
export function greet(name: string): string {
  const trimmed = name.trim();
  return `Hello, ${trimmed.length > 0 ? trimmed : 'World'}!`;
}
