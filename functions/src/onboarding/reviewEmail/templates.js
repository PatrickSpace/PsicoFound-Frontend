/* eslint-disable max-len */
const {readFileSync} = require("node:fs");
const {join} = require("node:path");

const templateVersion = 1;
const templates = Object.fromEntries(
    Object.entries({approved: "aprobado", rejected: "rechazado"}).map(
        ([decision, suffix]) => {
          const path = join(__dirname, "templates", `psicologo-${suffix}`);
          const [subjectLine, , , ...body] =
            readFileSync(`${path}.txt`, "utf8").split("\n");
          return [decision, {
            subject: subjectLine.replace(/^Asunto: /, ""),
            text: body.join("\n"),
            html: readFileSync(`${path}.html`, "utf8"),
          }];
        },
    ),
);

function escapeHtml(value) {
  const entities = {"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"};
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

function renderReviewEmail(event, origin) {
  const site = new URL(origin);
  if (site.protocol !== "https:" || site.href !== `${site.origin}/` ||
      !templates[event.decision] || event.templateVersion !== templateVersion) {
    throw new Error("Invalid professional email template configuration");
  }
  const template = templates[event.decision];
  const values = {
    LOGO_URL: new URL("/brand/lurems-logo-principal-transparent.png", site).href,
    HERO_URL: "https://lurems.lat/brand/lurems-hero-1200.jpg",
    ACCOUNT_URL: new URL("/onboarding?revision=profesional", site).href,
    REVIEW_DATE: new Intl.DateTimeFormat("es-PE", {
      dateStyle: "long", timeZone: "America/Lima",
    }).format(event.reviewedAt.toDate()),
  };
  const render = (source, transform) => source.replace(/\{\{([A-Z_]+)\}\}/g,
      (_, key) => transform(values[key]));
  return {
    subject: template.subject,
    text: render(template.text, (value) => value),
    html: render(template.html, escapeHtml),
  };
}

module.exports = {templateVersion, renderReviewEmail, escapeHtml};
