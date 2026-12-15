export function loginErrorMessage(error, provider) {
  const code = error?.code || "";
  const providerLabel = provider === "microsoft" ? "Microsoft" : "Google";
  if (provider && code === "auth/account-exists-with-different-credential") {
    return "Ya existe una cuenta con ese correo. Inicia sesión con tu método original.";
  }
  if (provider && code === "auth/operation-not-allowed") {
    return `El acceso con ${providerLabel} todavía no está habilitado. Usa otro método.`;
  }
  if (provider && code === "auth/unauthorized-domain") {
    return `Esta dirección no está autorizada para iniciar sesión con ${providerLabel}. Usa otro método.`;
  }
  if (provider && code === "auth/popup-blocked") {
    return `Permite las ventanas emergentes para iniciar sesión con ${providerLabel}.`;
  }
  if (provider && code.includes("popup-closed")) {
    return `La ventana de ${providerLabel} se cerró antes de completar el acceso.`;
  }
  if (!provider && (code.includes("invalid-credential") || code.includes("wrong-password"))) {
    return "El correo o la contraseña no son correctos.";
  }
  if (code.includes("too-many-requests")) {
    return "Se realizaron demasiados intentos. Espera un momento o recupera tu contraseña.";
  }
  return "No pudimos iniciar sesión. Revisa tu conexión e intenta nuevamente.";
}
