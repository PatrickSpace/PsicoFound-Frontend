/* eslint-disable max-len */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const firestore = require("firebase-admin/firestore");
const {finalizeRegistration, submitPsychologistApplication,
  completePatientOnboarding} = require("./registrationHandlers");
const {requirePatientRole, requirePatientAccess} = require("../accounts/accessPolicy");

const legal = {version: "test-v1", termsUrl: "https://lurems.lat/terminos", privacyUrl: "https://lurems.lat/privacidad"};
const consent = {legalAccepted: true, legalVersion: legal.version, termsUrl: legal.termsUrl, privacyUrl: legal.privacyUrl};
const profile = {nombre: "Usuario sintético", fechaNacimiento: "1990-01-01", pais: "Perú", telefono: "900000001", zonaHoraria: "America/Lima"};
const application = {professionalName: "Profesional sintético", licenseNumber: "TEST", country: "Perú", phone: "900000001",
  specialties: ["Ansiedad"], approaches: ["Humanista"], modalities: ["Remoto"], professionalSummary: "Prueba"};
const auth = {uid: "professional", token: {email: "professional@example.test", email_verified: true}};
function setup(t, enabled = true) {
  const original = Object.fromEntries(["ELIGIBILITY_POLICY_JSON", "FUNCTIONS_EMULATOR", "GCLOUD_PROJECT"].map((k)=>[k, process.env[k]]));
  Object.assign(process.env, {FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: "demo-unit",
    ELIGIBILITY_POLICY_JSON: JSON.stringify({version: "test", minimumAge: 18, ageBasis: "declared_birth_date", timeZone: "America/Lima", status: "synthetic", approvalReference: "test"})});
  t.after(()=>Object.entries(original).forEach(([k, v])=>{
    if (v===undefined) delete process.env[k]; else process.env[k]=v;
  }));
  const records = new Map([["legal_settings/current", legal], ["users/admin", {roles: ["admin"]}]]);
  if (enabled) records.set("runtime_controls/independent_profiles", {enabled: true});
  let index=0;
  function target(path) {
    return {path, id: path.split("/").at(-1), collection: (n)=>collection(path+"/"+n), get: async ()=>snapshot(path)};
  }
  function snapshot(path) {
    return {exists: records.has(path), id: path.split("/").at(-1), data: ()=>records.get(path)};
  }
  function collection(path) {
    return {doc: (id)=>target(path+"/"+(id||"id-"+(++index))), where: (field, op, value)=>({path, field, value})};
  }
  const db={doc: target, collection, async runTransaction(run) {
    const changes=[];
    const result=await run({get: async (r)=>{
      assert.equal(changes.length, 0, "reads precede writes");
      if (r.field) {
        const docs=[...records.entries()].filter(([path, d])=>path.startsWith(r.path+"/")&&path.split("/").length===r.path.split("/").length+1&&d[r.field]===r.value).map(([path])=>snapshot(path));
        return {docs, empty: !docs.length};
      }
      return snapshot(r.path);
    }, set: (r, d, options)=>changes.push([r.path, options?.merge?{...records.get(r.path), ...d}:d]),
    create: (r, d)=>{
      assert.equal(records.has(r.path), false); changes.push([r.path, d]);
    },
    update: (r, d)=>{
      assert.equal(records.has(r.path), true); changes.push([r.path, {...records.get(r.path), ...d}]);
    }});
    for (const [key, data] of changes) records.set(key, data);
    return result;
  }};
  t.mock.method(firestore, "getFirestore", ()=>db);
  return {records, user: ()=>records.get("users/professional")};
}

// Approval is now owned by LuremsAdmin. Its original tests verify the
// transition and authorization; these tests exercise onboarding against that contract.
function seedApproval(records, request) {
  const user = records.get("users/professional");
  const therapistId = "approved-therapist";
  const roles = [...new Set([...user.roles, ...(user.independentProfiles === true ? [] : ["patient"]), "psychologist"])];
  records.set("users/professional", {...user, roles, rol: "psychologist", professionalAccessStatus: "approved", professionalProfileId: therapistId});
  records.set("therapists/"+therapistId, {uid: "professional", activo: true});
  const path = "psychologist_requests/"+request.id;
  records.set(path, {...records.get(path), status: "approved", therapistId});
  return {therapistId};
}

async function registerProfessional() {
  const result=await finalizeRegistration({auth, data: {...consent, intent: "psychologist", displayName: "Profesional sintético"}});
  assert.equal(result.nextRoute, "/onboarding/psicologo");
  return submitPsychologistApplication({auth, data: application});
}

test("independent psychologist has no patient role during draft, pending or approval; direct activation blocked without explicit consent", async (t)=>{
  const {records, user}=setup(t);
  const registration=await finalizeRegistration({auth, data: {...consent, intent: "psychologist"}});
  assert.equal(registration.profile.independentProfiles, true);
  assert.deepEqual(user().roles, []);
  assert.equal(user().rol, "pending");
  assert.equal(user().patientOnboardingStatus, "not_requested");
  assert.throws(()=>requirePatientRole(user()), {code: "permission-denied"});
  await assert.rejects(completePatientOnboarding({auth, data: {...profile, activatePatientProfile: true}}), {code: "failed-precondition"});
  const {request} = await submitPsychologistApplication({auth, data: application});
  assert.deepEqual(user().roles, []);
  const result=seedApproval(records, request);
  assert.deepEqual(user().roles, ["psychologist"]);
  assert.equal(user().professionalProfileId, result.therapistId);
  assert.equal(user().patientOnboardingStatus, "not_requested");
  assert.throws(()=>requirePatientRole(user()), {code: "permission-denied"});
  await assert.rejects(requirePatientAccess({auth}), {code: "permission-denied"});
  assert.equal(records.has("profiles/professional"), false);
  await assert.rejects(finalizeRegistration({auth, data: {...consent, intent: "patient"}}), {code: "failed-precondition"});
  await assert.rejects(completePatientOnboarding({auth, data: profile}), {code: "failed-precondition"});
  await assert.rejects(completePatientOnboarding({auth: {...auth, token: {email_verified: false}}, data: {...profile, activatePatientProfile: true}}), {code: "failed-precondition"});
  await assert.rejects(completePatientOnboarding({auth, data: {...profile, fechaNacimiento: "2020-01-01", activatePatientProfile: true}}), {code: "failed-precondition"});
  const previous=user().legalAcceptance;
  records.set("users/professional", {...user(), legalAcceptance: null});
  await assert.rejects(completePatientOnboarding({auth, data: {...profile, activatePatientProfile: true}}), {code: "failed-precondition"});
  records.set("users/professional", {...user(), legalAcceptance: previous});
  assert.deepEqual(user().roles, ["psychologist"]);
  const therapist=records.get("therapists/"+result.therapistId);
  const completed=await completePatientOnboarding({auth, data: {...profile, activatePatientProfile: true}});
  assert.equal(completed.nextRoute, "/encuesta");
  assert.deepEqual(user().roles, ["psychologist", "patient"]);
  assert.equal(user().registrationIntent, "psychologist");
  assert.equal(user().professionalAccessStatus, "approved");
  assert.equal(user().patientOnboardingStatus, "complete");
  assert.deepEqual(records.get("therapists/"+result.therapistId), therapist);
  assert.equal((await requirePatientAccess({auth})).id, auth.uid);
  await completePatientOnboarding({auth, data: {...profile, activatePatientProfile: true}});
  assert.deepEqual(user().roles, ["psychologist", "patient"]);
});

test("profile activation while professional request is pending preserves later approval", async (t)=>{
  const {records, user}=setup(t);
  const {request}=await registerProfessional();
  await completePatientOnboarding({auth, data: {...profile, activatePatientProfile: true}});
  assert.deepEqual(user().roles, ["patient"]);
  assert.equal(user().professionalAccessStatus, "pending");
  seedApproval(records, request);
  assert.deepEqual(user().roles, ["patient", "psychologist"]);
  assert.equal(user().professionalAccessStatus, "approved");
});

test("feature flag absent preserves legacy behavior; existing accounts are not migrated", async (t)=>{
  const {records, user}=setup(t, false);
  const {request}=await registerProfessional();
  seedApproval(records, request);
  assert.deepEqual(user().roles, ["patient", "psychologist"]);
  assert.equal(user().independentProfiles, undefined);
  records.set("runtime_controls/independent_profiles", {enabled: true});
  await finalizeRegistration({auth, data: {...consent, intent: "psychologist"}});
  assert.deepEqual(user().roles, ["patient", "psychologist"]);
  assert.equal(user().independentProfiles, undefined);
});

test("new ordinary patient completes same legal and eligibility process; direct professional application requires identity", async (t)=>{
  const {user}=setup(t);
  await assert.rejects(submitPsychologistApplication({auth, data: application}), {code: "failed-precondition"});
  const result=await finalizeRegistration({auth, data: {...consent, intent: "patient"}});
  assert.equal(result.nextRoute, "/onboarding/paciente");
  assert.deepEqual(user().roles, []);
  assert.throws(()=>requirePatientRole(user()), {code: "permission-denied"});
  assert.equal((await completePatientOnboarding({auth, data: profile})).nextRoute, "/encuesta");
  assert.deepEqual(user().roles, ["patient"]);
  assert.equal((await requirePatientAccess({auth})).patientOnboardingStatus, "complete");
});
