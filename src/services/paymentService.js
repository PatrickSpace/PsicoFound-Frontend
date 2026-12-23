import { watchPagedQuery } from "./pagedQuery";
import {
  collection, doc, onSnapshot, orderBy, query, where,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app } from "@/plugins/Firebase/firebase";
import { db } from "@/plugins/Firebase/firestore";

const functions = getFunctions(
  app, import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION || "southamerica-east1"
);
const selectRateCallable = httpsCallable(functions, "setPsychologistPaymentRate");
const quoteCallable = httpsCallable(functions, "getBookingQuote");
const submittedCallable = httpsCallable(functions, "markPaymentSubmitted");
const refundCallable = httpsCallable(functions, "requestPaymentRefundReview");



export function watchPaymentRates(onData, onError) {
  return onSnapshot(collection(db, "payment_rates"), (snapshot) => {
    const rates = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    onData(rates.sort((a, b) => a.amountMinor - b.amountMinor || a.name.localeCompare(b.name)));
  }, onError);
}

export function watchTherapistRate(therapistId, onData, onError) {
  return onSnapshot(doc(db, "therapists", therapistId), (snapshot) => {
    onData(snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null);
  }, onError);
}



export async function setPsychologistPaymentRate(data) {
  const result = await selectRateCallable(data);
  return result.data;
}



export async function getBookingQuote(therapistId, availabilitySlotId = "", therapyId = "", { startNewTherapy = false } = {}) {
  const response = await quoteCallable({
    therapistId, availabilitySlotId,
    ...(therapyId ? { therapyId } : startNewTherapy ? { startNewTherapy: true } : {}),
  });
  return response.data;
}

export async function markPaymentSubmitted(operationId) {
  const response = await submittedCallable({ operationId });
  return response.data;
}

export async function requestPaymentRefundReview(operationId, reason) {
  const response = await refundCallable({ operationId, reason });
  return response.data;
}

export function watchPatientPaymentOperations(uid, onData, onError) {
  if (!uid) return () => {};
  const paymentQuery = query(
    collection(db, "payment_operations"),
    where("patientUid", "==", uid),
    orderBy("createdAt", "desc")
  );
  return watchPagedQuery(paymentQuery, onData, onError);
}

export async function createPaymentCheckout(operationId) {
  const response = await httpsCallable(functions, "createPaymentCheckout")({ operationId });
  return response.data;
}

export async function refreshOwnPaymentReservation(operationId) {
  return (await httpsCallable(functions, "refreshOwnPaymentReservation")({operationId})).data;
}

export const locationPricingEnabled = import.meta.env.VITE_ENABLE_LOCATION_PRICING === "true";
export const exploratorySessionsEnabled = locationPricingEnabled && import.meta.env.VITE_ENABLE_EXPLORATORY_SESSIONS === "true";

export async function getBookingOffers(therapistId) {
  return (await httpsCallable(functions, "managePsychologistBookingOffers")({therapistId, action: "get"})).data;
}

export async function saveBookingOffers(therapistId, data) {
  return (await httpsCallable(functions, "managePsychologistBookingOffers")({ ...data, therapistId, action: "save" })).data;
}
