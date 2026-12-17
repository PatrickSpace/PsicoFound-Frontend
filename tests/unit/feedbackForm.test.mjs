import assert from "node:assert/strict";
import test from "node:test";
import { resolveFeedbackFormUrl } from "../../src/config/feedbackForm.js";

test("accepts only supported Microsoft Forms reply links without adding user data", () => {
  for (const url of ["https://forms.office.com/r/test123",
    "https://forms.cloud.microsoft/r/test456",
    "https://forms.office.com/Pages/ResponsePage.aspx?id=test654"]) {
    assert.equal(resolveFeedbackFormUrl(" " + url + " "), url);
  }
});
test("preserves in-app feedback without a valid response link", () => {
  for (const url of [undefined, "", "bad", "javascript:alert(1)",
    "https://forms.office.com.externo.test/r/005", "http://forms.office.com/r/005",
    "https://user@forms.office.com/r/005", "https://forms.office.com:1234/r/005",
    "https://forms.office.com/Pages/DesignPageV2.aspx?id=123",
    "https://forms.office.com/Pages/ResponsePage.aspx"]) {
    assert.equal(resolveFeedbackFormUrl(url), undefined);
  }
});
