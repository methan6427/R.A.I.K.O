import nodemailer from "nodemailer";
import type { Logger } from "../core/logger.js";

/** Sends the account emails. Routes take one of these so tests can pass a fake. */
export interface Mailer {
  sendVerificationEmail(toEmail: string, token: string): Promise<void>;
  sendAPIKeyEmail(toEmail: string, apiKey: string): Promise<void>;
}

export function verificationLink(token: string): string {
  const backendUrl = (process.env.RAIKO_PUBLIC_URL ?? `http://localhost:${process.env.RAIKO_PORT ?? 8080}`).replace(
    /\/+$/,
    "",
  );
  return `${backendUrl}/auth/verify-email?token=${encodeURIComponent(token)}`;
}

/**
 * Gmail over SMTP when GMAIL_USER and GMAIL_APP_PASSWORD are set. Without them
 * the mail is not sent: the verification link is logged instead, so a local
 * backend can still finish a sign-up. API keys are never logged.
 */
export function createGmailMailer(logger: Logger): Mailer {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  const transport = user && pass ? nodemailer.createTransport({ service: "gmail", auth: { user, pass } }) : null;

  return {
    async sendVerificationEmail(toEmail, token) {
      const link = verificationLink(token);
      if (!transport) {
        logger.warn("Email is not configured (GMAIL_USER, GMAIL_APP_PASSWORD); verification link not sent", {
          to: toEmail,
          link,
        });
        return;
      }
      await transport.sendMail({
        from: `"R.A.I.K.O" <${user}>`,
        to: toEmail,
        subject: "Verify your R.A.I.K.O account",
        text: `Click the link to verify your account:\n\n${link}\n\nExpires in 24 hours.`,
        html: `<p>Click the link to verify your account:</p><p><a href="${link}">${link}</a></p><p>Expires in 24 hours.</p>`,
      });
    },

    async sendAPIKeyEmail(toEmail, apiKey) {
      if (!transport) {
        logger.warn("Email is not configured (GMAIL_USER, GMAIL_APP_PASSWORD); new API key not sent", {
          to: toEmail,
        });
        return;
      }
      await transport.sendMail({
        from: `"R.A.I.K.O" <${user}>`,
        to: toEmail,
        subject: "Your new R.A.I.K.O API Key",
        text: `Your new API key:\n\n${apiKey}\n\nWARNING: Keep this key secret! Never share it.\nUpdate your agent config.json with this new key.`,
        html: `<p>Your new API key:</p><pre>${apiKey}</pre><p><strong>WARNING:</strong> Keep this key secret! Never share it.<br>Update your agent config.json with this new key.</p>`,
      });
    },
  };
}
