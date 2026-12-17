// One cycle describes the material path, not a measured production rate.
// Four staggered billets share the transfer table. Only one occupies the junction at a time.
export const cycleSeconds = 16;
const ramp = (t: number) => Math.max(0, Math.min(1, t));
function ease(t: number) {
  const u = ramp(t);
  return u * u * (3 - 2 * u);
}

export function slabMotion(elapsed: number, slot: number, lane: number) {
  const t = (elapsed + slot * cycleSeconds / 4) % cycleSeconds;
  const exit = ease((t - 0.35) / 2.2);
  const lift = ease((t - 2.55) / 0.3) - ease((t - 4.75) / 0.3);
  const cross = ease((t - 2.85) / 1.9);
  const travel = ramp((t - 5.05) / (cycleSeconds - 5.05));
  return {
    x: -28.65 + exit * 8.35 + travel * 63.8,
    y: 2.11 + lift * 0.22,
    z: lane * (1 - cross),
    // Unload at the common rollers before returning underneath the next billet.
    carriageZ: lane * (1 - cross + ease((t - 5.15) / 2.25)),
    carriageLift: lift,
    door: ease(t / 0.36) - ease((t - 2.22) / 0.46),
    travel,
  };
}
