require('dotenv').config();

module.exports = {
  port: parseInt(process.env.PORT, 10) || 3000,
  sessionSecret: process.env.SESSION_SECRET || 'dev-only-insecure-secret-change-me',
  reportThresholdProduct: parseInt(process.env.REPORT_THRESHOLD_PRODUCT, 10) || 5,
  reportThresholdUser: parseInt(process.env.REPORT_THRESHOLD_USER, 10) || 5,
  authRateLimitMax: parseInt(process.env.AUTH_RATE_LIMIT_MAX, 10) || 20,
  adminPasswordMaxAgeDays: parseInt(process.env.ADMIN_PASSWORD_MAX_AGE_DAYS, 10) || 14,
  isProduction: process.env.NODE_ENV === 'production',
  tossClientKey: process.env.TOSS_CLIENT_KEY || '',
  tossSecretKey: process.env.TOSS_SECRET_KEY || '',
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: parseInt(process.env.SMTP_PORT, 10) || 587,
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  smtpFrom: process.env.SMTP_FROM || process.env.SMTP_USER || ''
};
