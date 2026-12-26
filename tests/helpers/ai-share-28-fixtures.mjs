import { httpCall } from "./patient-http.mjs";

export const therapyId = "b-active";
const who = "B";
export const secretTurn = "Conversación sintética privada";
export const secretSummary = "Ficha sintética limitada";
export const context = (action, revision) => httpCall(who, "manageAiContextConsent28", {
  therapyId, action, revision, confirm: action === "grant",
});
export const diary = (action, revision) => httpCall(who, "manageTherapyDiarySharing", {
  therapyId, action, revision, confirmShare: action === "share",
});

export async function confirmed() {
  await context("grant", 0);
  const callDraft = (action, extra = {}) => httpCall("B", "manageAiDraft28", { therapyId, action, ...extra });
  const { generation, consentRevision } = await callDraft("resume");
  const { draftId, version } = await callDraft("create", { generation, consentRevision, operationId: "sharing-draft-qa-01" });
  await callDraft("append", { draftId, version, operationId: "sharing-turn-qa-01", text: secretTurn });
  const callSummary = (action, extra) => httpCall("B", "manageAiSummary28", { therapyId, action, draftId, draftVersion: 1, ...extra });
  const preview = await callSummary("prepare");
  const edited = await callSummary("edit", {
    previewId: preview.previewId, revision: preview.revision, operationId: "sharing-edit-qa-01",
    emotion: "Calma", intensity: 7, notes: secretSummary,
  });
  const { summaryId } = await callSummary("confirm", {
    previewId: edited.previewId, revision: edited.revision, operationId: "sharing-confirm-qa-01", confirm: true,
  });
  return summaryId;
}
