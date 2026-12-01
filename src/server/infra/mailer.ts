import nodemailer from "nodemailer";

// Outgoing email over SMTP (any provider: Gmail/Workspace, Microsoft 365, SendGrid, Brevo, SES...).
// Required: SMTP_HOST, and normally SMTP_USER + SMTP_PASS. SMTP_FROM must be an address the
// provider lets you send as (for a custom domain, one with SPF/DKIM set up), or mail is
// rejected or lands in Spam. Check the setup with `npm run mail:test -- you@example.com`.

export const mailConfigured = () => !!process.env.SMTP_HOST;

function sender() {
  return process.env.SMTP_FROM || process.env.SMTP_USER || "";
}

let transport: nodemailer.Transporter | null = null;
function getTransport() {
  const port = Number(process.env.SMTP_PORT || 587);
  return (transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    // Fail within seconds instead of hanging the request when the server is unreachable.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  }));
}

// Throws when the message could not be handed to the mail server.
export async function sendMail(to: string, subject: string, text: string) {
  if (!mailConfigured()) {
    if (process.env.NODE_ENV === "production") {
      // Not silent in production: an unset SMTP_HOST means no user ever receives an email.
      console.error(`[mail] SMTP_HOST is not set, so the email "${subject}" to ${to} was NOT sent. Configure SMTP_* (see .env.example).`);
      throw new Error("Email is not configured on this server (SMTP_HOST is empty)");
    }
    // Development fallback: never returned to the client, only visible on the server console.
    console.info(`\n[mail:dev] SMTP_HOST is empty, so this email was printed instead of sent.\n[mail:dev] To: ${to}\n[mail:dev] Subject: ${subject}\n[mail:dev] ${text}\n`);
    return;
  }
  const from = sender();
  if (!from) throw new Error("SMTP_FROM (or SMTP_USER) must be set to the sender address");
  try {
    const info = await getTransport().sendMail({ from, to, subject, text });
    if (info.rejected?.length) throw new Error(`Mail server rejected the recipient(s): ${info.rejected.join(", ")}`);
  } catch (e) {
    console.error(`[mail] sending "${subject}" to ${to} failed:`, (e as Error).message ?? e);
    throw e;
  }
}
