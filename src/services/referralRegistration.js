const key = "lurems-registration-referral";
const pattern = /^[A-Za-z0-9_-]{43}$/;
let reference = "";

if (window.location.hash.startsWith("#lurems-ref=")) {
  const candidate = window.location.hash.slice("#lurems-ref=".length);
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  if (pattern.test(candidate)) {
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
