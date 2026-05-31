import { Resend } from "resend";

// Lazy: the Resend constructor throws on a missing key, so we must not run it at
// module load (Next build collects page data by importing the module graph). Only
// instantiate when an email is actually sent (request time).
let _resend: Resend | undefined;
function resendClient() {
  return (_resend ??= new Resend(process.env.AUTH_RESEND_KEY));
}

export async function sendInviteEmail(to: string, orgName: string, acceptUrl: string) {
  await resendClient().emails.send({
    from: process.env.EMAIL_FROM!,
    to,
    subject: `You're invited to ${orgName} on HandIt`,
    html: `<p>You've been invited to join <strong>${orgName}</strong> on HandIt.</p>
           <p><a href="${acceptUrl}">Accept the invitation</a> (expires in 7 days).</p>`,
  });
}
