import nodemailer from "nodemailer";

const transport = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;
export const mailConfigured = !!transport;

export async function sendMail(to: string, subject: string, text: string, link: string): Promise<void> {
  if (!transport) {
    // Development only: no mail server, so print the link. Never in production, where it would put
    // sign-in links in the logs.
    if (process.env.NODE_ENV === "production") throw new Error("Email isn't configured (SMTP_URL).");
    console.log(`\n[mail] To: ${to}\n[mail] ${subject}\n[mail] ${link}\n`);
    return;
  }
  await transport.sendMail({ from: process.env.MAIL_FROM ?? "BurnRate <no-reply@burnrate.local>", to, subject, text: `${text}\n\n${link}\n\nIf you didn't ask for this, you can ignore this email.` });
}
