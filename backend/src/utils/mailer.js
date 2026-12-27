
const { env } = require("../config/env");
const { ApiError } = require("./ApiError");

// Brevo's REST API over plain HTTPS. Using this instead of an SMTP socket
// sidesteps SMTP-port flakiness on free-tier hosts and needs no extra
// dependency — Node 18+ ships a global fetch().
const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

function otpEmailHtml(otp, name) {
  return `
  <div style="font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #1f2937;">
    <h2 style="margin: 0 0 8px; font-size: 20px;">MediDesk password reset</h2>
    <p style="margin: 0 0 24px; color: #4b5563; font-size: 14px;">
      Hi${name ? ` ${name}` : ""}, use the code below to reset your password. It expires in
      <strong>10 minutes</strong>.
    </p>
    <div style="background: #f3f4f6; border-radius: 10px; padding: 20px; text-align: center; margin-bottom: 24px;">
      <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #111827;">${otp}</span>
    </div>
    <p style="margin: 0; color: #6b7280; font-size: 13px;">
      If you didn't request this, you can safely ignore this email — your password won't change.
    </p>
  </div>`;
}

// Brevo can send to any recipient from one verified sender address (no domain needed).
async function sendWithBrevo(to, subject, text, html) {
  const response = await fetch(BREVO_ENDPOINT, {
    method: "POST",
    headers: {
      accept: "application/json",
      "api-key": env.brevoApiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      sender: { name: "MediDesk", email: env.mailFrom },
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    // Logged server-side only — never leaked to the client response.
    console.error(`Brevo send failed (${response.status}):`, detail);
    throw new ApiError(502, "Failed to send the verification email. Please try again.");
  }
}

async function sendOtpEmail(to, otp, { name } = {}) {
  if (!env.brevoApiKey) {
    // Fail loudly rather than silently "succeeding" a forgot-password
    // request that never actually sends anything.
    throw new ApiError(500, "Email service is not configured");
  }

  const subject = "Your MediDesk password reset code";
  const text = `Your MediDesk password reset code is ${otp}. It expires in 10 minutes. If you didn't request this, ignore this email.`;

  return sendWithBrevo(to, subject, text, otpEmailHtml(otp, name));
}

module.exports = { sendOtpEmail };
