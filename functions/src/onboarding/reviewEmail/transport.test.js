/* eslint-disable max-len */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createResendTransport} = require("./transport");
const {escapeHtml, renderReviewEmail, templateVersion} = require("./templates");

test("Resend receives a stable key and classifies responses without raw errors", async () => {
  const body = {from: "test@example.test", to: ["sample@example.test"],
    subject: "Decisión", html: "<p>Decisión</p>", text: "Decisión"};
  const responses = [
    Response.json({id: "synthetic-id"}),
    Response.json({detail: "private"}, {status: 429, headers: {"Retry-After": "5"}}),
    Response.json({name: "concurrent_idempotent_requests"}, {status: 409}),
    Response.json({name: "invalid_idempotent_request"}, {status: 409}),
    Response.json({detail: "private"}, {status: 403}),
    Response.json({detail: "private"}, {status: 503}),
    Response.json({}),
  ];
  const send = createResendTransport("synthetic-only", async (url, request) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(request.headers["Idempotency-Key"], "professional-review/key");
    assert.deepEqual(JSON.parse(request.body), body);
    const response = responses.shift();
    if (!response) throw new Error("Lost response");
    return response;
  });
  const deliver = () => send("professional-review/key", body);
  assert.deepEqual(await deliver(), {status: "accepted", providerId: "synthetic-id"});
  assert.deepEqual(await deliver(), {status: "transient", code: "http_429", retryAfterMs: 5000});
  assert.deepEqual(await deliver(), {status: "transient", code: "concurrent_request"});
  assert.deepEqual(await deliver(), {status: "permanent", code: "idempotency_conflict"});
  assert.deepEqual(await deliver(), {status: "permanent", code: "http_403"});
  assert.deepEqual(await deliver(), {status: "uncertain", code: "http_503"});
  assert.deepEqual(await deliver(), {status: "uncertain", code: "missing_reference"});
  assert.deepEqual(await deliver(), {status: "uncertain", code: "transport_response_lost"});
});

test("the template escapes HTML and accepts only an HTTPS application origin", () => {
  assert.equal(escapeHtml("á &<>\"'"), "á &amp;&lt;&gt;&quot;&#39;");
  const event = {decision: "rejected", templateVersion,
    reviewedAt: {toDate: () => new Date("2026-11-30T15:00:00Z")}};
  for (const url of ["http://example.test", "https://example.test/elsewhere",
    "https://user:pass@example.test"]) {
    assert.throws(() => renderReviewEmail(event, url));
  }
  assert.match(renderReviewEmail(event, "https://example.test").text,
      /30 de noviembre de 2026/);
});
