const draftCollection = "therapy_ai_drafts_qa";

function draftRef(db, therapyId) {
  return db.collection(draftCollection).doc(therapyId);
}

function archiveDraft(tx, snapshot, reason, archivedAt) {
  const row = snapshot.data();
  if (row?.state !== "active") return;
  const {id, generation, ownerUid, version, createdAt} = row;
  // Replace the document so no turns, request IDs or derived text survive.
  tx.set(snapshot.ref, {
    id, generation, ownerUid, version, createdAt,
    state: "archived", reason, archivedAt,
  });
}

module.exports = {draftCollection, draftRef, archiveDraft};
