// Text -> espeak-ng IPA phonemes, in a worker, with piper-phonemize (WASM, GPL-3.0
// espeak-ng data; see piper/LICENSE-NOTICE.txt). Used to feed Kokoro.
// Message in:  { id, text, voice }   (voice: "en-us" | "en-gb")
// Message out: { id, sentences: string[] } or { id, error }
let ready = false;
const queue = [];

self.Module = {
  // The glue asks for its .wasm/.data relative to this worker; they live in piper/
  locateFile: (path) => new URL("piper/" + path, self.location.href).href,
  print: () => {},
  printErr: () => {},
  onRuntimeInitialized() {
    ready = piperPhonemizeInitialize() >= 0;
    if (!ready) self.postMessage({ type: "fatal", error: "espeak-ng failed to start" });
    while (queue.length) handle(queue.shift());
  },
};
importScripts("piper/piper-phonemize-wasm-main.js", "piper/piper-phonemize.js");

function handle({ id, text, voice }) {
  try {
    const out = piperPhonemize(text, voice || "en-us") || [];
    const sentences = out.filter((s) => s.length).map((s) => String.fromCodePoint(...s));
    self.postMessage({ id, sentences });
  } catch (e) {
    self.postMessage({ id, error: String((e && e.message) || e) });
  }
}

self.onmessage = (e) => (ready ? handle(e.data) : queue.push(e.data));
