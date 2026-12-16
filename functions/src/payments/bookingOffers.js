/* eslint-disable max-len */
const {HttpsError} = require("firebase-functions/v2/https");
const {requireDocumentId, requireVersion} = require("./paymentRates");
const {normalizeDistrict} = require("../matching/bookingDistrict");
const {normalizeModality} = require("../matching/modality");

const ONLINE = "online";
const NO_CONFIG = Object.freeze({version: 0, online: null, offices: []});

function bookingOffersRef(db, therapistId) {
  return db.doc(`therapists/${therapistId}/booking_offers/current`);
}

function text(value, max) {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result || result.length > max) throw new HttpsError("invalid-argument", "Indica el nombre y la dirección del consultorio.");
  return result;
}

function rateSelection(value) {
  return {rateId: requireDocumentId(value?.rateId), rateVersion: requireVersion(value?.rateVersion)};
}

function normalizeOfferInput(data) {
  if (!Array.isArray(data.offices) || data.offices.length > 12) {
    throw new HttpsError("invalid-argument", "Puedes configurar hasta 12 consultorios.");
  }
  const ids = new Set([ONLINE]);
  const offices = data.offices.map((office) => {
    const id = requireDocumentId(office?.id);
    if (ids.has(id)) throw new HttpsError("invalid-argument", "El identificador de cada consultorio debe ser único.");
    ids.add(id);
    const district = normalizeDistrict(office.district);
    return {id, name: text(office.name, 80), address: text(office.address, 200),
      ...(district.key ? {district: district.name, districtKey: district.key} : {}), ...rateSelection(office)};
  });
  const online = data.online == null ? null : rateSelection(data.online);
  if (!online && !offices.length) throw new HttpsError("invalid-argument", "Configura al menos una modalidad de atención.");
  return {online, offices};
}

function resolveOffer(config, key, modality) {
  const normalized = normalizeModality(modality);
  const selected = normalized === "remoto" && key === ONLINE ? config?.online :
    normalized === "presencial" && key !== ONLINE ? config?.offices?.find((office) => office.id === key) : null;
  if (!selected) throw new HttpsError("failed-precondition", "La modalidad o el consultorio ya no está disponible. Elige otro horario.");
  return {rateId: selected.rateId, districtKey: selected.districtKey || "",
    location: key === ONLINE ? "Terapia Online" : `${selected.name} · ${selected.address}`};
}

function offerForSlot(config, slot) {
  if (!slot?.bookingOfferKey) return null;
  const offer = resolveOffer(config, slot.bookingOfferKey, slot.modality);
  if (offer.location !== slot.location) {
    throw new HttpsError("failed-precondition", "La ubicación del horario cambió. Elige otro horario.");
  }
  return {...offer, key: slot.bookingOfferKey, version: config.version};
}

function assertCompatibleBooking(appointment, slot) {
  if (!appointment.paymentSnapshot || (!appointment.bookingOfferKey && !slot?.bookingOfferKey)) return;
  if (!slot || (appointment.bookingOfferKey && appointment.bookingOfferKey !== slot.bookingOfferKey) ||
      normalizeModality(appointment.modalidad) !== normalizeModality(slot.modality) ||
      appointment.ubicacion !== slot.location) {
    throw new HttpsError("failed-precondition", "Para conservar el precio original, elige otro horario de la misma modalidad y sede.");
  }
}

module.exports = {NO_CONFIG, bookingOffersRef, normalizeOfferInput, resolveOffer, offerForSlot, assertCompatibleBooking};
