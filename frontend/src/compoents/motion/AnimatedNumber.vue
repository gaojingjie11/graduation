<template>
  <span class="num-flow mono" :aria-label="finalText">
    <template v-for="token in tokens" :key="token.key">
      <span v-if="token.kind === 'sym'" class="num-sym" aria-hidden="true">{{ token.char }}</span>
      <span v-else class="digit-slot" aria-hidden="true">
        <span class="digit-izer">{{ token.digit }}</span>
        <span class="digit-viewport">
          <span
            class="digit-strip"
            :class="{ 'is-rolling': animating }"
            :style="{
              '--pos': token.pos,
              '--dur': `${activeDuration}ms`,
              '--slot-delay': `${token.slotDelay}ms`,
            }"
          >
            <span v-for="(n, idx) in stripDigits" :key="idx" class="digit-cell">{{ n }}</span>
          </span>
        </span>
      </span>
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { formatValue } from "../../view/thesis/format";

interface SymToken {
  key: string;
  kind: "sym";
  char: string;
}

interface DigitToken {
  key: string;
  kind: "digit";
  digit: number;
  pos: number;
  slotDelay: number;
}

type Token = SymToken | DigitToken;

const props = withDefaults(
  defineProps<{
    value: number;
    duration?: number;
    delay?: number;
    decimals?: number;
    format?: (n: number) => string;
  }>(),
  { duration: 340, delay: 0, decimals: 0 },
);

// 30-cell vertical reel (0..9 x 3); resting band is [10..19] so up/down rolls never clip
const stripDigits = Array.from({ length: 30 }, (_, i) => i % 10);

const tokens = ref<Token[]>([]);
const animating = ref(false);
const activeDuration = ref(props.duration);

let delayTimer: number | undefined;
let settleTimer: number | undefined;
let raf1 = 0;
let raf2 = 0;

const finalText = computed(() => {
  if (!Number.isFinite(props.value)) return "—";
  return props.format ? props.format(props.value) : formatValue(props.value);
});

function clearTimers() {
  if (delayTimer !== undefined) {
    window.clearTimeout(delayTimer);
    delayTimer = undefined;
  }
  if (settleTimer !== undefined) {
    window.clearTimeout(settleTimer);
    settleTimer = undefined;
  }
  if (raf1) {
    cancelAnimationFrame(raf1);
    raf1 = 0;
  }
  if (raf2) {
    cancelAnimationFrame(raf2);
    raf2 = 0;
  }
}

/**
 * Parse formatted string into right-anchored keys so place values (ones, tens, tenths...)
 * keep stable DOM nodes when updating dynamically.
 */
function buildBaseTokens(text: string): { list: Token[]; digitIndices: number[] } {
  const chars = [...text];
  const list: Token[] = [];
  const digitIndices: number[] = [];
  let rightRank = 0;

  for (let i = chars.length - 1; i >= 0; i--) {
    const ch = chars[i];
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) {
      const d = code - 48;
      list.unshift({
        key: `d-${rightRank}`,
        kind: "digit",
        digit: d,
        pos: 10 + d,
        slotDelay: 0,
      });
      rightRank++;
    } else {
      list.unshift({
        key: `s-${chars.length - 1 - i}-${ch}`,
        kind: "sym",
        char: ch,
      });
    }
  }

  for (let i = 0; i < list.length; i++) {
    if (list[i].kind === "digit") digitIndices.push(i);
  }
  return { list, digitIndices };
}

/**
 * Leading-digit lock on mount:
 * - >= 5 digits (e.g. 1,281.5): lock first 2+ digits ("1,2"), gently roll last 3 digits (1, 2, 3 steps)
 * - 4 digits (e.g. 748.2): lock first 2 digits ("74"), gently roll last 2 digits (2, 3 steps)
 * - 2–3 digits (e.g. -15.5, 10): lock leading digits, roll last 1–2 digits
 * - 1 digit (e.g. 7, 2, 0): roll min(digit, 2) steps (0 stays 0)
 */
function mountRollSteps(totalDigits: number, orderFromLeft: number, digit: number): number {
  const fromRight = totalDigits - 1 - orderFromLeft; // 0 = rightmost digit
  if (totalDigits === 1) {
    return Math.min(digit, 2);
  }
  if (totalDigits === 2) {
    return fromRight === 0 ? 2 : 0;
  }
  if (totalDigits === 3 || totalDigits === 4) {
    if (fromRight === 0) return 3;
    if (fromRight === 1) return 2;
    return 0;
  }
  // 5+ digits (e.g. 1,281.5 or 16,128)
  if (fromRight === 0) return 3;
  if (fromRight === 1) return 2;
  if (fromRight === 2) return 1;
  return 0;
}

function scheduleNormalize(waitMs: number) {
  if (settleTimer !== undefined) window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    settleTimer = undefined;
    animating.value = false;
    tokens.value = tokens.value.map((t) =>
      t.kind === "digit" ? { ...t, pos: 10 + t.digit, slotDelay: 0 } : t,
    );
  }, waitMs);
}

function runMountAnimation(text: string) {
  clearTimers();
  const { list, digitIndices } = buildBaseTokens(text);
  const reduceMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reduceMotion || props.duration <= 0 || !digitIndices.length) {
    animating.value = false;
    tokens.value = list;
    return;
  }

  const totalDigits = digitIndices.length;
  let activeCount = 0;

  // Render pre-roll positions with transition disabled
  const preList = list.map((item) => ({ ...item }));
  digitIndices.forEach((tokenIdx, orderFromLeft) => {
    const slot = preList[tokenIdx] as DigitToken;
    const steps = mountRollSteps(totalDigits, orderFromLeft, slot.digit);
    if (steps > 0) {
      slot.pos = 10 + slot.digit - steps;
      slot.slotDelay = activeCount * 24;
      activeCount++;
    }
  });

  if (activeCount === 0) {
    animating.value = false;
    tokens.value = list;
    return;
  }

  animating.value = false;
  activeDuration.value = props.duration;
  tokens.value = preList;

  const trigger = () => {
    delayTimer = undefined;
    raf1 = requestAnimationFrame(() => {
      raf1 = 0;
      raf2 = requestAnimationFrame(() => {
        raf2 = 0;
        animating.value = true;
        tokens.value = tokens.value.map((t) =>
          t.kind === "digit" ? { ...t, pos: 10 + t.digit } : t,
        );
        scheduleNormalize(props.duration + activeCount * 24 + 50);
      });
    });
  };

  if (props.delay > 0 && typeof window !== "undefined") {
    delayTimer = window.setTimeout(trigger, props.delay);
  } else if (typeof window !== "undefined") {
    trigger();
  }
}

function runDeltaAnimation(text: string, direction: 1 | -1) {
  clearTimers();
  const { list } = buildBaseTokens(text);
  const reduceMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reduceMotion || props.duration <= 0) {
    animating.value = false;
    tokens.value = list;
    return;
  }

  const prevByKey = new Map<string, DigitToken>();
  for (const item of tokens.value) {
    if (item.kind === "digit") prevByKey.set(item.key, item);
  }

  // First snap any previous slots cleanly into [10..19] if not currently mid-roll
  const wasRolling = animating.value;
  let changedSlots = 0;

  const nextTokens = list.map((item) => {
    if (item.kind !== "digit") return item;
    const prev = prevByKey.get(item.key);
    if (!prev || prev.digit === item.digit) {
      return { ...item, pos: prev && wasRolling ? prev.pos : 10 + item.digit, slotDelay: 0 };
    }
    changedSlots++;
    if (wasRolling) {
      // Rapid scrubbing: glide directly inside middle band so it never overflows [0..29]
      return { ...item, pos: 10 + item.digit, slotDelay: 0 };
    }
    let targetPos = 10 + item.digit;
    if (direction > 0 && item.digit < prev.digit) {
      targetPos = 20 + item.digit;
    } else if (direction < 0 && item.digit > prev.digit) {
      targetPos = item.digit;
    }
    return { ...item, pos: targetPos, slotDelay: 0 };
  });

  if (changedSlots === 0) {
    tokens.value = nextTokens;
    return;
  }

  activeDuration.value = props.duration;
  if (!wasRolling) {
    // Ensure starting resting positions are committed before enabling transition
    animating.value = false;
    tokens.value = list.map((item) => {
      if (item.kind !== "digit") return item;
      const prev = prevByKey.get(item.key);
      return { ...item, pos: 10 + (prev ? prev.digit : item.digit), slotDelay: 0 };
    });
    raf1 = requestAnimationFrame(() => {
      raf1 = 0;
      animating.value = true;
      tokens.value = nextTokens;
      scheduleNormalize(props.duration + 50);
    });
  } else {
    animating.value = true;
    tokens.value = nextTokens;
    scheduleNormalize(props.duration + 50);
  }
}

watch(
  () => props.value,
  (next, prev) => {
    if (!Number.isFinite(next)) {
      clearTimers();
      animating.value = false;
      tokens.value = [{ key: "na", kind: "sym", char: "—" }];
      return;
    }
    const text = props.format ? props.format(next) : formatValue(next);
    if (prev === undefined || !Number.isFinite(prev)) {
      runMountAnimation(text);
    } else if (next !== prev) {
      runDeltaAnimation(text, next >= prev ? 1 : -1);
    }
  },
  { immediate: true },
);

onBeforeUnmount(clearTimers);
</script>

<style scoped>
.num-flow {
  display: inline-flex;
  align-items: baseline;
  vertical-align: baseline;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
}

.num-sym {
  display: inline-block;
}

.digit-slot {
  position: relative;
  display: inline-block;
  vertical-align: baseline;
}

/* Invisible native character preserves true glyph width, line-height & alphabetic baseline */
.digit-izer {
  display: inline-block;
  visibility: hidden;
  pointer-events: none;
  user-select: none;
}

.digit-viewport {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 11%, #000 89%, transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0%, #000 11%, #000 89%, transparent 100%);
}

.digit-strip {
  display: flex;
  flex-direction: column;
  width: 100%;
  will-change: transform;
  transform: translate3d(0, calc(var(--pos, 10) * -100% / 30), 0);
}

.digit-strip.is-rolling {
  transition: transform var(--dur, 340ms) cubic-bezier(0.2, 0.88, 0.24, 1) var(--slot-delay, 0ms);
}

.digit-cell {
  display: block;
  text-align: center;
  user-select: none;
}
</style>
