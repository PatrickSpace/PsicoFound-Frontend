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

function licenseState(item, now = Date.now()) {
  const review = item?.license37;
  if (review?.outcome === "lost") return "lost";
  return review?.outcome === "valid" && now < review.expiresAt?.toMillis() ?
    "valid" : "expired";
}

async function publicationRestriction(db, read, profile) {
  const reference = profile?.formalization37Reference;
  if (!reference) return null;
  if (!formalization37Enabled(db)) return "agreement_required";
  const [item, policy, privacy] = await Promise.all([
    read(db.doc(casePath(reference))), read(db.doc(policyPath)),
    read(db.doc(`privacy_17_professionals/${reference}`)),
  ]);
  const saved = item.data();
  if (saved?.uid !== profile.uid) return "agreement_required";
  if (privacy.exists && privacy.get("status") !== "active") {
    return "exit_active";
  }
  if (["suspension", "termination"].includes(saved.conductRestriction)) {
    return "conduct_restriction";
  }
  const license = licenseState(saved);
  if (license !== "valid") return `license_${license}`;
  return saved.acceptance?.version === profile.formalization37Version &&
    currentAcceptance(saved, currentAgreement(policy)) ?
    null : "agreement_required";
}

async function formalizationPublicationAllowed(db, read, profile) {
  return await publicationRestriction(db, read, profile) === null;
}

async function requireFormalizationPublication(db, read, profile) {
  const reason = await publicationRestriction(db, read, profile);
  if (reason) {
    const messages = {
      agreement_required: "El profesional debe aceptar el acuerdo vigente.",
      exit_active: "El profesional está en proceso de baja o cierre.",
      conduct_restriction: "El perfil tiene una restricción administrativa.",
    };
    const message = messages[reason] ??
      "La habilitación profesional requiere revisión administrativa.";
    throw new HttpsError("failed-precondition", message,
        {reason: `formalization_37_${reason}`});
  }
}

async function requireFormalizationBooking(db, read, profile) {
  await requireFormalizationPublication(db, read, profile);
  const reference = profile?.formalization37Reference;
  if (!reference || !formalization37Enabled(db)) return;
  const path = `formalization_37_preventive_qa/${reference}`;
  const measure = (await read(db.doc(path))).data();
  if (measure?.synthetic === true && measure.subjectUid === profile.uid &&
      Number.isSafeInteger(measure.untilMs) && Date.now() < measure.untilMs) {
    throw new HttpsError("failed-precondition",
        "El profesional no está disponible para nuevas citas.",
        {reason: "formalization_37_preventive_booking"});
  }
}

async function requireCare37(db, read, profile) {
  const reference = profile?.formalization37Reference;
  if (reference && db.projectId === "demo-lurems-followup") {
    const item = (await read(db.doc(casePath(reference)))).data();
    if (item?.uid === profile.uid && licenseState(item) === "lost") {
      throw new HttpsError("failed-precondition",
          "Atención bloqueada. La cita requiere revisión operativa.",
          {reason: "formalization_37_license_lost"});
    }
  }
}

async function getFormalization37Meeting(request) {
  const db = getFirestore();
  if (!formalization37Enabled(db)) {
    throw new HttpsError("failed-precondition", "Enlace solo en QA local.");
  }
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  requireVerifiedEmail(request.auth);
  const {appointmentId} = request.data || {};
  const id = (value) => typeof value === "string" &&
    /^[A-Za-z0-9_-]{1,160}$/.test(value);
  const denied = () => new HttpsError(
      "permission-denied", "Cita no disponible.");
  if (!id(appointmentId)) throw denied();
  return db.runTransaction(async (tx) => {
    const appointment = (await tx.get(db.doc(`citas/${appointmentId}`))).data();
    if (!id(appointment?.terapeutaId) || !id(appointment.terapiaId) ||
        appointment.estado !== "confirmada") throw denied();
    const [therapist, therapy, user] = await tx.getAll(
        db.doc(`therapists/${appointment.terapeutaId}`),
        db.doc(`terapias/${appointment.terapiaId}`),
        db.doc(`users/${request.auth.uid}`),
    );
    if (!user.exists || (user.get("accountStatus") &&
        user.get("accountStatus") !== "active") ||
        therapy.get("terapeutaId") !== appointment.terapeutaId ||
        therapy.get("pacienteUid") !== appointment.pacienteUid ||
        ![appointment.pacienteUid, therapist.get("uid")]
            .includes(request.auth.uid)) throw denied();
    await requireCare37(db, (ref) => tx.get(ref), therapist.data());
    const url = appointment.meetingUrl;
    if (typeof url !== "string" || !/^https:\/\//i.test(url)) throw denied();
    return {url};
  });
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
        agreement: reviewed(item) && licenseState(item) === "valid" ?
          current : null, accepted,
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
    if (!reviewed(item) || licenseState(item) !== "valid" ||
        !current || version !== current.version ||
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
  formalizationPublicationAllowed, requireFormalizationPublication,
  requireFormalizationBooking,
  requireCare37, getFormalization37Meeting};
