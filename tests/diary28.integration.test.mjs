import assert from "node:assert/strict";
import { test } from "node:test";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";

test("manual entries isolate each therapy, respect explicit consent and remain patient-readable after closure", async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  try {
    const tokens = {};
    for (const [role, { uid }] of Object.entries(accounts)) {
      const signIn = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: `${uid}@example.test`, password, returnSecureToken: true }),
      });
      assert.equal(signIn.status, 200);
      tokens[role] = (await signIn.json()).idToken;
    }
    const api = async (role, fn, data) => {
      const res = await fetch(`http://127.0.0.1:5001/${projectId}/southamerica-east1/${fn}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tokens[role]}` },
        body: JSON.stringify({ data }),
      });
      return res.json();
    };
    const read = (role, path, options = {}) => fetch(
      `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/${path}`,
      { ...options, headers: { ...options.headers, authorization: `Bearer ${tokens[role]}` } },
    );
    const emotions = [{ mood: "Triste", intensity: 3 }, { mood: "Esperanzado/a", intensity: 8 }];
    const add = (role, therapy, requestId, optional = {}) => api(role, "createEmotionalCheckin", {
      mode: "patient", terapiaId: therapy, requestId, emotions, ...optional,
    });
    const professional = (role, therapyId, kind = "manual_diary") =>
      api(role, "readPrivacyProtectedTherapyPage", { therapyId, kind });
    const consent = (action, revision) => api("B", "manageTherapyDiarySharing",
      { therapyId: "b-active", action, revision, confirmShare: action === "share" });

    assert.equal((await add("C", "b-active", "foreign")).error.status, "PERMISSION_DENIED");
    assert.equal((await add("B", "b-other", "closed")).error.status, "FAILED_PRECONDITION");
    assert.equal((await add("B", "b-active", "invalid", {
      emotions: [{ mood: "Triste", intensity: 11 }],
    })).error.status, "INVALID_ARGUMENT");
    assert.equal((await add("B", "b-active", "duplicate", {
      emotions: [...emotions, { mood: "triste", intensity: 9 }],
    })).error.status, "INVALID_ARGUMENT");
    assert.equal((await add("B", "b-active", "identity", { terapeutaId: "therapist-d" })).error.status, "INVALID_ARGUMENT");

    const parallel = await Promise.all([add("B", "b-active", "manual-one"), add("B", "b-active", "manual-one")]);
    assert.ok(parallel[0].result?.id, JSON.stringify(parallel[0].error));
    assert.deepEqual(parallel[0].result, parallel[1].result);
    const path = `therapy_diary_entries/${parallel[0].result.id}`;
    const own = (await (await read("B", path)).json()).fields;
    assert.deepEqual(own.emotions.arrayValue.values.map(({ mapValue: { fields } }) => ({
      mood: fields.mood.stringValue, intensity: Number(fields.intensity.integerValue),
    })), emotions);
    for (const optional of ["energy", "sleepQuality"]) assert.equal(own[optional], undefined);
    assert.equal((await read("A", path)).status, 403);
    assert.equal((await read("D", path)).status, 403);
    assert.equal((await read("C", path)).status, 403);
    assert.equal((await read("B", path, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ fields: {} }),
    })).status, 403);

    const second = await add("B", "b-old", "manual-other", { energy: 7, sleepQuality: 9, note: "Contexto QA", tags: ["Trabajo"] });
    assert.ok(second.result?.id);
    assert.equal((await db.collection("therapy_diary_entries").get()).size, 2);
    assert.equal((await professional("A", "b-old")).result.items[0].note, "Contexto QA");
    assert.deepEqual((await professional("A", "b-active")).result.items, []);
    assert.deepEqual((await professional("A", "b-active", "diary")).result.items, []);
    assert.equal((await professional("D", "b-active")).error.status, "PERMISSION_DENIED");

    await consent("share", 0);
    assert.deepEqual((await professional("A", "b-active")).result.items[0].emotions, emotions);
    assert.equal((await professional("A", "b-active", "diary")).result.items[0].mood, "QA-DIARIO-ACTUAL");
    const edit = {
      action: "edit", terapiaId: "b-active", entryId: parallel[0].result.id,
      expectedVersion: 1, emotions, note: "Nota revisada QA",
    };
    const amend = (role, data) => api(role, "amendManualDiaryEntry", data);
    assert.equal((await amend("A", edit)).error.status, "PERMISSION_DENIED");
    assert.equal((await amend("C", edit)).error.status, "PERMISSION_DENIED");
    assert.equal((await amend("B", { ...edit, terapiaId: "b-old" })).error.status, "PERMISSION_DENIED");
    const edits = await Promise.all([amend("B", edit), amend("B", edit)]);
    assert.equal(edits.filter((entry) => entry.result?.version === 2).length, 1);
    assert.equal(edits.filter((entry) => entry.error?.status === "ABORTED").length, 1);
    const revisionPath = `${path}/revisions/1`;
    assert.equal((await db.doc(revisionPath).get()).data().previous.note, "");
    assert.equal((await read("A", revisionPath)).status, 403);
    assert.equal((await professional("A", "b-active")).result.items[0].note, "Nota revisada QA");
    const archive = {
      action: "archive", terapiaId: "b-active", entryId: edit.entryId, expectedVersion: 2,
    };
    assert.equal((await amend("B", archive)).result.archived, true);
    assert.equal((await db.doc(`${path}/revisions/2`).get()).data().previous.note, "Nota revisada QA");
    assert.equal((await db.doc(path).get()).data().archived, true);
    assert.equal((await read("B", path)).status, 200);
    assert.deepEqual((await professional("A", "b-active")).result.items, []);
    assert.equal((await amend("B", { ...edit, expectedVersion: 3 })).error.status, "ABORTED");
    await consent("withdraw", 1);
    assert.deepEqual((await professional("A", "b-active")).result.items, []);
    assert.equal((await professional("A", "b-old")).result.items.length, 1);
    assert.equal((await professional("A", "a-personal")).error.status, "PERMISSION_DENIED");
    const writtenLegacyHistory = await db.collection("longitudinal_history").where("sourceId", "==", parallel[0].result.id).get();
    assert.equal(writtenLegacyHistory.empty, true);

    await db.doc("terapias/b-old").update({ estado: "finalizado" });
    assert.equal((await read("B", `therapy_diary_entries/${second.result.id}`)).status, 200);
    assert.deepEqual((await professional("A", "b-old")).result.items, []);
    assert.deepEqual((await professional("A", "b-old", "diary")).result.items, []);
    assert.equal((await add("B", "b-old", "after-closure")).error.status, "FAILED_PRECONDITION");
    await db.doc("runtime_controls/privacy_17").set({ enabled: false });
    assert.equal((await add("B", "b-active", "disabled")).error.status, "FAILED_PRECONDITION");
    assert.equal((await read("A", path)).status, 403);
  } finally {
    await adminApps.deleteApp(app);
  }
});
