const {FieldValue, getFirestore} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {privacyEnabled} = require("../accounts/privacy17Gate");
const {context} = require("./followupHandlers");

const allowedSections = new Set(["diary", "goals", "summaries"]);
const isId = (value) => typeof value === "string" &&
  /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const eligibleOrigin = (origin, target) =>
  origin?.pacienteUid === target.pacienteUid &&
  origin.terapeutaId && origin.terapeutaId !== target.terapeutaId &&
  ["finalizado", "cancelado"].includes(origin.estado);
const deny = () => new HttpsError(
    "permission-denied", "El antecedente no está disponible.",
);

async function readSection(db, tx, pointer, section) {
  const collections = {
    diary: "emotional_checkins", goals: "therapy_goals", summaries: "citas",
  };
  let query = db.collection(collections[section])
      .where("terapiaId", "==", pointer.previousTherapyId)
      .where("pacienteUid", "==", pointer.patientUid);
  if (section === "summaries") query = query.where("estado", "==", "realizada");
  const docs = await tx.get(query.limit(50));
  return docs.docs.flatMap((doc) => {
    const data = doc.data();
    if (section === "diary") {
      return [{id: doc.id, mood: data.mood || "", note: data.note || ""}];
    }
    if (section === "goals") return [{id: doc.id, title: data.title || ""}];
    return typeof data.sessionSummary === "string" && data.sessionSummary ?
      [{id: doc.id, summary: data.sessionSummary}] : [];
  });
}

async function managePrivacy17Continuity(request) {
  const data = request.data || {};
  const professionalMode = data.action === "read";
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    if (!await privacyEnabled(db, tx)) {
      throw new HttpsError("failed-precondition", "Continuidad QA inactiva.");
    }
    const {therapy, uid} = await context({
      ...request, data: {mode: professionalMode ? "psychologist" : "patient"},
    }, tx, data.therapyId);
    if (therapy.estado !== "activo") throw deny();
    const ref = db.doc(`privacy_17_continuity/${therapy.id}`);
    const pointer = (await tx.get(ref)).data();
    const bound = pointer?.patientUid === therapy.pacienteUid &&
      pointer.targetTherapistId === therapy.terapeutaId &&
      isId(pointer.previousTherapyId);
    const origin = bound ? (await tx.get(db.doc(
        `terapias/${pointer.previousTherapyId}`,
    ))).data() : null;
    const valid = bound && eligibleOrigin(origin, therapy);
    const sections = valid && Array.isArray(pointer.sections) ?
      pointer.sections.filter((section) => allowedSections.has(section)) : [];
    if (professionalMode) {
      const [user, professional] = await tx.getAll(
          db.doc(`users/${uid}`), db.doc(`therapists/${therapy.terapeutaId}`),
      );
      const profile = user.data() || {};
      if (!(profile.roles?.includes("psychologist") ||
          profile.rol === "psicologo") ||
          ![undefined, true].includes(professional.data()?.activo)) {
        throw deny();
      }
      const result = Object.fromEntries(await Promise.all(sections.map(
          async (section) => [
            section, await readSection(db, tx, pointer, section),
          ],
      )));
      return {sections: result};
    }

    if (data.action === "status") {
      const affected = await tx.get(db.collection(
          `privacy_17_patients/${uid}/affected`,
      ).limit(100));
      const options = [];
      for (const entry of affected.docs) {
        if (!isId(entry.id) ||
            entry.data().status !== "eligible_for_matching") {
          continue;
        }
        const source = (await tx.get(db.doc(`terapias/${entry.id}`))).data();
        if (eligibleOrigin(source, therapy)) {
          options.push({
            id: entry.id, name: source.terapeutaNombre || "Terapia anterior",
          });
        }
      }
      return {
        options, sections,
        previousTherapyId: valid ? pointer.previousTherapyId : "",
        revision: pointer?.revision || 0,
      };
    }
    if (data.action !== "save" || data.confirm !== true ||
        !Array.isArray(data.sections) ||
        data.sections.length > allowedSections.size ||
        data.sections.some((section) => !allowedSections.has(section)) ||
        !isId(data.previousTherapyId)) {
      throw new HttpsError("invalid-argument", "Confirma los antecedentes.");
    }
    if (data.revision !== (pointer?.revision || 0)) {
      throw new HttpsError("aborted", "Revisa la configuración actualizada.");
    }
    const [previous, eligibility] = await tx.getAll(
        db.doc(`terapias/${data.previousTherapyId}`),
        db.doc(`privacy_17_patients/${uid}/affected/${data.previousTherapyId}`),
    );
    if (!eligibleOrigin(previous.data(), therapy) ||
        eligibility.data()?.status !== "eligible_for_matching") throw deny();
    const revision = (pointer?.revision || 0) + 1;
    const updatedAt = FieldValue.serverTimestamp();
    const next = {
      patientUid: uid, previousTherapyId: previous.id,
      targetTherapistId: therapy.terapeutaId, reason: "professional_exit",
      sections: [...new Set(data.sections)], revision, updatedAt,
    };
    tx.set(ref, next);
    tx.create(ref.collection("revisions").doc(String(revision)), next);
    return {sections: next.sections, previousTherapyId: previous.id, revision};
  });
}

module.exports = {managePrivacy17Continuity};
