const {test} = require("node:test");
const assert = require("node:assert/strict");
const {assessDiditNormalized36Qa: assess} = require("./diditNormalized36Qa");

const context = {uid: "synthetic-user", session: "synthetic-session",
  consentActive: true};
const signals = {uid: "synthetic-user", session: "synthetic-session",
  status: "approved", country: "PER", documentType: "PE_DNI", ageYears: 18,
  documentAuthentic: true, liveness: true, faceMatch: true, reniec: true};
const keys = ["FUNCTIONS_EMULATOR", "GCLOUD_PROJECT",
  "ENABLE_DIDIT_NORMALIZED_36_QA"];
function withEnvironment(run) {
  const old = keys.map((key) => process.env[key]);
  try {
    process.env.FUNCTIONS_EMULATOR = "true";
    process.env.GCLOUD_PROJECT = "demo-lurems-followup";
    process.env.ENABLE_DIDIT_NORMALIZED_36_QA = "true";
    run();
  } finally {
    keys.forEach((key, i) => old[i] === undefined ?
      delete process.env[key] : process.env[key] = old[i]);
  }
}

test("closed by default and outside the local synthetic project", () => {
  withEnvironment(() => {
    delete process.env.ENABLE_DIDIT_NORMALIZED_36_QA;
    assert.deepEqual(assess(context, signals), {status: "disabled"});
    process.env.ENABLE_DIDIT_NORMALIZED_36_QA = "true";
    process.env.GCLOUD_PROJECT = "production";
    assert.deepEqual(assess(context, signals), {status: "disabled"});
    process.env.GCLOUD_PROJECT = "demo-lurems-followup";
    process.env.FUNCTIONS_EMULATOR = "false";
    assert.deepEqual(assess(context, signals), {status: "disabled"});
  });
});

test("checks binding, consent, evidence and privacy", () => {
  withEnvironment(() => {
    const status = (change) => assess(context, {...signals, ...change}).status;
    assert.deepEqual(assess(context, signals), {status: "verified"});
    assert.equal(status({ageYears: 17}), "rejected");
    assert.equal(status({ageYears: 18}), "verified");
    assert.equal(status({ageYears: undefined}), "review");
    assert.equal(status({documentType: "passport"}), "rejected");
    assert.equal(status({country: "CHL"}), "rejected");
    for (const key of ["documentAuthentic", "liveness", "faceMatch",
      "reniec"]) {
      assert.equal(status({[key]: undefined}), "review");
      assert.equal(status({[key]: false}), "rejected");
    }
    assert.equal(status({status: "unavailable"}), "retry");
    assert.equal(status({status: "pending"}), "pending");
    assert.equal(status({status: "declined"}), "rejected");
    assert.equal(status({status: "unknown"}), "review");
    assert.equal(assess({...context, consentActive: false}, signals).status,
        "blocked");
    assert.equal(status({uid: "another-user"}), "review");
    assert.equal(status({session: "another-session"}), "review");
    assert.equal(status({uid: 123}), "review");
    for (const key of ["selfie", "image", "documentNumber", "rawPayload",
      "dateOfBirth"]) {
      const result = assess(context, {...signals,
        [key]: "synthetic-sensitive"});
      assert.equal(result.status, "review");
      assert.equal(JSON.stringify(result).includes("synthetic-sensitive"),
          false);
    }
  });
});
