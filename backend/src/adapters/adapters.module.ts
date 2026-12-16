import { type DynamicModule, Module } from '@nestjs/common';
import type { Env } from '../core/config/env';
import { ENV } from '../core/config/tokens';
import { FeatureFlagsService } from '../core/kernel/flags/feature-flags.service';
import { COURIER_PROVIDER, LLM_CLIENT, MAPS_CLIENT, MODERATION_PROVIDER, OBJECT_STORAGE, PAYMENT_PROVIDER, PUSH_SENDER, SECRETS_PROVIDER, SMS_SENDER } from '../ports/tokens';
import type { PaymentProvider } from '../ports/payment-provider';
import type { PushSender } from '../ports/push-sender';
import type { SmsSender } from '../ports/sms-sender';
import { AlipayProvider } from './aliyun/alipay';
import { llmClientFor } from './aliyun/dashscope';
import { AliyunModerationProvider } from './aliyun/green';
import type { PaymentsLive } from './aliyun/payments';
import { ChinaPushSender } from './aliyun/push';
import { AliyunSmsSender } from './aliyun/sms';
import { AmapClient, UnavailableCourierProvider } from './aliyun/stubs';
import { WechatPayProvider } from './aliyun/wechat-pay';
import { S3ObjectStorage } from './local/s3-object-storage';
import { EnvSecretsProvider } from './mock/env-secrets-provider';
import { MemoryMapsClient } from './mock/memory-maps-client';
import { MockMapsClient } from './mock/mock-maps-client';
import { MockCourierProvider } from './mock/mock-courier-provider';
import { MockModerationProvider } from './mock/mock-moderation-provider';
import { MemoryPaymentProvider } from './mock/memory-payment-provider';
import { MockPaymentProvider } from './mock/mock-payment-provider';
import { MemoryPushSender } from './mock/memory-push-sender';
import { MockPushSender } from './mock/mock-push-sender';
import { MemorySmsSender } from './mock/memory-sms-sender';
import { MockSmsSender } from './mock/mock-sms-sender';

const exportsList = [
  OBJECT_STORAGE,
  SMS_SENDER,
  PAYMENT_PROVIDER,
  PUSH_SENDER,
  MODERATION_PROVIDER,
  LLM_CLIENT,
  MAPS_CLIENT,
  SECRETS_PROVIDER,
  COURIER_PROVIDER,
];

@Module({})
export class AdaptersModule {
  static register(env: Env): DynamicModule {
    return {
      module: AdaptersModule,
      global: true,
      providers: [
        {
          provide: OBJECT_STORAGE,
          inject: [ENV],
          useFactory: (current: Env) => new S3ObjectStorage(current),
        },
        { provide: SMS_SENDER, useValue: smsSender(env) },
        {
          provide: PAYMENT_PROVIDER,
          inject: [FeatureFlagsService],
          useFactory: (flags: FeatureFlagsService) => paymentProvider(env, { enabled: () => flags.isEnabled('payments.live') }),
        },
        { provide: PUSH_SENDER, useValue: pushSender(env) },
        {
          provide: MODERATION_PROVIDER,
          useValue:
            env.APP_ENV === 'test' || env.MODERATION_PROVIDER === 'mock'
              ? new MockModerationProvider(env.MOCK_CHINA_URL)
              : new AliyunModerationProvider(env),
        },
        {
          provide: MAPS_CLIENT,
          useValue:
            env.APP_ENV === 'test'
              ? new MemoryMapsClient()
              : env.MAPS_PROVIDER === 'mock'
                ? new MockMapsClient(env.MOCK_CHINA_URL)
                : new AmapClient(),
        },
        { provide: LLM_CLIENT, useValue: llmClientFor(env) },
        // SF Express replaces the mock behind the same port.
        { provide: COURIER_PROVIDER, useValue: env.APP_ENV === 'production' ? new UnavailableCourierProvider() : new MockCourierProvider() },
        { provide: SECRETS_PROVIDER, useClass: EnvSecretsProvider },
      ],
      exports: exportsList,
    };
  }
}

function smsSender(env: Env): SmsSender {
  if (env.APP_ENV === 'test') return new MemorySmsSender();
  if (env.SMS_PROVIDER === 'mock') return new MockSmsSender(env.MOCK_CHINA_URL);
  return new AliyunSmsSender(env);
}

function paymentProvider(env: Env, live: PaymentsLive): PaymentProvider {
  if (env.APP_ENV === 'test') return new MemoryPaymentProvider();
  if (env.PAYMENT_PROVIDER === 'mock') return new MockPaymentProvider(env.MOCK_CHINA_URL, 'wechatpay', env.PAYMENT_NOTIFY_BASE_URL);
  if (env.PAYMENT_PROVIDER === 'wechatpay') return new WechatPayProvider(env, live);
  return new AlipayProvider(env, live);
}

function pushSender(env: Env): PushSender {
  if (env.APP_ENV === 'test') return new MemoryPushSender();
  if (env.PUSH_PROVIDER === 'mock') return new MockPushSender(env.MOCK_CHINA_URL);
  return new ChinaPushSender(env);
}
