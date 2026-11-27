import 'dotenv/config';

const env = {
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  PORT: Number(process.env.PORT ?? 4000),
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
  DATABASE_URL: process.env.DATABASE_URL,
  JWT_SECRET: process.env.JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? '8h',
  COOKIE_NAME: process.env.COOKIE_NAME ?? 'gf_token',
  ADMIN_COOKIE_NAME: process.env.ADMIN_COOKIE_NAME ?? 'gf_admin',
  ESEWA_MERCHANT_CODE: process.env.ESEWA_MERCHANT_CODE,
  ESEWA_SECRET_KEY: process.env.ESEWA_SECRET_KEY,
  ESEWA_BASE_URL: process.env.ESEWA_BASE_URL ?? 'https://rc-epay.esewa.com.np',
  KHALTI_SECRET_KEY: process.env.KHALTI_SECRET_KEY,
  KHALTI_BASE_URL: process.env.KHALTI_BASE_URL ?? 'https://a.khalti.com/api/v2',
  FONEPAY_MERCHANT_ID: process.env.FONEPAY_MERCHANT_ID,
  FONEPAY_APP_ID: process.env.FONEPAY_APP_ID,
  FONEPAY_SECRET_KEY: process.env.FONEPAY_SECRET_KEY,
  FONEPAY_BASE_URL: process.env.FONEPAY_BASE_URL ?? 'https://merchantapi.fonepay.com',
};

if (!env.JWT_SECRET && env.NODE_ENV !== 'test') {
  throw new Error('Missing required env var: JWT_SECRET');
}

if (!env.DATABASE_URL) {
  console.warn('[env] DATABASE_URL is not set — database features will fail until it is provided.');
}

export default env;
