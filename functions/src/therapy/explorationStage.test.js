const {test} = require("node:test");
const assert = require("node:assert/strict");
const {bookingStage, assertCanStartRegular} = require("./explorationStage");
const {normalizeOfferInput, offerForSlot} =
    require("../payments/bookingOffers");

test("does not migrate an existing therapy and " +
    "only new enabled therapies start exploring", (t) => {
  const previous = process.env.ENABLE_EXPLORATORY_SESSIONS;
  t.after(() => {
    if (previous === undefined) delete process.env.ENABLE_EXPLORATORY_SESSIONS;
    else process.env.ENABLE_EXPLORATORY_SESSIONS = previous;
  });
  delete process.env.ENABLE_EXPLORATORY_SESSIONS;
  assert.equal(bookingStage(null), "regular");
  process.env.ENABLE_EXPLORATORY_SESSIONS = "true";
  assert.equal(bookingStage(null), "exploracion");
  assert.equal(bookingStage({estado: "activo"}), "regular");
  assert.equal(bookingStage({estado: "activo",
    etapaTerapeutica: "exploracion"}), "exploracion");
  const config = {
    online: {rateId: "regular-online", rateVersion: 1,
      exploratory: {rateId: "exploracion-online", rateVersion: 1}},
    offices: [
      {id: "sur", name: "Sur", address: "Avenida demo",
        rateId: "regular-sur", rateVersion: 1,
        exploratory: {rateId: "exploracion-sur", rateVersion: 1}},
      {id: "norte", name: "Norte", address: "Calle demo",
        rateId: "regular-norte", rateVersion: 1,
        exploratory: {rateId: "exploracion-norte", rateVersion: 1}},
    ],
  };
  const saved = normalizeOfferInput(config);
  const slots = [
    {modality: "Remoto", location: "Terapia Online", bookingOfferKey: "online"},
    {modality: "Presencial", location:
        "Sur · Avenida demo", bookingOfferKey: "sur"},
    {modality: "Presencial", location:
        "Norte · Calle demo", bookingOfferKey: "norte"},
  ];
  assert.deepEqual(slots.map((slot) => offerForSlot(
      saved, slot, "exploracion").rateId),
  ["exploracion-online", "exploracion-sur", "exploracion-norte"]);
  assert.deepEqual(slots.map((slot) =>
    offerForSlot(saved, slot, "regular").rateId),
  ["regular-online", "regular-sur", "regular-norte"]);
  assert.throws(() => normalizeOfferInput({online: {
    ...config.online, exploratory: null}, offices: []}),
  {code: "invalid-argument"});
  assert.throws(() => offerForSlot({...saved, online:
      {rateId: "normal"}}, slots[0], "exploracion"),
  {code: "failed-precondition"});
});

test("closing exploration needs an eligible " +
    "completed session and no open reservations", () => {
  const therapy = {estado: "activo",
    etapaTerapeutica: "exploracion", citas: []};
  const completed = {estado: "realizada", tipoSesion: "exploracion"};
  assert.throws(() => assertCanStartRegular(
      therapy), {code: "failed-precondition"});
  assert.throws(() => assertCanStartRegular({...therapy,
    citas: [{...completed, tipoSesion: "regular"}]}),
  {code: "failed-precondition"});
  assert.throws(() => assertCanStartRegular({...therapy,
    citas: [completed, {estado: "confirmada"}]}),
  {code: "failed-precondition"});
  assert.throws(() => assertCanStartRegular({...therapy,
    estado: "pausado", citas: [completed]}),
  {code: "failed-precondition"});
  assert.doesNotThrow(() => assertCanStartRegular({...therapy,
    citas: [completed, {estado: "cancelada"}]}));
});
