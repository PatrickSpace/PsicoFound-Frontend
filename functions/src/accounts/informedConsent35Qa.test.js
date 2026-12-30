const {test} = require("node:test");
const assert = require("node:assert/strict");
const {documents, enabled, identity} = require("./informedConsent35Qa");
test("identity binds patient, professional, modality and version", () => {
  const a = identity("p", "t", "remoto", "informed-consent-qa-v1");
  for (const args of [["q", "t", "remoto", "informed-consent-qa-v1"],
    ["p", "u", "remoto", "informed-consent-qa-v1"],
    ["p", "t", "presencial", "informed-consent-qa-v1"],
    ["p", "t", "remoto", "informed-consent-qa-v2"]]) {
    assert.notEqual(identity(...args), a);
  }
  assert.throws(() => identity("p", "t", "remoto", "other"));
  assert.match(documents["informed-consent-qa-v1"],
      /No es un consentimiento clínico ni legal/);
  assert.equal(enabled({}), false);
});
