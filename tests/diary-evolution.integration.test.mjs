import assert from "node:assert/strict";
import { test } from "node:test";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";

test("active projections and private notes enforce consent, fields, authorship and version", async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  try {
    const tokens = {};
    for (const role of ["A", "B", "C", "D"]) {
      const response = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=qa", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: `${accounts[role].uid}@example.test`, password, returnSecureToken: true }),
      });
      assert.equal(response.status, 200);
      tokens[role] = (await response.json()).idToken;
    }
    const call = async (role, name, data) => {
      const response = await fetch(`http://127.0.0.1:5001/${projectId}/southamerica-east1/${name}`, {
        method: "POST", headers: { authorization: `Bearer ${tokens[role]}`, "content-type": "application/json" },
        body: JSON.stringify({ data }),
      });
      return response.json();
    };
    const manage = (role, data) => call(role, "manageDiaryEvolution", { therapyId: "b-active", ...data });
    const page = (role, data = {}) => call(role, "readPrivacyProtectedTherapyPage",
      { therapyId: "b-active", kind: "manual_diary", ...data });
    const common = { pacienteUid: accounts.B.uid, terapeutaId: "therapist-a", terapiaId: "b-active", version: 1 };
    const created = (await call("B", "createEmotionalCheckin", {
      mode: "patient", terapiaId: "b-active", requestId: "manual-private-evolution",
      emotions: [{ mood: "Triste", intensity: 9 }],
    })).result;
    assert.ok(created?.id);
    const privateEntry = (await db.doc(`therapy_diary_entries/${created.id}`).get()).data();
    assert.deepEqual(privateEntry.sharedDiaryFields, []);
    assert.equal(privateEntry.sharingRevision, 0);
    const write = db.batch();
    for (let index = 0; index < 55; index++) {
      write.set(db.doc(`therapy_diary_entries/a-private-${index}`), {
        ...common, note: "QA-PRIVADO", createdAt: "2026-12-20T12:00:00Z",
        emotions: [{ mood: "Triste", intensity: 10 }],
      });
    }
    write.set(db.doc("therapy_diary_entries/z-visible"), {
      ...common, emotions: [{ mood: "Tranquilo/a", intensity: 4 }],
      note: "QA-TEXTO-NO-COMPARTIDO", energy: 9, tags: ["privada"], createdAt: "2026-12-21T12:00:00Z",
    });
    await write.commit();

    const share = { action: "share_fields", entryId: "z-visible", fields: ["emotions"], revision: 0 };
    assert.equal((await manage("D", share)).error.status, "PERMISSION_DENIED");
    assert.equal((await manage("B", { ...share, fields: ["internalNote"] })).error.status, "INVALID_ARGUMENT");
    assert.deepEqual((await manage("B", share)).result, { fields: ["emotions"], revision: 1 });
    const result = (await page("A")).result;
    assert.equal(result.hasMore, false);
    assert.equal(result.cursor, "z-visible");
    assert.deepEqual(result.items.map(({ id, emotions }) => ({ id, emotions })), [
      { id: "z-visible", emotions: [{ mood: "Tranquilo/a", intensity: 4 }] },
    ]);
    for (const key of ["note", "energy", "tags", "pacienteUid"]) assert.equal(result.items[0][key], undefined);
    assert.equal((await page("D")).error.status, "PERMISSION_DENIED");
    const boundary = (await manage("A", { action: "session_boundary" })).result;
    assert.equal(boundary.authorized, true);
    assert.ok(boundary.since, JSON.stringify(boundary));
    const key = {
      entryId: "z-visible", kind: "manual_diary", entryVersion: 1,
      permissionRevision: result.items[0].permissionRevision, sharingRevision: 1,
    };
    const save = { ...key, action: "save_note", note: "Observación QA", revision: 0, authorUid: accounts.C.uid };
    assert.equal((await manage("B", save)).error.status, "PERMISSION_DENIED");
    assert.equal((await manage("A", { ...save, entryId: "a-private-0" })).error.status, "PERMISSION_DENIED");
    assert.deepEqual((await manage("A", save)).result, { note: "Observación QA", revision: 1 });
    const notePath = `diary_professional_notes/${accounts.A.uid}/therapies/b-active/entries/manual_diary_z-visible/versions/1`;
    const stored = (await db.doc(notePath).get()).data();
    assert.equal(stored.authorUid, accounts.A.uid);
    assert.equal(stored.therapyId, "b-active");
    const firestoreUrl = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/${notePath}`;
    for (const role of ["A", "B"]) {
      const response = await fetch(firestoreUrl, { headers: { authorization: `Bearer ${tokens[role]}` } });
      assert.equal(response.status, 403);
    }
    assert.equal((await manage("A", save)).error.status, "ABORTED");
    assert.equal((await manage("A", { ...key, action: "get_note" })).result.note, "Observación QA");
    await db.doc("therapy_diary_entries/z-visible").update({ version: 2, archived: true });
    assert.deepEqual((await page("A")).result.items, []);
    assert.equal((await manage("A", { ...key, action: "get_note" })).error.status, "PERMISSION_DENIED");
    const revoke = await call("B", "manageTherapyDiarySharing", { therapyId: "b-active", action: "withdraw", revision: 1 });
    assert.equal(revoke.result.shared, false);
    assert.deepEqual((await manage("A", { action: "session_boundary" })).result, {
      authorized: false, since: "", permissionRevision: 2,
    });
    assert.equal((await manage("A", save)).error.status, "PERMISSION_DENIED");
    assert.equal((await db.doc(notePath).get()).exists, true);
  } finally {
    await adminApps.deleteApp(app);
  }
});
