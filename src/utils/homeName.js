export function resolveHomeName({ uid, loadedForUid, profile, defaultName }) {
  const savedName = uid && loadedForUid === uid && typeof profile?.nombre === "string"
    ? profile.nombre.trim()
    : "";
  return savedName || defaultName;
}
