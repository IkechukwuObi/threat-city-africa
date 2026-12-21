/**
 * Which page is on screen, so Thandi knows which recorded explanation to play when you tap her.
 * Each view registers its id while it is showing; the newest one wins (the city view over the desk).
 */
const stack: string[] = [];

export function registerScreen(id: string): () => void {
  stack.push(id);
  return () => {
    const i = stack.lastIndexOf(id);
    if (i >= 0) stack.splice(i, 1);
  };
}

export function currentScreen(path = "/"): string {
  if (stack.length) return stack[stack.length - 1];
  const p = path.split("/")[1] ?? "";
  return ["standup", "alerts", "explained", "privacy", "voices"].includes(p) ? p : "home";
}
