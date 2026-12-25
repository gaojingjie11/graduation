import { watch } from "vue";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import { activeSession } from "../../api/thesis";

// Only the entry ID goes into browser history. A new visit to the same URL
// should start fresh, even if it replaces a discarded forward entry.
const positions = new Map<string, { path: string; value: unknown }>();
let sequence = 0;
watch([() => activeSession.value?.username, () => activeSession.value?.accessRevision],
  () => positions.clear(), { flush: "sync" });

export function usePageReturn<T>(capture: () => T): T | undefined {
  const route = useRoute();
  const history = useRouter().options.history;
  const owner = activeSession.value;
  const record = route.matched[route.matched.length - 1];
  function entry() {
    const id = history.state?.readingId;
    if (typeof id === "string") return id;
    const key = Date.now() + "-" + ++sequence;
    history.replace(history.location, { readingId: key });
    return key;
  }
  let id = entry();
  const saved = positions.get(id);
  positions.delete(id);
  // Vue Router reuses the list component when the selected alarm changes.
  watch(() => route.fullPath, () => {
    if (route.matched[route.matched.length - 1] === record) id = entry();
  });
  onBeforeRouteLeave((_to, from) => {
    if (!owner || owner.username !== activeSession.value?.username ||
        owner.accessRevision !== activeSession.value?.accessRevision) return;
    positions.set(id, { path: from.fullPath, value: capture() });
    if (positions.size > 24) positions.delete(positions.keys().next().value!);
  });
  return saved?.path === route.fullPath ? saved.value as T : undefined;
}
