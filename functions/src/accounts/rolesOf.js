/* eslint-disable max-len */
function rolesOf(user = {}) {
  const aliases = {"paciente": "patient", "psicologo": "psychologist", "psicólogo": "psychologist", "psicóloga": "psychologist", "psicofound-admin": "admin"};
  return [...new Set([...(Array.isArray(user.roles) ? user.roles : []), user.rol, user.role].filter(Boolean).map((role) => aliases[role] || role))];
}
module.exports = {rolesOf};
