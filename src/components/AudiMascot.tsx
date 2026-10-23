import { useEffect, useRef, useState } from "react";
import { motion, useMotionValue, useSpring, useReducedMotion, useTransform } from "motion/react";

interface AudiMascotProps {
  mood: "happy" | "listening" | "quizzing" | "sleeping" | "celebrating" | "sad";
  className?: string;
}

// Audi — Audibook's mascot. An original character: a violet cat wearing
// over-ear headphones, drawn on a rounded-triangle head with tall pointed
// ears and a whiskered muzzle. Deliberately distinct from any existing
// app mascot in silhouette, species, and palette.
//
// What makes Audi feel alive is that nothing moves in lockstep: the body
// breathes, the head sways and turns toward your finger or cursor, the
// eyes lead the head (parallax), each ear twitches on its own uneven
// rhythm, blinks come at random intervals (sometimes twice), and a tap is
// a pet — Audi squints happily and flicks an ear. All of it stops for
// people who ask their device for reduced motion.

const rand = (min: number, max: number) => min + Math.random() * (max - min);

export default function AudiMascot({ mood, className = "w-40 h-40" }: AudiMascotProps) {
  const still = useReducedMotion();
  const ref = useRef<SVGSVGElement>(null);
  const [blink, setBlink] = useState(false);
  const [petted, setPetted] = useState(false);

  const awake = mood !== "sleeping";
  const eyeOpen = awake && mood !== "sad" && !petted;

  // Gaze: eyes move most, head a little, so the face reads as 3D
  const gazeX = useMotionValue(0);
  const gazeY = useMotionValue(0);
  const spring = { stiffness: 120, damping: 14, mass: 0.6 };
  const eyeX = useSpring(useTransform(gazeX, (v) => v * 5), spring);
  const eyeY = useSpring(useTransform(gazeY, (v) => v * 3.5), spring);
  const headX = useSpring(useTransform(gazeX, (v) => v * 2.5), spring);
  const headTurn = useSpring(useTransform(gazeX, (v) => v * 4), spring);
  const shineX = useTransform(eyeX, (v) => v * 0.4);

  // Follow the pointer; when it rests, Audi glances around on its own
  useEffect(() => {
    if (still || !awake) {
      gazeX.set(0);
      gazeY.set(0);
      return;
    }
    let lastMove = 0;
    let idle: number;
    const onMove = (e: PointerEvent) => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      lastMove = Date.now();
      const clamp = (v: number) => Math.max(-1, Math.min(1, v));
      gazeX.set(clamp((e.clientX - (r.left + r.width / 2)) / 260));
      gazeY.set(clamp((e.clientY - (r.top + r.height / 2)) / 260));
    };
    const glance = () => {
      if (Date.now() - lastMove > 2500) {
        const centre = Math.random() < 0.35;
        gazeX.set(centre ? 0 : rand(-0.9, 0.9));
        gazeY.set(centre ? 0 : rand(-0.5, 0.7));
      }
      idle = window.setTimeout(glance, rand(1400, 3800));
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    idle = window.setTimeout(glance, rand(800, 2000));
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.clearTimeout(idle);
    };
  }, [still, awake, gazeX, gazeY]);

  // Natural blinking: irregular gaps, quick lids, the odd double blink
  useEffect(() => {
    if (still || !awake) return;
    let t: number;
    const once = (then?: () => void) => {
      setBlink(true);
      t = window.setTimeout(() => {
        setBlink(false);
        then?.();
      }, 130);
    };
    const schedule = () => {
      t = window.setTimeout(() => {
        if (Math.random() < 0.2) once(() => (t = window.setTimeout(() => once(schedule), 170)));
        else once(schedule);
      }, rand(2200, 5600));
    };
    schedule();
    return () => window.clearTimeout(t);
  }, [still, awake]);

  const pet = () => {
    if (still || petted) return;
    setPetted(true);
    window.setTimeout(() => setPetted(false), 1300);
  };

  const loop = (duration: number, extra: object = {}) => (still ? { duration: 0 } : { duration, repeat: Infinity, ease: "easeInOut" as const, ...extra });

  // Whole-body motion per mood (breathing is always underneath)
  const body =
    still ? {} :
    mood === "celebrating" ? { y: [0, -12, 0, 0], scaleY: [1, 1.04, 0.94, 1], scaleX: [1, 0.97, 1.05, 1] } :
    mood === "sleeping" ? { scaleY: [1, 1.035, 1], y: [0, -1, 0] } :
    { scaleY: [1, 1.018, 1], y: [0, -1.2, 0] };
  const bodyT = mood === "celebrating" ? loop(0.75, { times: [0, 0.4, 0.75, 1] }) : loop(mood === "sleeping" ? 4.2 : 3.2);

  // Head: slow curious sway, nodding to the beat while listening
  const head =
    still ? {} :
    petted ? { rotate: [0, -9, -7, 0] } :
    mood === "listening" ? { rotate: [0, 2.5, 0, -2.5, 0], y: [0, 2, 0, 2, 0] } :
    mood === "quizzing" ? { rotate: [7, 9, 7] } :
    mood === "sad" ? { rotate: [-3, -1, -3], y: [4, 5, 4] } :
    mood === "sleeping" ? { rotate: [-6, -4, -6], y: [5, 6, 5] } :
    mood === "celebrating" ? { rotate: [0, -4, 4, 0] } :
    { rotate: [0, 1.6, 0, -1.2, 0] };
  const headT = petted ? { duration: 1.2 } : loop(mood === "listening" ? 1.7 : mood === "celebrating" ? 0.75 : 6.5);

  // Ears: perked, drooped, or twitching on two unrelated rhythms
  const droop = mood === "sleeping" || mood === "sad";
  const ear = (side: 1 | -1) =>
    still ? {} :
    droop ? { rotate: side * -16 } :
    petted ? { rotate: [0, side * -22, side * 6, 0] } :
    mood === "listening" ? { rotate: [0, side * 4, 0] } :
    { rotate: [0, 0, side * -14, side * 5, 0, 0] };
  const earT = (side: 1 | -1) =>
    droop ? { duration: 0.8 } :
    petted ? { duration: 0.5 } :
    mood === "listening" ? loop(1.7, { delay: side === 1 ? 0 : 0.2 }) :
    loop(side === 1 ? 5.3 : 7.1, { times: [0, 0.62, 0.66, 0.7, 0.74, 1], ease: "easeOut", delay: side === 1 ? 0.4 : 2.1 });

  return (
    <div className={`relative flex items-center justify-center ${className}`} id="audi-mascot-container">
      <motion.svg
        ref={ref}
        viewBox="0 0 200 200"
        className="w-full h-full drop-shadow-lg cursor-pointer"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        onPointerDown={pet}
        whileTap={still ? undefined : { scale: 0.95 }}
        role="img"
        aria-label="Audi the cat"
      >
        {/* Ambient listening glow */}
        <motion.circle
          cx="100" cy="106" r="78" fill="#6D4AFF" fillOpacity="0.1"
          animate={mood === "listening" && !still ? { scale: [1, 1.1, 1], opacity: [0.1, 0.22, 0.1] } : { scale: 1, opacity: 0.1 }}
          transition={loop(1.7)}
        />

        {/* Body: breathing / bouncing, anchored at the chin */}
        <motion.g animate={body} transition={bodyT} style={{ originX: 0.5, originY: 1 }}>
          {/* Head: sway + turn toward what Audi is looking at */}
          <motion.g style={{ x: headX, originX: 0.5, originY: 0.85 }}>
            <motion.g style={{ rotate: headTurn, originX: 0.5, originY: 0.85 }}>
              <motion.g animate={head} transition={headT} style={{ originX: 0.5, originY: 0.85 }}>
                {/* Ears — rotate from their base, each on its own clock */}
                <motion.g animate={ear(1)} transition={earT(1)} style={{ originX: 0.75, originY: 1 }}>
                  <path d="M52,86 L58,36 L98,64 Z" fill="#6D4AFF" />
                  <path d="M62,80 L66,50 L88,66 Z" fill="#FF8FB1" fillOpacity="0.75" />
                </motion.g>
                <motion.g animate={ear(-1)} transition={earT(-1)} style={{ originX: 0.25, originY: 1 }}>
                  <path d="M148,86 L142,36 L102,64 Z" fill="#6D4AFF" />
                  <path d="M138,80 L134,50 L112,66 Z" fill="#FF8FB1" fillOpacity="0.75" />
                </motion.g>

                {/* Head — wide rounded triangle, tapering to a soft chin */}
                <path d="M100,58 C142,58 158,86 158,112 C158,146 132,166 100,166 C68,166 42,146 42,112 C42,86 58,58 100,58 Z" fill="#6D4AFF" />

                {/* Muzzle patch */}
                <path d="M100,116 C124,116 132,130 132,141 C132,154 118,162 100,162 C82,162 68,154 68,141 C68,130 76,116 100,116 Z" fill="#F3EFFF" />

                {/* Eyes — lead the head; lids blink fast */}
                <motion.g style={{ x: eyeX, y: eyeY }}>
                  {eyeOpen ? (
                    [78, 122].map((cx) => (
                      <motion.g key={cx} animate={{ scaleY: blink ? 0.08 : mood === "happy" || mood === "listening" ? [1, 1, 0.9, 1] : 1 }}
                        transition={blink ? { duration: 0.07 } : loop(4.5, { times: [0, 0.5, 0.6, 1] })} style={{ originX: 0.5, originY: 0.55 }}>
                        <ellipse cx={cx} cy="104" rx="12" ry="14" fill="#1B1235" />
                        <motion.circle cx={cx - 4} cy="99" r="4.2" fill="#ffffff" style={{ x: shineX }} />
                        <circle cx={cx + 4} cy="110" r="1.8" fill="#ffffff" opacity="0.6" />
                      </motion.g>
                    ))
                  ) : mood === "sleeping" ? (
                    <>
                      <path d="M66,104 Q78,113 90,104" stroke="#1B1235" strokeWidth="4.5" strokeLinecap="round" />
                      <path d="M110,104 Q122,113 134,104" stroke="#1B1235" strokeWidth="4.5" strokeLinecap="round" />
                    </>
                  ) : (
                    /* Happy squint when petted; soft frown arcs when sad */
                    <>
                      <path d="M66,108 Q78,96 90,108" stroke="#1B1235" strokeWidth="4.5" strokeLinecap="round" />
                      <path d="M110,108 Q122,96 134,108" stroke="#1B1235" strokeWidth="4.5" strokeLinecap="round" />
                    </>
                  )}
                </motion.g>

                {/* Blush when petted or celebrating */}
                <motion.g animate={{ opacity: petted || mood === "celebrating" ? 0.55 : 0 }} transition={{ duration: 0.3 }}>
                  <ellipse cx="64" cy="124" rx="9" ry="5" fill="#FF8FB1" />
                  <ellipse cx="136" cy="124" rx="9" ry="5" fill="#FF8FB1" />
                </motion.g>

                {/* Nose sniffs now and then */}
                <motion.path
                  d="M93,128 L107,128 L100,137 Z" fill="#FF7A45"
                  animate={still ? {} : { scale: [1, 1, 1.12, 1, 1.1, 1] }}
                  transition={loop(mood === "celebrating" ? 0.8 : 6, { times: [0, 0.8, 0.84, 0.88, 0.92, 1] })}
                  style={{ originX: 0.5, originY: 0.5 }}
                />
                {/* Mouth: opens a little to purr when petted or cheering */}
                <motion.path
                  stroke="#1B1235" strokeWidth="3.5" strokeLinecap="round"
                  initial={false}
                  animate={{ d: mood === "sad" ? "M88,152 Q100,144 112,152" : petted || mood === "celebrating" ? "M86,140 Q100,158 114,140" : "M88,141 Q100,152 112,141" }}
                  transition={{ duration: 0.3 }}
                />

                {/* Whiskers twitch with the nose */}
                {[1, -1].map((side) => (
                  <motion.g key={side} stroke="#1B1235" strokeWidth="2.6" strokeLinecap="round" opacity="0.55"
                    animate={still ? {} : { rotate: [0, 0, side * 5, 0, side * 3, 0] }}
                    transition={loop(6, { times: [0, 0.8, 0.84, 0.88, 0.92, 1] })}
                    style={{ originX: side === 1 ? 1 : 0, originY: 0.5 }}>
                    {side === 1 ? <><path d="M64,132 L44,127" /><path d="M64,140 L43,141" /></> : <><path d="M136,132 L156,127" /><path d="M136,140 L157,141" /></>}
                  </motion.g>
                ))}

                {/* Headphones — always on; they are the brand signature */}
                <path d="M40,110 C34,54 166,54 160,110" stroke="#00B3A4" strokeWidth="9" strokeLinecap="round" />
                <rect x="28" y="96" width="24" height="40" rx="12" fill="#00B3A4" />
                <rect x="148" y="96" width="24" height="40" rx="12" fill="#00B3A4" />
                <motion.rect x="36" y="106" width="8" height="20" rx="4" fill="#CFFAF5"
                  animate={mood === "listening" && !still ? { opacity: [0.6, 1, 0.6] } : { opacity: 1 }} transition={loop(0.85)} />
                <motion.rect x="156" y="106" width="8" height="20" rx="4" fill="#CFFAF5"
                  animate={mood === "listening" && !still ? { opacity: [0.6, 1, 0.6] } : { opacity: 1 }} transition={loop(0.85, { delay: 0.42 })} />
              </motion.g>
            </motion.g>
          </motion.g>
        </motion.g>

        {/* Sound waves while listening */}
        {mood === "listening" && !still &&
          [0, 1].map((i) => (
            <motion.path
              key={i}
              d={i === 0 ? "M22,96 Q12,110 22,124" : "M178,96 Q188,110 178,124"}
              stroke="#00B3A4" strokeWidth="3.5" strokeLinecap="round"
              animate={{ opacity: [0.2, 1, 0.2], scale: [0.9, 1.1, 0.9] }}
              transition={{ duration: 1.6, repeat: Infinity, delay: i * 0.3 }}
            />
          ))}

        {/* Sleeping Zs */}
        {mood === "sleeping" && (
          <g fill="#00B3A4" fontWeight="bold">
            <motion.text x="148" y="60" fontSize="17" animate={still ? {} : { opacity: [0, 1, 0], y: [60, 44] }} transition={{ duration: 3, repeat: Infinity }}>Z</motion.text>
            <motion.text x="165" y="40" fontSize="23" animate={still ? {} : { opacity: [0, 1, 0], y: [40, 22] }} transition={{ duration: 3, repeat: Infinity, delay: 1 }}>Z</motion.text>
          </g>
        )}

        {/* Celebration sparks */}
        {mood === "celebrating" && !still &&
          [{ x: 30, y: 60 }, { x: 170, y: 66 }, { x: 44, y: 168 }, { x: 158, y: 172 }].map((p, i) => (
            <motion.circle key={i} cx={p.x} cy={p.y} r="5" fill={i % 2 ? "#FF7A45" : "#FFC53D"}
              animate={{ scale: [0, 1.3, 0], opacity: [0, 1, 0] }}
              transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.18 }} />
          ))}
      </motion.svg>
    </div>
  );
}
