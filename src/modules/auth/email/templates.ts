export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

const wrapper = (title: string, bodyHtml: string): string => `<!doctype html>
<html>
  <body style="font-family: Arial, Helvetica, sans-serif; color: #1f2933; line-height: 1.5;">
    <h2 style="margin: 0 0 16px;">${title}</h2>
    ${bodyHtml}
    <p style="margin-top: 24px; font-size: 12px; color: #7b8794;">
      If you did not request this, you can safely ignore this email.
    </p>
  </body>
</html>`;

const codeBlock = (code: string): string =>
  `<p style="font-size: 28px; font-weight: bold; letter-spacing: 6px; margin: 16px 0;">${code}</p>`;

export function verificationCodeEmail(code: string, ttlMinutes: number): EmailContent {
  const title = 'Verify your email address';
  const text = `${title}\n\nYour verification code is ${code}. It expires in ${ttlMinutes} minutes.\n\nIf you did not create an account, ignore this email.`;
  const html = wrapper(
    title,
    `<p>Enter this code to finish creating your account. It expires in ${ttlMinutes} minutes.</p>${codeBlock(code)}`,
  );
  return { subject: `${title}`, text, html };
}

export function passwordResetCodeEmail(code: string, ttlMinutes: number): EmailContent {
  const title = 'Reset your password';
  const text = `${title}\n\nYour password reset code is ${code}. It expires in ${ttlMinutes} minutes.\n\nIf you did not ask for a reset, ignore this email; your password will not change.`;
  const html = wrapper(
    title,
    `<p>Enter this code to choose a new password. It expires in ${ttlMinutes} minutes.</p>${codeBlock(code)}`,
  );
  return { subject: title, text, html };
}

export function accountExistsEmail(): EmailContent {
  const title = 'Someone tried to register with your email';
  const text = `${title}\n\nAn account already exists for this address. If that was you, sign in instead, or reset your password if you forgot it.\n\nIf it was not you, no action is needed: nothing about your account changed.`;
  const html = wrapper(
    title,
    `<p>An account already exists for this address.</p>
     <p>If that was you, sign in instead, or use "forgot password" if you no longer remember it.</p>
     <p>If it was not you, nothing changed and no action is needed.</p>`,
  );
  return { subject: title, text, html };
}
