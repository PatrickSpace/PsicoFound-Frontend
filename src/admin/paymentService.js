import * as shared from "../services/paymentService.js";
import { diagnosticError } from "./diagnostics.js";
export * from "../services/paymentService.js";
export async function savePaymentRate(data){try{return await shared.savePaymentRate(data)}catch(error){throw diagnosticError(error,"savePaymentRate")}}
export async function getPaymentRateHistory(...args){try{return await shared.getPaymentRateHistory(...args)}catch(error){throw diagnosticError(error,"firestore.payment_rates.versions")}}
