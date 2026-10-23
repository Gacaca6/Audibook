import { useSyncExternalStore } from "react";
import { getHabit, todaySeconds, targetSeconds } from "./habit";

// Sleep timer shared by both engines (narrated MP3s and the device voice).
// Each engine registers how to pause itself and how to set its volume; the
// timer fades the last 30 seconds, stops at the end of a chapter or sitting,
// and a shake adds ten more minutes.

export type SleepMode = "off" | "15" | "30" | "45" | "5" | "sitting" | "chapter";

interface SleepSnapshot {
  mode: SleepMode;
  remaining: number | null; // seconds, null for chapter mode
}

type Engine = { pause: () => void; setVolume?: (v: number) => void };

let snap: SleepSnapshot = { mode: "off", remaining: null };
let endsAt: number | null = null;
let ticker: number | undefined;
const engines = new Set<Engine>();
const listeners = new Set<() => void>();

function emit(patch: Partial<SleepSnapshot>) {
  snap = { ...snap, ...patch };
  listeners.forEach((l) => l());
}

export function registerEngine(engine: Engine): () => void {
  engines.add(engine);
  return () => engines.delete(engine);
}

function setVolume(v: number) {
  engines.forEach((e) => e.setVolume?.(v));
}

function fire() {
  engines.forEach((e) => e.pause());
  setVolume(1);
  clear();
}

function tick() {
  if (endsAt === null) return;
  const remaining = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
  if (getHabit().sleep.fade && remaining <= 30) setVolume(Math.max(0.05, remaining / 30));
  emit({ remaining });
  if (remaining <= 0) fire();
}

export function setSleep(mode: SleepMode): void {
  window.clearInterval(ticker);
  setVolume(1);
  endsAt = null;
  if (mode === "off") return emit({ mode, remaining: null });
  if (mode === "chapter") return emit({ mode, remaining: null });
  const seconds =
    mode === "sitting" ? Math.max(60, targetSeconds() - todaySeconds()) : Number(mode) * 60;
  endsAt = Date.now() + seconds * 1000;
  ticker = window.setInterval(tick, 1000);
  emit({ mode, remaining: seconds });
  if (getHabit().sleep.shake) armShake();
}

export function clear(): void {
  window.clearInterval(ticker);
  endsAt = null;
  emit({ mode: "off", remaining: null });
}

/** The narrated engine asks this when a chapter ends: stop here instead of rolling on? */
export function consumeChapterStop(): boolean {
  if (snap.mode !== "chapter") return false;
  clear();
  return true;
}

export function getSleep(): SleepSnapshot {
  return snap;
}

export function useSleep(): SleepSnapshot {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSleep
  );
}

// ---- shake to extend ----

let shakeArmed = false;
let lastShake = 0;

function onMotion(e: DeviceMotionEvent) {
  const a = e.accelerationIncludingGravity;
  if (!a || endsAt === null) return;
  const force = Math.abs(a.x || 0) + Math.abs(a.y || 0) + Math.abs(a.z || 0);
  if (force > 35 && Date.now() - lastShake > 2000) {
    lastShake = Date.now();
    endsAt += 10 * 60 * 1000;
    setVolume(1);
    tick();
    navigator.vibrate?.(60);
  }
}

function armShake() {
  if (shakeArmed) return;
  shakeArmed = true;
  window.addEventListener("devicemotion", onMotion);
}

/** iOS asks for motion permission — must be called from a tap. */
export async function requestShakePermission(): Promise<boolean> {
  const DME = window.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
  if (!DME) return false;
  if (typeof DME.requestPermission === "function") {
    try {
      return (await DME.requestPermission()) === "granted";
    } catch {
      return false;
    }
  }
  return true;
}
