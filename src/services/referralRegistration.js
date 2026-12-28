const key = "lurems-registration-referral";
const pattern = /^[A-Za-z0-9_-]{43}$/;
let reference = "";

if (window.location.hash.startsWith("#lurems-ref=")) {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const candidate = params.get("lurems-ref");
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  if (params.getAll("lurems-ref").length === 1 && pattern.test(candidate || "")) {
    reference = candidate;
    try { sessionStorage.setItem(key, candidate); } catch { /* Optional storage. */ }
  }
}

export function registrationReferral() {
  try { reference ||= sessionStorage.getItem(key) || ""; } catch { /* Optional storage. */ }
  return pattern.test(reference) ? reference : "";
}

export function clearRegistrationReferral() {
  reference = "";
  try { sessionStorage.removeItem(key); } catch { /* Optional storage. */ }
}

export async function reportReferralAppArrival() {
  if (import.meta.env.VITE_REFERRAL_FUNNEL_P1 !== "true") return;
  const referral = registrationReferral();
  if (!referral) return;
  const endpoint = import.meta.env.VITE_REFERRAL_FUNNEL_ENDPOINT || "https://lurems.lat/r/__funnel";
  try {
    await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "app", referral }), credentials: "omit", referrerPolicy: "no-referrer" });
  } catch { /* The referral remains available for registration. */ }
}
