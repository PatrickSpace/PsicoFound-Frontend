export function getFunctions() { return {}; }
export function httpsCallable(_functions, name) {
  return async data => {
    window.__calls.push({name, data: structuredClone(data)});
    if (name === 'getPatientCareGuide') return {data: {available: false, welcomeEligible: false}};
    return {data: {id: 'synthetic-request', status: 'open'}};
  };
}
