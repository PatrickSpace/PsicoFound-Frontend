import { onBeforeUnmount } from "vue";
import { auth } from "@/plugins/Firebase/firebase";
import { useAuthStore } from "@/store/auth";

export function useAccountSession() {
  const store = useAuthStore();
  let mounted = true;
  onBeforeUnmount(() => { mounted = false; });

  return (user = auth.currentUser) => {
    const generation = store.sessionGeneration;
    return () => mounted && Boolean(user) && auth.currentUser === user &&
      store.sessionGeneration === generation;
  };
}
