'use client';

import { MAINLAND_MOBILE, SMS_CODE, SMS_RESEND_SECONDS } from '@aiyundong/api-client/phone';
import { Alert, Button, Form, Input } from 'antd';
import { useEffect, useState } from 'react';
import type { Locale } from './types';

const copy = {
  'zh-CN': {
    phone: '手机号',
    code: '验证码',
    submit: '登录',
    phoneInvalid: '请输入有效的中国大陆手机号',
    codeInvalid: '请输入 6 位数字验证码',
    failed: '登录失败',
    requestCode: '获取验证码',
    requestFailed: '验证码发送失败',
  },
  en: {
    phone: 'Mobile number',
    code: 'SMS code',
    submit: 'Sign in',
    phoneInvalid: 'Enter a valid mainland China mobile number',
    codeInvalid: 'Enter the 6-digit code',
    failed: 'Sign-in failed',
    requestCode: 'Send code',
    requestFailed: 'Could not send the code',
  },
} as const;

type LoginValues = {
  phone: string;
  code: string;
};

function isAccepted(payload: unknown): boolean {
  return typeof payload === 'object' && payload !== null && 'ok' in payload && payload.ok === true;
}

function readErrorMessage(payload: unknown, fallback: string): string {
  if (typeof payload !== 'object' || payload === null || !('error' in payload)) {
    return fallback;
  }
  const error = payload.error;
  if (typeof error !== 'object' || error === null || !('message' in error)) {
    return fallback;
  }
  return typeof error.message === 'string' ? error.message : fallback;
}

export function LoginForm({
  locale,
  csrfToken,
  verifyUrl = '/api/auth/verify',
  csrfHeader = 'x-csrf-token',
  requestCodeUrl,
  onSuccess,
}: {
  locale: Locale;
  csrfToken: string;
  verifyUrl?: string;
  csrfHeader?: string;
  requestCodeUrl?: string;
  onSuccess?: () => void;
}) {
  const text = copy[locale];
  const [form] = Form.useForm<LoginValues>();
  const [submitting, setSubmitting] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) {
      return;
    }
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function requestCode(url: string) {
    let phone: string;
    try {
      ({ phone } = await form.validateFields(['phone']));
    } catch {
      return;
    }
    setRequesting(true);
    setError(null);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [csrfHeader]: csrfToken,
        },
        body: JSON.stringify({ phone }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok || !isAccepted(payload)) {
        setError(readErrorMessage(payload, text.requestFailed));
        return;
      }
      setCooldown(SMS_RESEND_SECONDS);
    } catch {
      setError(text.requestFailed);
    } finally {
      setRequesting(false);
    }
  }

  async function submit(values: LoginValues) {
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(verifyUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [csrfHeader]: csrfToken,
        },
        body: JSON.stringify(values),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok || !isAccepted(payload)) {
        setError(readErrorMessage(payload, text.failed));
        return;
      }
      onSuccess?.();
    } catch {
      setError(text.failed);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Form<LoginValues>
      form={form}
      layout="vertical"
      requiredMark={false}
      onFinish={(values) => void submit(values)}
    >
      {error ? <Alert type="error" message={error} showIcon style={{ marginBottom: 16 }} /> : null}
      <Form.Item
        label={text.phone}
        name="phone"
        rules={[
          {
            validator: async (_rule, value: unknown) => {
              if (typeof value !== 'string' || !MAINLAND_MOBILE.test(value)) {
                throw new Error(text.phoneInvalid);
              }
            },
          },
        ]}
      >
        <Input inputMode="numeric" autoComplete="tel" maxLength={11} aria-label={text.phone} />
      </Form.Item>
      <Form.Item
        label={text.code}
        name="code"
        rules={[
          {
            validator: async (_rule, value: unknown) => {
              if (typeof value !== 'string' || !SMS_CODE.test(value)) {
                throw new Error(text.codeInvalid);
              }
            },
          },
        ]}
      >
        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} aria-label={text.code} />
      </Form.Item>
      {requestCodeUrl ? (
        <Button
          onClick={() => void requestCode(requestCodeUrl)}
          loading={requesting}
          disabled={cooldown > 0}
          block
          style={{ marginBottom: 16 }}
        >
          {cooldown > 0 ? `${text.requestCode} (${cooldown}s)` : text.requestCode}
        </Button>
      ) : null}
      <Button type="primary" htmlType="submit" loading={submitting} block>
        {text.submit}
      </Button>
    </Form>
  );
}
