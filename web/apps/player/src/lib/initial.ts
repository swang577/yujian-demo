/** First character of a name for the avatar. Not in a client module: server components call it too. */
export function initialOf(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : '?';
}
