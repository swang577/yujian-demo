import type { Env } from '../../core/config/env';
import type { ModerationDecision, ModerationProvider } from '../../ports/moderation-provider';
import { filled, parseJson, postSigned } from './request';
import { acs3Headers } from './sign';

export class AliyunModerationProvider implements ModerationProvider {
  constructor(private readonly env: Pick<Env, 'ALIYUN_REGION' | 'ALIYUN_ACCESS_KEY_ID' | 'ALIYUN_ACCESS_KEY_SECRET'>) {}

  async checkText(input: { text: string }): Promise<ModerationDecision> {
    return this.moderate('TextModeration', 'comment_detection', { content: input.text });
  }

  async checkImage(input: { url: string }): Promise<ModerationDecision> {
    return this.moderate('ImageModeration', 'baselineCheck', { imageUrl: input.url });
  }

  private async moderate(action: string, service: string, parameters: Record<string, string>): Promise<ModerationDecision> {
    if (!filled(this.env.ALIYUN_ACCESS_KEY_ID) || !filled(this.env.ALIYUN_ACCESS_KEY_SECRET)) {
      throw new Error('Aliyun moderation credentials are missing');
    }
    const region = this.env.ALIYUN_REGION.trim() || 'cn-shanghai';
    const host = `green-cip.${region}.aliyuncs.com`;
    const body = JSON.stringify({ Service: service, ServiceParameters: JSON.stringify(parameters) });
    const headers = acs3Headers({
      action,
      version: '2022-03-02',
      host,
      accessKeyId: this.env.ALIYUN_ACCESS_KEY_ID,
      accessKeySecret: this.env.ALIYUN_ACCESS_KEY_SECRET,
      body,
    });
    const payload = parseJson(await postSigned(`https://${host}/`, body, headers));
    if (payload.Code !== 200 && payload.Code !== '200') throw new Error('Aliyun moderation rejected the request');
    return decisionFrom(payload.Data);
  }
}

function decisionFrom(data: unknown): ModerationDecision {
  if (data === undefined || data === null || data === '') return { allowed: false, verdict: 'block', labels: [] };
  const record = typeof data === 'string' ? asRecord(parseJson(data)) : asRecord(data);
  const labels = labelsOf(record).filter((label) => label.toLowerCase() !== 'nonlabel');
  const risk = typeof record.RiskLevel === 'string' ? record.RiskLevel.toLowerCase() : '';
  if (labels.length === 0 && (risk === '' || risk === 'none')) return { allowed: true, verdict: 'pass', labels };
  const verdict = risk === 'low' || risk === 'medium' ? 'review' : 'block';
  return { allowed: false, verdict, labels };
}

function labelsOf(record: Record<string, unknown>): string[] {
  const raw = record.labels ?? record.Labels;
  if (typeof raw === 'string') return raw.split(',').map((label) => label.trim()).filter((label) => label.length > 0);
  if (!Array.isArray(raw)) return [];
  return raw.filter((label): label is string => typeof label === 'string' && label.trim().length > 0);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return {};
  return value as Record<string, unknown>;
}
