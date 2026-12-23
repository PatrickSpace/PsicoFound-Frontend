/* eslint-disable max-len */
const firestoreAdmin = require("firebase-admin/firestore");
const {FieldValue} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");

const CATEGORIES = new Set(["error", "sugerencia", "comentario"]);

function cleanText(value, max, required = false) {
  const result = typeof value === "string" ? value.trim() : "";
  if ((required && !result) || result.length > max) {
    throw new HttpsError("invalid-argument", "Revisa los datos ingresados.");
  }
  return result;
}

function requestId(value) {
  const result = cleanText(value, 100, true);
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(result)) {
    throw new HttpsError("invalid-argument", "La solicitud no es válida.");
  }
  return result;
}

async function createSupportRequest(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  }
  const data = request.data || {};
  const category = cleanText(data.category, 30, true).toLowerCase();
  const message = cleanText(data.message, 1200, true);
  const operationId = requestId(data.requestId);
  if (!CATEGORIES.has(category)) {
    throw new HttpsError("invalid-argument", "Selecciona un tipo válido.");
  }
  const db = firestoreAdmin.getFirestore();
  const userSnapshot = await db.doc(`users/${request.auth.uid}`).get();
  const user = userSnapshot.data() || {};
  const ref = db.doc(`support_requests/${request.auth.uid}_${operationId}`);
  const paymentOperationId = cleanText(data.paymentOperationId, 128);
  if (paymentOperationId && !/^[A-Za-z0-9_-]+$/.test(paymentOperationId)) {
    throw new HttpsError("invalid-argument", "La operación de pago no es válida.");
  }
  return db.runTransaction(async (transaction) => {
    const existing = await transaction.get(ref);
    if (existing.exists) {
      const saved = existing.data();
      if (saved.category !== category || saved.message !== message ||
          (saved.paymentOperationId || "") !== paymentOperationId) {
        throw new HttpsError("already-exists", "Usa otra solicitud para datos distintos.");
      }
      return {id: ref.id, status: saved.status, category: saved.category};
    }
    let payment = null;
    if (paymentOperationId) {
      payment = (await transaction.get(db.doc(`payment_operations/${paymentOperationId}`))).data();
      if (!payment || payment.patientUid !== request.auth.uid) {
        throw new HttpsError("permission-denied", "La operación no te pertenece.");
      }
    }
    transaction.create(ref, {
      requesterUid: request.auth.uid,
      requesterName: user.nombre || request.auth.token.name || "Usuario",
      requesterEmail: request.auth.token.email || user.email || "",
      category,
      message,
      ...(payment ? {paymentOperationId, paymentReference: payment.reference || paymentOperationId} : {}),
      status: "open",
      responses: [],
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return {id: ref.id, status: "open", category};
  });
}

module.exports = {
  createSupportRequest,
};
