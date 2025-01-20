import nodemailer from 'nodemailer';

export interface EmailPayload {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface SentEmailRecord extends EmailPayload {
  provider: 'resend' | 'smtp' | 'dev-log';
  sentAt: string;
}

const devOutbox: SentEmailRecord[] = [];
let testEmailError: Error | null = null;

export function setEmailErrorForTesting(err: Error | null): void {
  testEmailError = err;
}

export function getDevEmailOutbox(): SentEmailRecord[] {
  return devOutbox;
}

export function clearDevEmailOutbox(): void {
  devOutbox.length = 0;
}

function formatMoneyCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export async function sendEmail(payload: EmailPayload): Promise<SentEmailRecord> {
  if (testEmailError) {
    throw testEmailError;
  }
  const from = process.env.EMAIL_FROM?.trim() || 'NexusMarket <no-reply@nexusmarket.local>';
  const provider = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim();

  if ((provider === 'resend' || (!provider && resendKey)) && resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [payload.to],
        subject: payload.subject,
        text: payload.text,
        ...(payload.html ? { html: payload.html } : {}),
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Resend API error (${res.status}): ${errBody}`);
    }
    const record: SentEmailRecord = {
      ...payload,
      provider: 'resend',
      sentAt: new Date().toISOString(),
    };
    return record;
  }

  if ((provider === 'smtp' || (!provider && smtpHost)) && smtpHost) {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth:
        process.env.SMTP_USER && process.env.SMTP_PASS
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
    });
    await transporter.sendMail({
      from,
      to: payload.to,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
    });
    const record: SentEmailRecord = {
      ...payload,
      provider: 'smtp',
      sentAt: new Date().toISOString(),
    };
    return record;
  }

  // Local dev / test fallback: record in memory outbox and log non-test emails to console
  const record: SentEmailRecord = {
    ...payload,
    provider: 'dev-log',
    sentAt: new Date().toISOString(),
  };
  devOutbox.push(record);
  if (devOutbox.length > 50) devOutbox.shift();
  if (process.env.NODE_ENV !== 'test') {
    console.log(`[Email:dev-log] To: ${payload.to} | Subject: ${payload.subject}\n${payload.text}`);
  }
  return record;
}

export async function sendPasswordResetEmail(
  to: string,
  name: string,
  resetUrl: string
): Promise<SentEmailRecord> {
  return sendEmail({
    to,
    subject: 'Reset your NexusMarket password',
    text: `Hi ${name},\n\nWe received a request to reset your NexusMarket password. Use the single-use link below within 30 minutes:\n\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: `<p>Hi ${name},</p><p>We received a request to reset your NexusMarket password. Use the single-use link below within 30 minutes:</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>If you did not request this, you can safely ignore this email.</p>`,
  });
}

export async function sendOrderConfirmationEmail(
  to: string,
  name: string,
  orderId: string,
  totalAmountCents: number
): Promise<SentEmailRecord> {
  return sendEmail({
    to,
    subject: `Order #${orderId.slice(-6).toUpperCase()} Confirmed — NexusMarket`,
    text: `Hi ${name},\n\nYour payment of ${formatMoneyCents(totalAmountCents)} for Order #${orderId} has been confirmed. Sellers are preparing your items for shipment.`,
    html: `<p>Hi ${name},</p><p>Your payment of <strong>${formatMoneyCents(totalAmountCents)}</strong> for Order <code>#${orderId}</code> has been confirmed. Sellers are preparing your items for shipment.</p>`,
  });
}

export async function sendSubOrderStatusEmail(
  to: string,
  name: string,
  subOrderId: string,
  parentOrderId: string,
  status: 'shipped' | 'delivered'
): Promise<SentEmailRecord> {
  const label = status === 'shipped' ? 'Shipped' : 'Delivered';
  return sendEmail({
    to,
    subject: `Order #${parentOrderId.slice(-6).toUpperCase()} Update: ${label}`,
    text: `Hi ${name},\n\nYour shipment (Sub-Order #${subOrderId.slice(-6).toUpperCase()}) for Order #${parentOrderId} has been marked as ${label}.`,
    html: `<p>Hi ${name},</p><p>Your shipment (Sub-Order <code>#${subOrderId.slice(-6).toUpperCase()}</code>) for Order <code>#${parentOrderId}</code> has been marked as <strong>${label}</strong>.</p>`,
  });
}
