// Only accept Microsoft Forms reply links; keep the in-app dialog as fallback.
export function resolveFeedbackFormUrl(value) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
    const shortLink = url.hostname === "forms.office.com" || url.hostname === "forms.cloud.microsoft";
    if (shortLink && /^\/r\/[a-z0-9]+\/?$/i.test(url.pathname)) return url.href;
    if ((shortLink || url.hostname === "forms.microsoft.com") &&
        /^\/Pages\/ResponsePage\.aspx$/i.test(url.pathname) && url.searchParams.get("id")) {
      return url.href;
    }
  } catch {
    // A malformed configuration must not take away existing feedback.
  }
  return undefined;
}
