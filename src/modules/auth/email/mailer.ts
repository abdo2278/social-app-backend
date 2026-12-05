import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../../config/env';
import { logger } from '../../../common/utils/logger';
import {
  accountExistsEmail,
  passwordResetCodeEmail,
  verificationCodeEmail,
  type EmailContent,
} from './templates';

export interface MailMessage extends EmailContent {
  to: string;
  from: string;
}

/**
 * Emails that were not handed to an SMTP server are kept here. In development
 * this is what lets you read a one-time code from the console; in tests it is
 * how the suite reads the code that was "sent".
 */
export const outbox: MailMessage[] = [];

let transporter: Transporter | null = null;
let warnedAboutMissingSmtp = false;

function getTransporter(): Transporter | null {
  if (!env.smtp) return null;
  if (transporter) return transporter;

  transporter = nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.secure,
    ...(env.smtp.user && env.smtp.pass
      ? { auth: { user: env.smtp.user, pass: env.smtp.pass } }
      : {}),
  });
  return transporter;
}

export async function sendMail(to: string, content: EmailContent): Promise<void> {
  const message: MailMessage = { to, from: env.mailFrom, ...content };
  const smtp = getTransporter();

  if (!smtp) {
    if (env.isProduction && !warnedAboutMissingSmtp) {
      warnedAboutMissingSmtp = true;
      logger.warn('SMTP is not configured: emails are not being delivered. Set SMTP_HOST to enable delivery.');
    }
    outbox.push(message);
    // In development it is handy to see the code right in the terminal. Never in
    // production: a one-time code in the logs is a one-time code leaked.
    if (!env.isProduction) {
      logger.info(`[mail:console] to=${to} subject="${content.subject}"\n${content.text}`);
    }
    return;
  }

  await smtp.sendMail({ from: message.from, to: message.to, subject: message.subject, text: message.text, html: message.html });
}

export async function sendVerificationCode(to: string, code: string): Promise<void> {
  await sendMail(to, verificationCodeEmail(code, env.otpTtlMinutes));
}

export async function sendPasswordResetCode(to: string, code: string): Promise<void> {
  await sendMail(to, passwordResetCodeEmail(code, env.otpTtlMinutes));
}

export async function sendAccountExistsNotice(to: string): Promise<void> {
  await sendMail(to, accountExistsEmail());
}

/** Latest message addressed to `email` (tests and local debugging). */
export function findLastMailTo(email: string): MailMessage | undefined {
  const normalised = email.trim().toLowerCase();
  for (let index = outbox.length - 1; index >= 0; index -= 1) {
    const message = outbox[index];
    if (message && message.to.trim().toLowerCase() === normalised) return message;
  }
  return undefined;
}
