import {
  doc,
  getDoc,
} from "firebase/firestore";
import { db } from "@/plugins/Firebase/firestore";

const USERS_COLLECTION = "users";
const PROFILES_COLLECTION = "profiles";

export async function getUserById(uid) {
  if (!uid) {
    return null;
  }

  const userRef = doc(db, USERS_COLLECTION, uid);
  const snapshot = await getDoc(userRef);

  return snapshot.exists()
    ? {
        id: snapshot.id,
        ...snapshot.data(),
      }
    : null;
}

export async function getProfileByUserId(uid) {
  if (!uid) {
    return null;
  }

  const profileRef = doc(db, PROFILES_COLLECTION, uid);
  const snapshot = await getDoc(profileRef);

  return snapshot.exists()
    ? {
        id: snapshot.id,
        ...snapshot.data(),
      }
    : null;
}
