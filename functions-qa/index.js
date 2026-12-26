const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { onCall } = require("firebase-functions/v2/https");
const { authorizeFoundation, DEMO_PROJECT, DATABASE } = require("./guard");

let database;

exports.qaFoundationTest = onCall({
  region: "southamerica-east1",
  serviceAccount: "lurems-qa-runtime@psicosaas-3c819.iam.gserviceaccount.com",
  enforceAppCheck: process.env.FUNCTIONS_EMULATOR !== "true",
  minInstances: 0,
  maxInstances: 1,
  timeoutSeconds: 10,
}, async (request) => {
  const { uid, role, action } = authorizeFoundation(request);
  database ??= getFirestore(initializeApp({ projectId: DEMO_PROJECT }, "foundation-qa"), DATABASE);
  const receipt = database.collection("qa_foundation_receipts").doc(uid);
  if (action === "status") {
    return { role, recorded: (await receipt.get()).exists };
  }

  await database.runTransaction(async (transaction) => {
    const previous = await transaction.get(receipt);
    if (!previous.exists) {
      transaction.create(receipt, { schemaVersion: 1, recordedAt: FieldValue.serverTimestamp() });
    }
  });
  return { role, recorded: true };
});
