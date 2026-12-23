import * as shared from "../services/adminService.js";
import { diagnosticError } from "./diagnostics.js";
export {adminDate,adminRequestId} from "../services/adminService.js";
export async function adminCall(name,data={}) {
  try{return await shared.adminCall(name,data);}catch(error){throw diagnosticError(error,name);}
}
export function watchAdminCollection(name,onData,onError,options) {
  const operation="firestore."+name;
  try{return shared.watchAdminCollection(name,onData,error=>onError?.(diagnosticError(error,operation)),options);}
  catch(error){onError?.(diagnosticError(error,operation));return ()=>{};}
}
