import { escapeTemplateHtml, renderEmailTemplate } from "../templates/index.js";
import { logger } from "../utils/logger.js";

let cachedTransport = null;
let cachedTransportMode = "";
let customTransportImpl = null;
const devOutbox = [];

export function setMailTransportImpl(fn) {
  customTransportImpl = typeof fn === "function" ? fn : null;
}

export function resetMailService() {
  cachedTransport = null;
  cachedTransportMode = "";
  customTransportImpl = null;
  devOutbox.length = 0;
}

export function getOutboxLog() {
  return [...devOutbox];
}

export function getMailConfig() {
  return {
    host: (process.env.SMTP_HOST || "").trim(),
    port: Number.parseInt(process.env.SMTP_PORT || "587", 10) || 587,
    secure: process.env.SMTP_SECURE === "true",
    user: (process.env.SMTP_USER || "").trim(),
    pass: (process.env.SMTP_PASS || "").trim(),
    from: (process.env.SMTP_FROM || "AI NewsHub <noreply@ainewshub.local>").trim(),
    useEthereal: process.env.EMAIL_USE_ETHEREAL === "true"
  };
}

export function getMailTransportStatus() {
  const cfg = getMailConfig();
  return {
    configured: Boolean(cfg.host),
    mode: cfg.host ? "smtp" : (cfg.useEthereal ? "ethereal" : "console"),
    from: cfg.from,
    outboxCount: devOutbox.length
  };
}

async function resolveTransport() {
  if (customTransportImpl) {
    return { mode: "custom", sendMail: customTransportImpl };
  }

  const cfg = getMailConfig();
  if (cachedTransport && cachedTransportMode) {
    return { mode: cachedTransportMode, sendMail: opts => cachedTransport.sendMail(opts) };
  }

  if (cfg.host) {
    try {
      const nodemailerMod = await import("nodemailer");
      const nodemailer = nodemailerMod.default || nodemailerMod;
      const transportOpts = {
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure
      };
      if (cfg.user) {
        transportOpts.auth = { user: cfg.user, pass: cfg.pass };
      }
      cachedTransport = nodemailer.createTransport(transportOpts);
      cachedTransportMode = "smtp";
      return { mode: "smtp", sendMail: opts => cachedTransport.sendMail(opts) };
    } catch (err) {
      logger.warn("smtp_transport_unavailable_falling_back_to_console", { error: err.message });
    }
  }

  if (cfg.useEthereal && process.env.NODE_ENV !== "test") {
    try {
      const nodemailerMod = await import("nodemailer");
      const nodemailer = nodemailerMod.default || nodemailerMod;
      const account = await nodemailer.createTestAccount();
      cachedTransport = nodemailer.createTransport({
        host: account.smtp.host,
        port: account.smtp.port,
        secure: account.smtp.secure,
        auth: { user: account.user, pass: account.pass }
      });
      cachedTransportMode = "ethereal";
      return {
        mode: "ethereal",
        sendMail: async opts => {
          const info = await cachedTransport.sendMail(opts);
          const previewUrl = nodemailer.getTestMessageUrl?.(info) || "";
          return { ...info, previewUrl };
        }
      };
    } catch (err) {
      logger.warn("ethereal_transport_unavailable_falling_back_to_console", { error: err.message });
    }
  }

  // Zero-dependency offline / development console sink fallback
  return {
    mode: "console",
    sendMail: async opts => {
      const messageId = `dev-mail-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const entry = {
        messageId,
        to: opts.to,
        from: opts.from,
        subject: opts.subject,
        text: opts.text,
        html: opts.html,
        headers: opts.headers || {},
        sentAt: new Date().toISOString()
      };
      devOutbox.push(entry);
      if (devOutbox.length > 50) devOutbox.shift();
      logger.info("mail_console_fallback", {
        messageId,
        to: opts.to,
        subject: opts.subject
      });
      return { messageId, accepted: [opts.to], mode: "console" };
    }
  };
}

/**
 * Send an email with both HTML and plain-text bodies via SMTP, Ethereal, or console fallback.
 */
export async function sendMail({ to, subject, html, text, headers = {} }) {
  if (!to || !subject) {
    throw new Error("Email recipient (to) and subject are required");
  }
  const cfg = getMailConfig();
  const transport = await resolveTransport();
  const mailOptions = {
    from: cfg.from,
    to,
    subject,
    html: html || "",
    text: text || "",
    headers
  };

  const result = await transport.sendMail(mailOptions);
  return {
    delivered: true,
    mode: transport.mode,
    messageId: result?.messageId || "",
    previewUrl: result?.previewUrl || ""
  };
}

export async function sendVerificationEmail({ user, token, baseUrl = "http://localhost:5000" }) {
  const verifyUrl = `${baseUrl.replace(/\/$/, "")}/api/v1/auth/verify-email?token=${encodeURIComponent(token)}`;
  const { html, text } = renderEmailTemplate("verification", {
    userName: user?.name || "Reader",
    verifyUrl,
    token
  });
  return sendMail({
    to: user.email,
    subject: "Verify your AI NewsHub email address",
    html,
    text
  });
}

export async function sendPasswordResetEmail({ user, token, baseUrl = "http://localhost:5000" }) {
  const resetUrl = `${baseUrl.replace(/\/$/, "")}/?resetToken=${encodeURIComponent(token)}`;
  const { html, text } = renderEmailTemplate("passwordReset", {
    userName: user?.name || "Reader",
    resetUrl,
    token
  });
  return sendMail({
    to: user.email,
    subject: "Reset your AI NewsHub password",
    html,
    text
  });
}

export async function sendDigestEmail({
  user,
  digest,
  unsubscribeUrl = "#",
  baseUrl = "http://localhost:5000"
}) {
  const items = Array.isArray(digest?.items) ? digest.items : [];
  const itemsHtml = items
    .map(item => {
      const title = escapeTemplateHtml(item.title || "Story");
      const summary = escapeTemplateHtml(item.summaryShort || "");
      const meta = escapeTemplateHtml(`${item.source || "NewsHub"} • ${item.category || "General"} • ${item.readingTimeMinutes || 1} min`);
      return `<li style="margin-bottom: 12px;"><strong>${title}</strong><br><span style="color:#475569;font-size:13px;">${meta}</span><br><span>${summary}</span></li>`;
    })
    .join("\n");

  const itemsText = items
    .map((item, idx) => `${idx + 1}. ${item.title} (${item.source || "NewsHub"})\n   ${item.summaryShort || ""}`)
    .join("\n\n");

  const subject = `AI NewsHub ${digest?.period === "evening" ? "Evening" : "Morning"} Digest (${items.length} stories)`;
  const { html, text } = renderEmailTemplate(
    "digest",
    {
      subject,
      greeting: digest?.greeting || `Hello ${user?.name || "Reader"}, here is your AI NewsHub Digest.`,
      articleCount: items.length,
      estimatedMinutes: digest?.estimatedMinutes || items.length,
      itemsHtml,
      itemsText,
      appUrl: baseUrl,
      unsubscribeUrl
    },
    { rawHtmlKeys: ["itemsHtml"] }
  );

  return sendMail({
    to: user.email,
    subject,
    html,
    text,
    headers: unsubscribeUrl && unsubscribeUrl !== "#"
      ? { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
      : {}
  });
}

export async function sendBreakingAlertEmail({
  user,
  title,
  message,
  category = "breaking",
  articleUrl = "http://localhost:5000",
  unsubscribeUrl = "#"
}) {
  const categoryLabel =
    category === "breaking" ? "Breaking Alert"
      : category === "replies" ? "Discussion Reply"
      : category === "followed" ? "Followed Topic / Publisher"
      : "AI NewsHub Alert";
  const subject = `[${categoryLabel}] ${title}`;
  const { html, text } = renderEmailTemplate("breakingAlert", {
    subject,
    categoryLabel,
    title,
    message,
    articleUrl,
    unsubscribeUrl
  });

  return sendMail({
    to: user.email,
    subject,
    html,
    text,
    headers: unsubscribeUrl && unsubscribeUrl !== "#"
      ? { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
      : {}
  });
}
