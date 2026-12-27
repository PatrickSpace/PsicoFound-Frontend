const {createHash} = require("node:crypto");
const {getFirestore} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {requireVerifiedEmail} = require("../accounts/accessPolicy");
const {formalization37Enabled} = require("./formalization37Qa");

const policyPath = "formalization_37_agreement_policy_qa/current";
const casePath = (reference) => `professional_formalization_37_qa/${reference}`;
const extras = {
  "qa-v1": "Anexo B · Consulta del resultado y descarga de la copia.",
  "qa-v2": "Anexo B · Repetición de la aceptación ante una nueva versión.",
};
const versions = Object.keys(extras);

function agreement(version) {
  if (!versions.includes(version)) return null;
  const text = [
    "Acuerdo de prueba QA · SIN VALOR CONTRACTUAL",
    `Versión: ${version}`,
    "Simulación de lectura, aceptación y descarga para cuentas ficticias.",
    "Aceptación electrónica simulada, sin firma digital certificada.",
    "Anexo A · Revisión documental ficticia y control de acceso en emulador.",
    extras[version],
  ].join("\n\n").concat("\n");
  return {version, text, integrity: digest(text)};
}

function digest(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function currentAgreement(policy) {
  return policy.get("synthetic") === true && policy.get("enabled") === true ?
    agreement(policy.get("version")) : null;
}

function reviewed(item) {
  return item?.synthetic === true && item.status === "approved" &&
    ["identity", "degree", "registration", "license",
      "office", "renipress", "telehealth", "insurance"]
        .every((key) => item.checks?.[key]?.status === "approved");
}

function currentAcceptance(item, document) {
  return Boolean(document && reviewed(item) &&
    item.acceptance?.version === document.version &&
    item.acceptance.integrity === document.integrity &&
    item.acceptance.reviewVersion === item.version);
}

async function formalizationPublicationAllowed(db, read, profile) {
  const reference = profile?.formalization37Reference;
  if (!reference) return true;
  if (!formalization37Enabled(db)) return false;
  const [item, policy] = await Promise.all([
    read(db.doc(casePath(reference))), read(db.doc(policyPath)),
  ]);
  const saved = item.data();
  return saved?.uid === profile.uid &&
    saved?.acceptance?.version === profile.formalization37Version &&
    currentAcceptance(saved, currentAgreement(policy));
}

async function requireFormalizationPublication(db, read, profile) {
  if (!await formalizationPublicationAllowed(db, read, profile)) {
    throw new HttpsError("failed-precondition",
        "El profesional debe aceptar el acuerdo de prueba vigente.",
        {reason: "formalization_37_agreement_required"});
  }
}

function activationProfile(data, uid, reference, version) {
  return {uid, formalization37Reference: reference,
    formalization37Version: version,
    nombre: data.professionalName, description: data.professionalSummary,
    modalidades: data.modalities, especialidades: data.specialties,
    enfoques: data.approaches, direccion: data.practiceLocation || "",
    licenseNumber: data.licenseNumber, activo: true, setupVersion: 1,
    acceptingBookings: false, bookingSettingsVersion: 0};
}

async function manageFormalization37Agreement(request) {
  const db = getFirestore();
  if (!formalization37Enabled(db)) {
    throw new HttpsError("failed-precondition", "Acuerdo solo en QA local.");
  }
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  requireVerifiedEmail(request.auth);
  const {uid} = request.auth;
  const input = request.data || {};
  const actions = {status: [], accept: ["version", "integrity", "confirmed"],
    copy: ["version"]};
  const {action, version, integrity, confirmed} = input;
  if (typeof action !== "string" || !Object.hasOwn(actions, action) ||
      Object.keys(input).some((key) => key !== "action" &&
        !actions[action].includes(key)) ||
      (action !== "status" && !versions.includes(version)) ||
      (action === "accept" && (confirmed !== true ||
        typeof integrity !== "string" || !/^[a-f0-9]{64}$/.test(integrity)))) {
    throw new HttpsError("invalid-argument", "Revisa la aceptación de prueba.");
  }

  return db.runTransaction(async (tx) => {
    const ownerRef = db.doc(`users/${uid}`);
    const owner = (await tx.get(ownerRef)).data();
    const reference = owner?.latestPsychologistRequestId;
    if (!reference ||
        (owner.accountStatus && owner.accountStatus !== "active")) {
      throw new HttpsError("permission-denied", "Solicitud no disponible.");
    }
    const caseRef = db.doc(casePath(reference));
    const applicationRef = db.doc(`psychologist_requests/${reference}`);
    const [application, review, policy] = await tx.getAll(
        applicationRef, caseRef, db.doc(policyPath));
    const item = review.data();
    const data = application.data();
    if (data?.formalization37Qa !== true || data.userUid !== uid ||
        item?.synthetic !== true || item.uid !== uid) {
      if (action === "status") return {enrolled: false};
      throw new HttpsError("permission-denied", "Solicitud no disponible.");
    }

    const current = currentAgreement(policy);
    const accepted = currentAcceptance(item, current);
    if (action === "status") {
      const history = await tx.get(caseRef.collection("agreement_receipts"));
      return {enrolled: true, review: item.status,
        agreement: reviewed(item) ? current : null, accepted,
        copies: history.docs.filter((record) => record.get("actorUid") === uid)
            .map((record) => record.id)};
    }
    const receiptRef = caseRef.collection("agreement_receipts").doc(version);
    const receipt = await tx.get(receiptRef);
    if (action === "copy") {
      const saved = receipt.data();
      if (saved?.actorUid !== uid || saved.version !== version ||
          typeof saved.text !== "string" ||
          digest(saved.text) !== saved.integrity) {
        throw new HttpsError("permission-denied", "Copia no disponible.");
      }
      return {version, text: saved.text, integrity: saved.integrity,
        reference: saved.reference, acceptedAtMs: saved.acceptedAtMs};
    }
    if (!reviewed(item) || !current || version !== current.version ||
        integrity !== current.integrity ||
        versions.indexOf(item.acceptance?.version) >
          versions.indexOf(version)) {
      throw new HttpsError("failed-precondition",
          "Revisa el estado y vuelve a consultar la versión vigente.");
    }
    if (accepted && receipt.get("actorUid") === uid) {
      return {accepted: true, reference: receipt.get("reference")};
    }
    if (receipt.exists) {
      throw new HttpsError("failed-precondition",
          "La aceptación anterior requiere revisión de soporte QA.");
    }
    const profiles = await tx.get(db.collection("therapists")
        .where("uid", "==", uid).limit(2));
    const profileRef = db.doc(`therapists/${reference}`);
    const first = data.status === "pending" && !owner.professionalProfileId &&
      owner.professionalAccessStatus === "pending" && profiles.empty;
    const renewal = data.status === "approved" && item.acceptance &&
      owner.professionalAccessStatus === "approved" &&
      owner.professionalProfileId === reference &&
      profiles.size === 1 && profiles.docs[0].id === reference &&
      profiles.docs[0].get("formalization37Reference") === reference;
    if (!first && !renewal) {
      throw new HttpsError("failed-precondition", "Estado de perfil inválido.");
    }
    const receiptId = `${reference}/${version}`;
    tx.create(receiptRef, {actorUid: uid, reference: receiptId, version,
      text: current.text, integrity, reviewVersion: item.version,
      acceptedAtMs: Date.now()});
    tx.update(caseRef, {acceptance: {version, integrity,
      reviewVersion: item.version}});
    if (first) {
      tx.set(db.doc("formalization_37_agreement_policy_qa/publication"),
          {synthetic: true}, {merge: true});
      tx.create(profileRef, activationProfile(data, uid, reference, version));
      const roles = Array.isArray(owner.roles) ? owner.roles : [];
      tx.update(ownerRef, {roles: [...new Set([...roles, "psychologist"])],
        rol: "psicologo", professionalAccessStatus: "approved",
        professionalProfileId: reference});
      tx.update(applicationRef, {status: "approved", therapistId: reference});
    } else {
      tx.update(profileRef, {formalization37Version: version});
    }
    return {accepted: true, reference: receiptId};
  });
}

module.exports = {manageFormalization37Agreement,
  formalizationPublicationAllowed, requireFormalizationPublication};
