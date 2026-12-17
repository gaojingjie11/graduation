import { onMounted, onUnmounted, ref } from "vue";

// Measure the workspace, since the navigation rail also takes up table width.
export function useLedgerLayout(breakpoint = 850) {
  const ledgerPage = ref<HTMLElement>();
  const compact = ref(false);
  const observer = new ResizeObserver(([entry]) => {
    if (entry) compact.value = entry.contentRect.width < breakpoint;
  });
  onMounted(() => {
    if (ledgerPage.value) observer.observe(ledgerPage.value);
  });
  onUnmounted(() => observer.disconnect());
  return { ledgerPage, compact };
}
