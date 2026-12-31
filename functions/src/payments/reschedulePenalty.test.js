const {test} = require("node:test");
const assert = require("node:assert/strict");
const {assessPatientReschedulePenalty} = require("./reschedulePenalty");

const start = Date.parse("2030-01-01T15:00:00.000Z");
const hour = 60 * 60 * 1000;
const appointment = (modalidad) => ({
  startAtIso: new Date(start).toISOString(),
  modalidad, paymentOperationId: "synthetic",
  paymentSnapshot: {amountMinor: 10001, currency: "PEN"},
});
const assess = (modalidad, ms, changes = {}) => assessPatientReschedulePenalty(
    {...appointment(modalidad), ...changes}, {
      actorMode: "patient", now: start - ms});

test("online is 30% strictly below 24 h, " +
    "with nothing due exactly at the cutoff", () => {
  assert.equal(assess("Online", 24 * hour + 1).amountMinor, 0);
  assert.equal(assess("Remoto", 24 * hour).status, "no_penalty");
  assert.deepEqual(
      [assess("Virtual", 24 * hour - 1).percent,
        assess("Online", hour).amountMinor],
      [30, 3000],
  );
});

test("presential is 100% strictly below 48 " +
    "h and uses the original booked price", () => {
  assert.equal(assess("Presencial", 48 * hour + 1).status, "no_penalty");
  assert.equal(assess("Presencial", 48 * hour).amountMinor, 0);
  const result = assess("Presencial", 48 * hour - 1, {currentRateMinor: 20000});
  assert.equal(result.percent, 100);
  assert.equal(result.amountMinor, 10001);
  assert.equal(result.baseAmountMinor, 10001);
});

test("ambiguous or past cases and missing " +
    "amounts do not produce automatic penalties", () => {
  assert.equal(assess("Híbrido", hour).status, "manual_review");
  assert.equal(assess("Presencial", 0).status, "manual_review");
  assert.equal(assess("Online", -1).status, "manual_review");
  assert.equal(assess("Online", hour, {
    paymentSnapshot: null}).status, "manual_review");
  assert.equal(assess("Online", hour, {paymentOperationId:
      null}).status, "not_applicable");
  assert.equal(assessPatientReschedulePenalty(appointment("online"),
      {actorMode: "psychologist", now: start - hour}).status, "not_applicable");
});

const {quotePaidReschedule, reschedulePreviewEnabled} =
    require("./reschedulePenalty");
const reserved = (modalidad) => ({
  ...appointment(modalidad), id: "booking", pacienteUid:
      "patient", paymentStatus: "confirmed",
});
const paid = {
  status: "confirmed", appointmentId: "booking", patientUid: "patient",
  paymentReference: "synthetic-receipt", amountMinor: 10001, currency: "PEN",
};

test("only the balance after retention offsets the same booked price", () => {
  const now = start - hour;
  const online = quotePaidReschedule(reserved("Online"), paid, now);
  const onsite = quotePaidReschedule(reserved("Presencial"), paid, now);
  assert.deepEqual([online.status, online.penaltyMinor,
    online.creditMinor, online.dueMinor],
  ["preview", 3000, 7001, 3000]);
  assert.deepEqual([onsite.status, onsite.penaltyMinor,
    onsite.creditMinor, onsite.dueMinor],
  ["preview", 10001, 0, 10001]);
  assert.equal(quotePaidReschedule(reserved("Online"),
      paid, start - 24 * hour).dueMinor, 0);
  assert.equal(quotePaidReschedule(reserved("Presencial"),
      paid, start - 48 * hour).dueMinor, 0);
});

test("no credit for an unconfirmed, " +
    "unverified, unrelated or mismatched payment", () => {
  for (const overrides of [{status: "pending"}, {
    status: "refunded"}, {patientUid: "other"},
  {appointmentId: "other"}, {currency: "USD"}, {
    amountMinor: 9999}, {paymentReference: ""}]) {
    assert.deepEqual(quotePaidReschedule(reserved(
        "Online"), {...paid, ...overrides}, start - hour),
    {status: "manual_review"});
  }
  assert.equal(quotePaidReschedule({...reserved("Online"), paymentStatus:
      "pending"}, paid, start - hour).status, "manual_review");
});

test("preview is opt-in and cannot run on a live Firebase project", () => {
  const env = {ENABLE_RESCHEDULE_PENALTY_PREVIEW: "true",
    FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: "demo-lurems"};
  assert.equal(reschedulePreviewEnabled(env), true);
  assert.equal(reschedulePreviewEnabled({...env,
    FUNCTIONS_EMULATOR: "false"}), false);
  assert.equal(reschedulePreviewEnabled({...env,
    GCLOUD_PROJECT: "live-app"}), false);
  assert.equal(reschedulePreviewEnabled({...env,
    ENABLE_RESCHEDULE_PENALTY_PREVIEW: undefined}), false);
});
