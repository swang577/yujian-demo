import type { Env } from '../../core/config/env';
import { SmsTemplateNotConfiguredError, type ProviderAck, type SmsSender } from '../../ports/sms-sender';
import { filled, parseJson, postSigned } from './request';
import { formBody, rpcParams, signRpc } from './sign';

const ENDPOINT = 'https://dysmsapi.aliyuncs.com/';

export class AliyunSmsSender implements SmsSender {
  constructor(private readonly env: Pick<Env, 'ALIYUN_ACCESS_KEY_ID' | 'ALIYUN_ACCESS_KEY_SECRET' | 'ALIYUN_SMS_SIGN_NAME' | 'ALIYUN_SMS_TEMPLATE_CODE'> & Partial<Pick<Env, 'ALIYUN_SMS_TEMPLATES'>>) {}

  async sendCode(input: { phone: string; code: string }): Promise<void> {
    await this.send({ phone: input.phone, templateCode: this.env.ALIYUN_SMS_TEMPLATE_CODE, params: { code: input.code } });
  }

  async sendMessage(input: { phone: string; templateKey: string; params: Record<string, string> }): Promise<ProviderAck> {
    if (!this.ready()) throw new Error('Aliyun SMS credentials are missing');
    const templateCode = this.env.ALIYUN_SMS_TEMPLATES?.[input.templateKey];
    if (!templateCode) throw new SmsTemplateNotConfiguredError(`No Aliyun SMS template for "${input.templateKey}"`);
    return this.send({ phone: input.phone, templateCode, params: input.params });
  }

  private async send(input: { phone: string; templateCode: string; params: Record<string, string> }): Promise<ProviderAck> {
    if (!this.ready()) throw new Error('Aliyun SMS credentials are missing');
    const params = rpcParams('SendSms', '2017-05-25', this.env.ALIYUN_ACCESS_KEY_ID, {
      PhoneNumbers: input.phone.trim().replace(/^\+/, ''),
      SignName: this.env.ALIYUN_SMS_SIGN_NAME,
      TemplateCode: input.templateCode,
      TemplateParam: JSON.stringify(input.params),
    });
    params.Signature = signRpc(params, this.env.ALIYUN_ACCESS_KEY_SECRET);
    const body = parseJson(await postSigned(ENDPOINT, formBody(params), { 'content-type': 'application/x-www-form-urlencoded' }));
    if (body.Code !== 'OK' || typeof body.BizId !== 'string' || body.BizId.length === 0) {
      throw new Error('Aliyun SMS rejected the message');
    }
    return { providerMessageId: body.BizId };
  }

  private ready(): boolean {
    return [this.env.ALIYUN_ACCESS_KEY_ID, this.env.ALIYUN_ACCESS_KEY_SECRET, this.env.ALIYUN_SMS_SIGN_NAME, this.env.ALIYUN_SMS_TEMPLATE_CODE].every(filled);
  }
}
