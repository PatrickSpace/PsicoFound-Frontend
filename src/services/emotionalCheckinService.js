import {
  collection,
  getDocs,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/plugins/Firebase/firestore";
import { callFollowup } from "@/services/followupService";

import { manualDiaryQA } from "@/services/therapyDiaryPrivacyService";

const MANUAL_DIARY_COLLECTION = "therapy_diary_entries";
const CHECKINS_COLLECTION = "emotional_checkins";

export async function createEmotionalCheckin(data = {}) {
  const manual = manualDiaryQA && Array.isArray(data.emotions);
  if (!data.terapiaId || !data.requestId || (!manual && !data.mood)) {
    throw new Error("Faltan datos para registrar el estado emocional.");
  }

  return callFollowup("createEmotionalCheckin", {
    mode: "patient",
    requestId: data.requestId,
    terapiaId: data.terapiaId,
    ...(manual ? {
      emotions: data.emotions,
      ...(data.energy == null ? {} : { energy: data.energy }),
      ...(data.sleepQuality == null ? {} : { sleepQuality: data.sleepQuality }),
    } : {
      mood: data.mood,
      intensity: Number(data.intensity || 5),
      energy: Number(data.energy || 5),
      sleepQuality: Number(data.sleepQuality || 5),
    }),
    note: data.note || "",
    tags: Array.isArray(data.tags) ? data.tags : [],
  });
}

export function amendManualDiaryEntry(data) {
  return callFollowup("amendManualDiaryEntry", data);
}

export async function getCheckinsByPatient(pacienteUid, therapyId = "") {
  if (!pacienteUid) {
    return [];
  }

  const constraints = [
    where("pacienteUid", "==", pacienteUid),
    ...(therapyId ? [where("terapiaId", "==", therapyId)] : []),
  ];
  const collections = manualDiaryQA && therapyId
    ? [CHECKINS_COLLECTION, MANUAL_DIARY_COLLECTION] : [CHECKINS_COLLECTION];
  const snapshots = await Promise.all(collections.map((name) =>
    getDocs(query(collection(db, name), ...constraints))));
  return sortCheckins(snapshots.flatMap((snapshot) =>
    snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))));
}

export async function getCheckinsByTherapist(terapeutaId) {
  if (!terapeutaId) {
    return [];
  }

  const checkinsRef = collection(db, CHECKINS_COLLECTION);
  const checkinsQuery = query(
    checkinsRef,
    where("terapeutaId", "==", terapeutaId)
  );
  const snapshot = await getDocs(checkinsQuery);

  return sortCheckins(
    snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
  );
}

export async function getSharedCheckinsByTherapy(therapyId) {
  const kinds = manualDiaryQA ? ["diary", "manual_diary"] : ["diary"];
  const entries = await Promise.all(kinds.map(async (kind) => {
    const items = [];
    let cursor = "";
    do {
      const page = await callFollowup("readPrivacyProtectedTherapyPage", {
        therapyId, kind, cursor,
      });
      items.push(...page.items);
      cursor = page.hasMore ? page.cursor : "";
    } while (cursor);
    return items;
  }));
  return sortCheckins(entries.flat());
}

export function emotionsForEntry(entry) {
  if (Array.isArray(entry.emotions)) return entry.emotions;
  return entry.mood ? [{ mood: entry.mood, intensity: entry.intensity }] : [];
}

function sortCheckins(items = []) {
  // Request identifiers can coincide across the two independent collections.
  return items.map((item) => ({
    ...item, displayKey: `${Array.isArray(item.emotions) ? "manual" : "legacy"}:${item.id}`,
  })).sort(
    (a, b) => toTime(b.createdAt || b.updatedAt) - toTime(a.createdAt || a.updatedAt)
  );
}

function toTime(value) {
  if (!value) return 0;
  if (typeof value.toDate === "function") return value.toDate().getTime();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}
