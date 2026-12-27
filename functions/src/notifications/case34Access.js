const {fingerprint} = require("../payments/commercialPolicy");

const caseTitles = Object.freeze({
  assigned: "Caso asignado", reply: "Nueva respuesta en un caso",
  resolved: "Caso resuelto",
});

async function caseNoticeCode(tx, db, uid, mode, notice) {
  if (process.env.ENABLE_CASE_34_NOTIFICATIONS_QA !== "true" ||
      process.env.ENABLE_CASE_34_QA !== "true") return null;
  const {caseId, kind} = notice.case34 || {};
  if (typeof caseId !== "string" || !/^[a-f0-9]{64}$/.test(caseId) ||
      !Object.hasOwn(caseTitles, kind)) return null;
  const row = (await tx.get(db.doc(`case_34_cases_qa/${caseId}`))).data();
  if (row?.ownerKey !== fingerprint({uid, profile: mode}) ||
      row.profile !== mode || !/^QA-[A-F0-9]{16}$/.test(row.code)) return null;
  if (mode === "psychologist") {
    const user = (await tx.get(db.doc(`users/${uid}`))).data();
    const profiles = await tx.get(db.collection("therapists")
        .where("uid", "==", uid).limit(2));
    const item = profiles.docs[0];
    if (profiles.size !== 1 || item.get("activo") === false ||
        (user?.professionalAccessStatus != null &&
          user.professionalAccessStatus !== "approved") ||
        (user?.professionalProfileId &&
          user.professionalProfileId !== item.id)) {
      return null;
    }
    const privacy = await tx.get(db.collection("privacy_17_professionals")
        .doc(item.id));
    if (privacy.exists && privacy.get("status") !== "active") return null;
  }
  return row.code;
}

module.exports = {caseNoticeCode, caseTitles};
