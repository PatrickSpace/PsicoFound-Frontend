import { adminFirestore } from "./admin-sdk.mjs";
import { seedFollowup } from "./followup-fixtures.mjs";

export async function seedPrivacy17({ currentShared = true } = {}) {
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const batch = db.batch();
  batch.create(db.doc("runtime_controls/privacy_17"), { enabled: true });
  const earlier = (await db.doc("terapias/b-old").get()).data();
  batch.update(db.doc("terapias/b-old"), { estado: "activo", fechaCreacion: "2026-02-01" });
  for (const [therapy, marker] of [["b-active", "QA-DIARIO-ACTUAL"], ["b-old", "QA-DIARIO-OTRA"]]) {
    const { pacienteUid, pacienteNombre, terapeutaId, terapeutaNombre } =
      therapy === "b-old" ? earlier : (await db.doc(`terapias/${therapy}`).get()).data();
    const identity = { terapiaId: therapy, pacienteUid, pacienteNombre, terapeutaId, terapeutaNombre };
    if (therapy === "b-old" || currentShared) {
      batch.create(db.doc(`therapy_diary_consents/${therapy}`), {
        patientUid: pacienteUid, therapistId: terapeutaId, shared: true, revision: 1,
      });
    }
    batch.create(db.doc(`emotional_checkins/prior-${therapy}`), {
      ...identity, mood: marker, note: marker, intensity: 5, energy: 5, sleepQuality: 5,
      createdAt: adminFirestore.Timestamp.fromDate(new Date("2026-08-02")),
    });
    batch.create(db.doc(`longitudinal_history/emotion_prior-${therapy}`), {
      ...identity, sourceType: "emotional_checkin", eventType: "emotional_checkin_created",
      sourceId: `prior-${therapy}`, title: marker, summary: marker, occurredAt: "2026-08-02T00:00:00Z",
    });
  }
  await batch.commit();
  return app;
}
