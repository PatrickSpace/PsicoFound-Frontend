const {FieldPath, FieldValue, getFirestore} =
  require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {privacyEnabled, enforcePrivacyBooking} =
  require("../accounts/privacy17Gate");
const {context} = require("./followupHandlers");

const allowedSections = new Set(["diary", "goals", "summaries"]);
const isId = (value) => typeof value === "string" &&
  /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const eligibleOrigin = (origin, target) =>
  origin?.pacienteUid === target.pacienteUid &&
  origin.terapeutaId && origin.terapeutaId !== target.terapeutaId &&
  ["finalizado", "cancelado"].includes(origin.estado);
const eligibleGoal = (row, uid, therapyId, therapistId) =>
  row && row.pacienteUid === uid && row.terapiaId === therapyId &&
  row.terapeutaId === therapistId && row.archived !== true &&
  row.status !== "archived" && typeof row.title === "string" &&
  row.title.trim().length > 0 &&
  Number.isSafeInteger(row.version) && row.version > 0;
const eligibleSummary = (row, uid, therapyId, therapistId) =>
  row && row.pacienteUid === uid && row.terapiaId === therapyId &&
  row.terapeutaId === therapistId && row.estado === "realizada" &&
  row.archived !== true && row.status !== "archived" &&
  typeof row.sessionSummary === "string" && row.sessionSummary.trim() &&
  Number.isSafeInteger(row.version) && row.version > 0;
const deny = () => new HttpsError(
    "permission-denied", "El antecedente no está disponible.",
);

async function readSection(db, tx, pointer, section) {
  const collections = {
    diary: "emotional_checkins", goals: "therapy_goals", summaries: "citas",
  };
  if (section === "diary" &&
      process.env.ENABLE_PRIVACY17_GRANULAR_DIARY_QA === "true") {
    if (pointer.diarySelectionVersion !== 1 ||
        !Array.isArray(pointer.diaryEntryIds) ||
        pointer.diaryEntryIds.length > 50 ||
        pointer.diaryEntryIds.some((id) => !isId(id))) return [];
    const refs = pointer.diaryEntryIds.map((id) =>
      db.collection("therapy_diary_entries").doc(id));
    const docs = refs.length ? await tx.getAll(...refs) : [];
    return docs.flatMap((doc) => {
      const data = doc.data();
      if (!data || data.pacienteUid !== pointer.patientUid ||
          data.terapiaId !== pointer.previousTherapyId ||
          data.terapeutaId !== pointer.originTherapistId ||
          data.archived === true || !Array.isArray(data.emotions)) return [];
      const emotions = data.emotions.map(({mood, intensity}) =>
        ({mood, intensity}));
      return [{id: doc.id, emotions}];
    });
  }
  if (section === "goals" &&
      process.env.ENABLE_PRIVACY17_GRANULAR_GOALS_QA === "true") {
    if (pointer.goalSelectionVersion !== 1 ||
        !Array.isArray(pointer.goalSelections) ||
        pointer.goalSelections.length > 50 ||
        pointer.goalSelections.some((item) => !isId(item?.id) ||
          !Number.isSafeInteger(item.version) || item.version < 1)) return [];
    const refs = pointer.goalSelections.map(({id}) =>
      db.collection("therapy_goals").doc(id));
    const docs = refs.length ? await tx.getAll(...refs) : [];
    return docs.flatMap((doc, index) => {
      const row = doc.data();
      if (!eligibleGoal(row, pointer.patientUid, pointer.previousTherapyId,
          pointer.originTherapistId) ||
          row.version !== pointer.goalSelections[index].version) return [];
      return [{id: doc.id, title: row.title}];
    });
  }
  if (section === "summaries" &&
      process.env.ENABLE_PRIVACY17_GRANULAR_SUMMARIES_QA === "true") {
    if (pointer.summarySelectionVersion !== 1 ||
        !Array.isArray(pointer.summarySelections) ||
        pointer.summarySelections.length > 50 ||
        pointer.summarySelections.some((item) => !isId(item?.id) ||
          !Number.isSafeInteger(item.version) || item.version < 1)) return [];
    const refs = pointer.summarySelections.map(({id}) =>
      db.collection("citas").doc(id));
    const docs = refs.length ? await tx.getAll(...refs) : [];
    return docs.flatMap((doc, index) => {
      const row = doc.data();
      if (!eligibleSummary(row, pointer.patientUid, pointer.previousTherapyId,
          pointer.originTherapistId) ||
          row.version !== pointer.summarySelections[index].version) return [];
      return [{id: doc.id, summary: row.sessionSummary}];
    });
  }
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
    if (process.env.ENABLE_PRIVACY17_GRANULAR_DIARY_QA === "true" ||
        process.env.ENABLE_PRIVACY17_GRANULAR_GOALS_QA === "true" ||
        process.env.ENABLE_PRIVACY17_GRANULAR_SUMMARIES_QA === "true") {
      await enforcePrivacyBooking(
          db, tx, therapy.pacienteUid, therapy.terapeutaId);
    }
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
      if ((process.env.ENABLE_PRIVACY17_GRANULAR_DIARY_QA === "true" ||
          process.env.ENABLE_PRIVACY17_GRANULAR_GOALS_QA === "true" ||
          process.env.ENABLE_PRIVACY17_GRANULAR_SUMMARIES_QA === "true") &&
          valid) {
        const eligibility = await tx.get(db.doc(
            `privacy_17_patients/${pointer.patientUid}/affected/` +
            pointer.previousTherapyId,
        ));
        if (eligibility.get("status") !== "eligible_for_matching") throw deny();
      }
      const result = Object.fromEntries(await Promise.all(sections.map(
          async (section) => [
            section, await readSection(db, tx,
                {...pointer, originTherapistId: origin?.terapeutaId}, section),
          ],
      )));
      return {sections: result};
    }

    if (data.action === "goals") {
      if (process.env.ENABLE_PRIVACY17_GRANULAR_GOALS_QA !== "true" ||
          !isId(data.previousTherapyId)) throw deny();
      const [source, eligibility] = await tx.getAll(
          db.doc(`terapias/${data.previousTherapyId}`),
          db.doc(`privacy_17_patients/${uid}/affected/` +
            data.previousTherapyId));
      if (!eligibleOrigin(source.data(), therapy) ||
          eligibility.get("status") !== "eligible_for_matching") throw deny();
      let query = db.collection("therapy_goals").where("pacienteUid", "==", uid)
          .where("terapiaId", "==", data.previousTherapyId)
          .where("terapeutaId", "==", source.get("terapeutaId"))
          .orderBy(FieldPath.documentId());
      let cursorMissing = false;
      if (data.cursor != null) {
        if (!isId(data.cursor)) throw deny();
        const cursor = await tx.get(db.collection("therapy_goals")
            .doc(data.cursor));
        const row = cursor.data();
        if (!row) cursorMissing = true;
        else {
          if (row.pacienteUid !== uid ||
              row.terapiaId !== data.previousTherapyId ||
              row.terapeutaId !== source.get("terapeutaId")) throw deny();
          query = query.startAfter(cursor);
        }
      }
      const records = await tx.get(query.limit(51));
      return {items: records.docs.slice(0, 50).flatMap((doc) => {
        const row = doc.data();
        return eligibleGoal(row, uid, data.previousTherapyId,
            source.get("terapeutaId")) ?
          [{id: doc.id, title: row.title, version: row.version}] : [];
      }), nextCursor: records.size > 50 ? records.docs[49].id : null,
      cursorMissing};
    }
    if (data.action === "summaries") {
      if (process.env.ENABLE_PRIVACY17_GRANULAR_SUMMARIES_QA !== "true" ||
          !isId(data.previousTherapyId)) throw deny();
      const [source, eligibility] = await tx.getAll(
          db.doc(`terapias/${data.previousTherapyId}`),
          db.doc(`privacy_17_patients/${uid}/affected/` +
            data.previousTherapyId));
      if (!eligibleOrigin(source.data(), therapy) ||
          eligibility.get("status") !== "eligible_for_matching") throw deny();
      let query = db.collection("citas").where("pacienteUid", "==", uid)
          .where("terapiaId", "==", data.previousTherapyId)
          .where("terapeutaId", "==", source.get("terapeutaId"))
          .orderBy(FieldPath.documentId());
      let cursorMissing = false;
      if (data.cursor != null) {
        if (!isId(data.cursor)) throw deny();
        const cursor = await tx.get(db.collection("citas")
            .doc(data.cursor));
        const row = cursor.data();
        if (!row) cursorMissing = true;
        else {
          if (row.pacienteUid !== uid ||
              row.terapiaId !== data.previousTherapyId ||
              row.terapeutaId !== source.get("terapeutaId")) throw deny();
          query = query.startAfter(cursor);
        }
      }
      const records = await tx.get(query.limit(51));
      return {items: records.docs.slice(0, 50).flatMap((doc) => {
        const row = doc.data();
        return eligibleSummary(row, uid, data.previousTherapyId,
            source.get("terapeutaId")) ?
          [{id: doc.id, summary: row.sessionSummary,
            version: row.version}] : [];
      }), nextCursor: records.size > 50 ? records.docs[49].id : null,
      cursorMissing};
    }
    if (data.action === "entries") {
      if (process.env.ENABLE_PRIVACY17_GRANULAR_DIARY_QA !== "true" ||
          !isId(data.previousTherapyId)) throw deny();
      const [source, eligibility] = await tx.getAll(
          db.doc(`terapias/${data.previousTherapyId}`),
          db.doc(`privacy_17_patients/${uid}/affected/` +
            data.previousTherapyId));
      if (!eligibleOrigin(source.data(), therapy) ||
          eligibility.get("status") !== "eligible_for_matching") throw deny();
      let query = db.collection("therapy_diary_entries")
          .where("pacienteUid", "==", uid)
          .where("terapiaId", "==", data.previousTherapyId)
          .where("terapeutaId", "==", source.get("terapeutaId"))
          .orderBy(FieldPath.documentId());
      let cursorMissing = false;
      if (data.cursor != null) {
        if (!isId(data.cursor)) throw deny();
        const cursor = await tx.get(db.collection("therapy_diary_entries")
            .doc(data.cursor));
        const row = cursor.data();
        if (!row) {
          cursorMissing = true;
        } else {
          if (row.pacienteUid !== uid ||
              row.terapiaId !== data.previousTherapyId ||
              row.terapeutaId !== source.get("terapeutaId")) throw deny();
          query = query.startAfter(cursor);
        }
      }
      const records = await tx.get(query.limit(51));
      return {items: records.docs.slice(0, 50).flatMap((doc) => {
        const row = doc.data();
        if (row.archived === true ||
            row.terapeutaId !== source.get("terapeutaId") ||
            !Array.isArray(row.emotions)) return [];
        return [{id: doc.id, createdAtMs: row.createdAt?.toMillis?.() ?? null,
          emotions: row.emotions.map(({mood, intensity}) =>
            ({mood, intensity}))}];
      }), nextCursor: records.size > 50 ? records.docs[49].id : null,
      cursorMissing};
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
        ...(process.env.ENABLE_PRIVACY17_GRANULAR_DIARY_QA === "true" ? {
          granularDiary: true,
          diaryEntryIds: valid && pointer?.diarySelectionVersion === 1 &&
            Array.isArray(pointer.diaryEntryIds) ? pointer.diaryEntryIds : [],
        } : {}),
        ...(process.env.ENABLE_PRIVACY17_GRANULAR_GOALS_QA === "true" ? {
          granularGoals: true,
          goalSelections: valid && pointer?.goalSelectionVersion === 1 &&
            Array.isArray(pointer.goalSelections) ? pointer.goalSelections : [],
        } : {}),
        ...(process.env.ENABLE_PRIVACY17_GRANULAR_SUMMARIES_QA === "true" ? {
          granularSummaries: true,
          summarySelections: valid && pointer?.summarySelectionVersion === 1 &&
            Array.isArray(pointer.summarySelections) ?
              pointer.summarySelections : [],
        } : {}),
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
    const granular = process.env.ENABLE_PRIVACY17_GRANULAR_DIARY_QA === "true";
    if (granular && data.sections.includes("diary")) {
      if (!Array.isArray(data.diaryEntryIds) ||
          data.diaryEntryIds.length > 50 ||
          data.diaryEntryIds.some((id) => !isId(id)) ||
          new Set(data.diaryEntryIds).size !== data.diaryEntryIds.length) {
        throw new HttpsError("invalid-argument",
            "Selecciona entradas válidas.");
      }
      const refs = data.diaryEntryIds.map((id) =>
        db.collection("therapy_diary_entries").doc(id));
      const docs = refs.length ? await tx.getAll(...refs) : [];
      if (docs.some((doc) => !doc.exists || doc.get("pacienteUid") !== uid ||
          doc.get("terapiaId") !== data.previousTherapyId ||
          doc.get("terapeutaId") !== previous.data()?.terapeutaId ||
          doc.get("archived") === true)) throw deny();
    }
    const granularGoals =
      process.env.ENABLE_PRIVACY17_GRANULAR_GOALS_QA === "true";
    if (granularGoals && data.sections.includes("goals")) {
      const chosen = data.goalSelections;
      if (!Array.isArray(chosen) || chosen.length > 50 ||
          chosen.some((item) => !isId(item?.id) ||
            !Number.isSafeInteger(item.version) || item.version < 1) ||
          new Set(chosen.map((item) => item.id)).size !== chosen.length) {
        throw new HttpsError("invalid-argument", "Selecciona metas válidas.");
      }
      const refs = chosen.map(({id}) =>
        db.collection("therapy_goals").doc(id));
      const docs = refs.length ? await tx.getAll(...refs) : [];
      if (docs.some((doc, index) => !eligibleGoal(
          doc.data(), uid, data.previousTherapyId,
          previous.get("terapeutaId")) ||
          doc.get("version") !== chosen[index].version)) throw deny();
    }
    const granularSummaries =
      process.env.ENABLE_PRIVACY17_GRANULAR_SUMMARIES_QA === "true";
    if (granularSummaries && data.sections.includes("summaries")) {
      const chosen = data.summarySelections;
      if (!Array.isArray(chosen) || chosen.length > 50 ||
          chosen.some((item) => !isId(item?.id) ||
            !Number.isSafeInteger(item.version) || item.version < 1) ||
          new Set(chosen.map((item) => item.id)).size !== chosen.length) {
        throw new HttpsError(
            "invalid-argument", "Selecciona resúmenes válidos.");
      }
      const refs = chosen.map(({id}) =>
        db.collection("citas").doc(id));
      const docs = refs.length ? await tx.getAll(...refs) : [];
      if (docs.some((doc, index) => !eligibleSummary(
          doc.data(), uid, data.previousTherapyId,
          previous.get("terapeutaId")) ||
          doc.get("version") !== chosen[index].version)) throw deny();
    }
    const revision = (pointer?.revision || 0) + 1;
    const updatedAt = FieldValue.serverTimestamp();
    const next = {
      patientUid: uid, previousTherapyId: previous.id,
      targetTherapistId: therapy.terapeutaId, reason: "professional_exit",
      sections: [...new Set(data.sections)], revision, updatedAt,
      ...(granularGoals && data.sections.includes("goals") ?
        {goalSelectionVersion: 1, goalSelections: data.goalSelections.map(
            ({id, version}) => ({id, version}))} : {}),
      ...(granularSummaries && data.sections.includes("summaries") ?
        {summarySelectionVersion: 1,
          summarySelections: data.summarySelections.map(
              ({id, version}) => ({id, version}))} : {}),
      ...(granular && data.sections.includes("diary") ?
        {diarySelectionVersion: 1, diaryEntryIds: data.diaryEntryIds} : {}),
    };
    tx.set(ref, next);
    tx.create(ref.collection("revisions").doc(String(revision)), next);
    return {sections: next.sections, previousTherapyId: previous.id, revision};
  });
}

module.exports = {managePrivacy17Continuity};
