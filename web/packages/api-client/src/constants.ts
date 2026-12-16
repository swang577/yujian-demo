export const CSRF_HEADER = 'x-csrf-token';

export const MAINLAND_MOBILE = /^1[3-9]\d{9}$/;

export const SMS_CODE = /^\d{6}$/;

export const REFRESH_MAX_AGE_SECONDS = 2_592_000;

export const SMS_RESEND_SECONDS = 60;

export const MERCHANT_SMS_REQUEST_PATH = '/v1/auth/sms/request';

export const MERCHANT_SMS_VERIFY_PATH = '/v1/auth/sms/verify';

export const ADMIN_SMS_VERIFY_PATH = '/v1/admin/auth/sms/verify';
