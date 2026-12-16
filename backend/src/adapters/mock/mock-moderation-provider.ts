import {
  MODERATION_VERDICTS,
  type ModerationDecision,
  type ModerationProvider,
  type ModerationVerdict,
} from '../../ports/moderation-provider';
import { isRecord, joinUrl, postJson } from '../http';

function verdictOf(value: unknown): ModerationVerdict | undefined {
  return MODERATION_VERDICTS.find((verdict) => verdict === value);
}

function decisionFrom(body: unknown): ModerationDecision {
  if (!isRecord(body)) throw new Error('Moderation mock returned no verdict');
  const verdict = verdictOf(body.verdict);
  if (!verdict) throw new Error('Moderation mock returned no verdict');
  const labels = Array.isArray(body.labels) ? body.labels.filter((label): label is string => typeof label === 'string') : [];
  return { allowed: verdict === 'pass', verdict, labels };
}

export class MockModerationProvider implements ModerationProvider {
  constructor(private readonly baseUrl: string) {}

  async checkText(input: { text: string }): Promise<ModerationDecision> {
    return decisionFrom(await postJson(joinUrl(this.baseUrl, '/moderation/text'), { text: input.text }));
  }

  async checkImage(input: { url: string }): Promise<ModerationDecision> {
    return decisionFrom(await postJson(joinUrl(this.baseUrl, '/moderation/image'), { url: input.url }));
  }
}
