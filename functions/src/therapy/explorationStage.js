/* eslint-disable max-len */
const {HttpsError} = require("firebase-functions/v2/https");
const {isOpenAppointment} = require("../appointments/appointmentDomain");

const EXPLORATION = "exploracion";
const REGULAR = "regular";

function explorationEnabled(env = process.env) {
  return env.ENABLE_EXPLORATORY_SESSIONS === "true";
}

// Clinical stage is separate from the operational state (active/paused/cancelled).
function bookingStage(therapy) {
  return therapy ? (therapy.etapaTerapeutica === EXPLORATION ? EXPLORATION : REGULAR) :
    (explorationEnabled() ? EXPLORATION : REGULAR);
}

function assertCanStartRegular(therapy) {
  if (therapy.estado !== "activo" || therapy.etapaTerapeutica !== EXPLORATION) {
    throw new HttpsError("failed-precondition", "Solo puedes cerrar la exploración de una terapia abierta.");
  }
  const appointments = Array.isArray(therapy.citas) ? therapy.citas : [];
  if (!appointments.some((cita) => cita.tipoSesion === EXPLORATION && cita.estado === "realizada")) {
    throw new HttpsError("failed-precondition", "Registra al menos una sesión exploratoria realizada antes de cerrar la etapa.");
  }
  if (appointments.some((cita) => isOpenAppointment(cita.estado))) {
    throw new HttpsError("failed-precondition", "Resuelve la cita abierta antes de cerrar la etapa. Su precio no se modificará.");
  }
}

module.exports = {EXPLORATION, REGULAR, explorationEnabled, bookingStage, assertCanStartRegular};
