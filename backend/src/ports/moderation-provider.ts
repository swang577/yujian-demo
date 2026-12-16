export const MODERATION_VERDICTS = ['pass', 'review', 'block'] as const;

export type ModerationVerdict = (typeof MODERATION_VERDICTS)[number];

export interface ModerationDecision {
  allowed: boolean;
  verdict: ModerationVerdict;
  labels: string[];
}

export interface ModerationProvider {
  checkText(input: { text: string }): Promise<ModerationDecision>;
  checkImage(input: { url: string }): Promise<ModerationDecision>;
}
