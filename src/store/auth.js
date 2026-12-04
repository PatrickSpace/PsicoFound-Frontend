import { computed, ref } from "vue";
import { defineStore } from "pinia";
import { signOut } from "firebase/auth";
import { auth } from "@/plugins/Firebase/firebase";
import { useAppContextStore } from "@/store/appContext";

export const useAuthStore = defineStore("auth", () => {
  const currentUser = ref(null);
  const isReady = ref(false);
  const sessionGeneration = ref(0);
  const switchingAccount = ref(false);

  async function leaveRegistrationAccount(goToLogin) {
    if (switchingAccount.value || !auth.currentUser) return;
    switchingAccount.value = true;
    try {
      await signOut(auth);
      if (!auth.currentUser) await goToLogin();
    } finally {
      switchingAccount.value = false;
    }
  }

  let initialization;
  function initAuth() {
    if (initialization) return initialization;
    initialization = initialize().catch(error => { initialization = null; throw error; });
    return initialization;
  }

  async function initialize() {
    const { observeAuth } = await import("@/plugins/Firebase/authObserver");
    return new Promise(resolve => {
      observeAuth(user => {
        const appContext = useAppContextStore();
        const changed = currentUser.value?.uid !== user?.uid;
        if (!user || changed) appContext.reset();
        if (changed) sessionGeneration.value++;
        currentUser.value = user;
        isReady.value = true;
        if (user?.uid) appContext.loadForUser(user.uid).catch(error => console.error("Could not load account context", error));
        resolve(user);
      });
    });
  }

  const isAuthenticated = computed(() => Boolean(currentUser.value));
  const userName = computed(() => {
    const user = currentUser.value;

    if (!user) {
      return "Usuario";
    }

    return user.displayName || user.email?.split("@")[0] || "Usuario";
  });

  return {
    currentUser,
    sessionGeneration,
    switchingAccount,
    leaveRegistrationAccount,
    isReady,
    isAuthenticated,
    userName,
    initAuth,
  };
});
