// Sends one test email with the server's SMTP settings and prints the exact error if it fails.
//   npm run mail:test -- you@example.com
// Reads .env (and the process environment). Use it whenever password-reset codes don't arrive.
import { mailConfigured, sendMail } from "../src/server/infra/mailer";

async function main() {
  const to = process.argv[2];
  if (!to || !to.includes("@")) {
    console.error("Usage: npm run mail:test -- you@example.com");
    process.exit(2);
  }
  if (!mailConfigured()) {
    console.error("SMTP_HOST is empty: no email can be sent. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM.");
    process.exit(1);
  }
  console.log(`Sending via ${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587} as ${process.env.SMTP_FROM || process.env.SMTP_USER} ...`);
  await sendMail(to, "Question Paper Bank: test email", "This is a test email. If you can read it, outgoing email works.");
  console.log(`Accepted by the mail server. If it doesn't arrive in ${to}'s inbox, check Spam and the sender domain's SPF/DKIM records.`);
}

main().catch((e) => {
  console.error("FAILED:", (e as Error).message ?? e);
  process.exit(1);
});
