import { Resend } from "resend";

const resend = new Resend(process.env.AUTH_RESEND_KEY);

export async function sendInviteEmail(to: string, orgName: string, acceptUrl: string) {
  await resend.emails.send({
    from: process.env.EMAIL_FROM!,
    to,
    subject: `You're invited to ${orgName} on HandIt`,
    html: `<p>You've been invited to join <strong>${orgName}</strong> on HandIt.</p>
           <p><a href="${acceptUrl}">Accept the invitation</a> (expires in 7 days).</p>`,
  });
}
