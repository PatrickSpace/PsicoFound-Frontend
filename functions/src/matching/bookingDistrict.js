const {HttpsError} = require("firebase-functions/v2/https");
const {normalizeKey} = require("./criteria");

function normalizeDistrict(value) {
  if (value === undefined || value === null ||
      value === "") return {name: "", key: ""};
  if (typeof value !== "string") throw invalidDistrict();
  const name = value.trim().replace(/\s+/gu, " ");
  if (!name) return {name: "", key: ""};
  if (name.length < 2 || name.length > 60 ||
      !/^\p{L}[\p{L}\p{M}'’ .-]*\p{L}$/u.test(name)) {
    throw invalidDistrict();
  }
  return {name, key: normalizeKey(name)};
}

function invalidDistrict() {
  return new HttpsError("invalid-argument",
      "Ingresa solo el nombre del distrito, sin dirección ni número.");
}

module.exports = {normalizeDistrict};
