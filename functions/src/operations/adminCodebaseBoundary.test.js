/* eslint-disable max-len */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const manifest = require("../../admin-codebase-migration.json");
const {assertMigrated} = require("../../scripts/verify-admin-codebase.cjs");

test("clinical codebase excludes Admin functions but retains shared contracts", () => {
  const endpoints = require("../../index.js");
  for (const name of manifest.functions) assert.equal(endpoints[name], undefined);
  for (const name of ["getProfessionalSetup", "reserveAppointment",
    "maintainPaymentReservations", "createSupportRequest", "requestAccountDeletion"]) {
    assert.equal(typeof endpoints[name], "function");
  }
});

test("production deployment guard fails closed until all Admin endpoints migrate", () => {
  const inventory = manifest.functions.map((id) => ({
    id, region: manifest.region, codebase: manifest.codebase, platform: "gcfv2",
  }));
  assert.doesNotThrow(() => assertMigrated(inventory));
  assert.throws(() => assertMigrated(inventory.slice(1)), /migration not complete/);
  assert.throws(() => assertMigrated(inventory.map((f) => ({...f, codebase: "default"}))), /migration not complete/);
  assert.throws(() => assertMigrated(null), /Invalid/);
});
