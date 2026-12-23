// Admin UI diagnostics deliberately whitelist technical metadata; never include
// request arguments, raw SDK details, stack traces or tokens in the interface.
const codePattern=/^[a-z][a-z0-9/_-]{0,79}$/i;
const operationPattern=/^[a-z][a-z0-9_.:/-]{0,95}$/i;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function diagnosticContext(error,operation="admin") {
  const code=typeof error?.code==="string"&&codePattern.test(error.code)?error.code:"unknown";
  const action=typeof operation==="string"&&operationPattern.test(operation)?operation:"admin";
  const reference=typeof error?.details?.correlationId==="string"&&uuidPattern.test(error.details.correlationId)?error.details.correlationId:"";
  const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:null;
  return {code,action,reference,status};
}
const explanations={"permission-denied":"Permisos insuficientes para la operación.","unauthenticated":"La sesión no está autenticada o expiró.","unavailable":"El servicio no está disponible temporalmente.","deadline-exceeded":"La operación superó el tiempo de espera.","failed-precondition":"No se cumplen los requisitos previos de la operación.","invalid-argument":"La entrada no cumple las validaciones.","not-found":"No se encontró el recurso solicitado.","aborted":"El registro cambió o se interrumpió la operación.","already-exists":"El recurso ya existe.","resource-exhausted":"Se alcanzó un límite del servicio.","internal":"El servidor devolvió un error interno."};
export function formatDiagnostic(error,operation,fallback="No se pudo completar la operación.") {
  const {code,action,reference,status}=diagnosticContext(error,operation);
  // Known Firebase errors carry a stable code. Keep generic UX text for unknown
  // errors instead of exposing arbitrary strings from API responses.
  const explanation=explanations[code.split("/").at(-1)]||fallback;
  return [explanation,`Operación: ${action}`,`Código: ${code}`,status?`HTTP: ${status}`:"",reference?`Referencia: ${reference}`:""].filter(Boolean).join(" · ");
}
export function diagnosticError(error,operation,fallback) {
  const result=new Error(formatDiagnostic(error,operation,fallback));
  result.name="AdminDiagnosticError";
  result.code=diagnosticContext(error,operation).code;
  return result;
}
