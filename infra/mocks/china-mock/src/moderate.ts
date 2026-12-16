export type Verdict = "pass" | "review" | "block";

export const DEFAULT_BLOCKLIST = ["测试违禁", "违禁词", "blockedword"];
export const DEFAULT_REVIEWLIST = ["测试复审"];

export function parseWordList(value: string | undefined, fallback: string[]): string[] {
  if (value === undefined) {
    return [...fallback];
  }
  return value
    .split(",")
    .map((word) => word.trim())
    .filter((word) => word.length > 0);
}

export function judgeText(text: string, blocklist: string[], reviewlist: string[]): { verdict: Verdict; labels: string[] } {
  const blocked = blocklist.filter((word) => text.includes(word));
  if (blocked.length > 0) {
    return { verdict: "block", labels: blocked };
  }
  const review = reviewlist.filter((word) => text.includes(word));
  if (review.length > 0) {
    return { verdict: "review", labels: review };
  }
  return { verdict: "pass", labels: [] };
}
