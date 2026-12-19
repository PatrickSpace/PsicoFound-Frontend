/* eslint-disable max-len */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const firestore = require("firebase-admin/firestore");
const {saveLongTermGoal, recordGoalProgress} = require("../../index");

function setup(t) {
  const records = new Map([
    ["users/pro", {nombre: "Profesional QA", roles: ["psychologist"]}],
    ["users/other", {roles: ["psychologist"]}],
    ["users/patient", {roles: ["patient"]}],
    ["therapists/t1", {uid: "pro", activo: true}],
    ["terapias/active", {terapeutaId: "t1", pacienteUid: "patient", estado: "activo", citas: []}],
    ["terapias/second", {terapeutaId: "t1", pacienteUid: "patient", estado: "activo"}],
    ["terapias/paused", {terapeutaId: "t1", pacienteUid: "patient", estado: "pausado"}],
    ["therapy_goals/legacy", {terapiaId: "active", terapeutaId: "t1",
      pacienteUid: "patient", title: "Meta previa", progress: 0, status: "active", version: 1}],
  ]);
  let number = 0;
  const doc = (path) => ({
    path, id: path.split("/").at(-1),
    get: async () => ({data: () => records.get(path)}),
    collection: (name) => collection(path + "/" + name),
  });
  const collection = (path) => ({doc: (id) => doc(path + "/" + (id || ++number))});
  t.mock.method(firestore, "getFirestore", () => ({
    doc, collection,
    async runTransaction(callback) {
      const changes = [];
      const result = await callback({
        get: async (ref) => {
          assert.equal(changes.length, 0, "read before write");
          return {id: ref.id, data: () => records.get(ref.path)};
        },
        create: (ref, value) => {
          assert.equal(records.has(ref.path), false);
          changes.push([ref.path, value]);
        },
        update: (ref, value) => {
          assert.equal(records.has(ref.path), true);
          changes.push([ref.path, {...records.get(ref.path), ...value}]);
        },
      });
      changes.forEach(([key, value]) => records.set(key, value));
      return result;
    },
  }));
  return records;
}

const base = {mode: "psychologist", terapiaId: "active",
  title: "Construir un hábito", description: "En varios meses", status: "active",
  note: "Primera revisión compartida"};

function save(data, uid = "pro") {
  return saveLongTermGoal.run({auth: uid ? {uid} : undefined, data: {...base, ...data}});
}

test("callable creates before any completed session, saves review, reformulation and achievement with immutable history", async (t) => {
  const records = setup(t);
  const {id, version} = await save({expectedVersion: 0});
  assert.equal(version, 1);
  const key = "therapy_goals/" + id;
  const original = records.get(key + "/progress/1");
  const created = records.get(key);
  assert.equal(created.goalType, "long_term");
  assert.equal(created.pacienteUid, "patient");
  assert.equal(created.terapeutaId, "t1");
  assert.equal(created.lastNote, base.note);
  assert.equal("targetDate" in created, false);
  assert.equal("progress" in created, false);
  assert.equal(original.authorUid, "pro");
  assert.equal(original.note, base.note);
  assert.equal(original.kind, "created");
  const revised = await save({goalId: id, expectedVersion: 1, note: "Revisión nueva"});
  assert.equal(revised.version, 2);
  assert.equal(records.get(key + "/progress/2").kind, "review");
  const edit = await save({goalId: id, expectedVersion: 2, title: "Reformulado"});
  assert.equal(edit.version, 3);
  assert.equal(records.get(key + "/progress/3").kind, "reformulated");
  const achieved = await save({goalId: id, expectedVersion: 3, title: "Reformulado", status: "achieved"});
  assert.equal(achieved.version, 4);
  assert.equal(records.get(key + "/progress/4").kind, "achieved");
  assert.equal(records.get(key).status, "achieved");
  assert.equal(records.get(key + "/progress/1"), original);
  assert.equal(original.title, base.title);
  assert.equal(original.description, base.description);
  assert.equal(original.status, "active");
  await assert.rejects(save({goalId: id, expectedVersion: 3}), {code: "aborted"});
  assert.equal(records.get(key).version, 4);
});

test("callable rejects unauthorized, inactive, malformed and mismatched goals", async (t) => {
  const records = setup(t);
  const {id} = await save();
  for (const uid of ["patient", "other"]) {
    await assert.rejects(save({goalId: id, expectedVersion: 1}, uid), {code: "permission-denied"});
  }
  await assert.rejects(save({mode: "patient"}, "patient"), {code: "permission-denied"});
  await assert.rejects(save({}, null), {code: "unauthenticated"});
  await assert.rejects(save({terapiaId: "paused"}), {code: "failed-precondition"});
  await assert.rejects(save({goalId: id, terapiaId: "second", expectedVersion: 1}), {code: "permission-denied"});
  await assert.rejects(save({goalId: "legacy", expectedVersion: 1}), {code: "permission-denied"});
  await assert.rejects(save({goalId: id}), {code: "invalid-argument"});
  await assert.rejects(save({status: "reformulated"}), {code: "invalid-argument"});
  await assert.rejects(save({title: " "}), {code: "invalid-argument"});
  records.set("therapists/t1", {uid: "pro", activo: false});
  await assert.rejects(save(), {code: "permission-denied"});
  assert.equal(records.get("therapy_goals/" + id).version, 1);
});

test("legacy percent callable rejects both patient and professional for long-term, but still updates short-term", async (t) => {
  const records = setup(t);
  const {id} = await save();
  for (const [uid, mode] of [["patient", "patient"], ["pro", "psychologist"]]) {
    await assert.rejects(recordGoalProgress.run({auth: {uid}, data: {
      mode, goalId: id, expectedVersion: 1, progress: 100,
    }}), {code: "permission-denied"});
  }
  assert.equal(records.get("therapy_goals/" + id).status, "active");
  assert.equal(records.has("therapy_goals/" + id + "/progress/2"), false);
  await recordGoalProgress.run({auth: {uid: "patient"}, data: {
    mode: "patient", goalId: "legacy", expectedVersion: 1, progress: 25,
  }});
  assert.equal(records.get("therapy_goals/legacy").progress, 25);
});
