const STORAGE_KEY = "swarm.chat.completion-sound";
const SOUND_URL = "/audio/chat-completion.mp3";

let enabledForSession = true;
let audioContext: AudioContext | undefined;
let soundBuffer: Promise<AudioBuffer> | undefined;

export function isCompletionSoundEnabled(): boolean {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored !== null) return stored !== "off";
  } catch { /* Keep the current preference when storage is unavailable. */ }
  return enabledForSession;
}

export function setCompletionSoundEnabled(enabled: boolean): void {
  enabledForSession = enabled;
  try { window.localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off"); }
  catch { /* Keep the preference for this session. */ }
}

async function prepareCompletionSound(): Promise<void> {
  if (!audioContext) audioContext = new AudioContext();
  if (audioContext.state !== "running") await audioContext.resume();
}

/** Browsers require a user gesture before a page can play notification audio. */
export function listenForCompletionSoundGesture(): () => void {
  const prepare = () => {
    if (isCompletionSoundEnabled()) void prepareCompletionSound().catch(() => undefined);
  };
  window.addEventListener("pointerup", prepare);
  window.addEventListener("keydown", prepare);
  return () => {
    window.removeEventListener("pointerup", prepare);
    window.removeEventListener("keydown", prepare);
  };
}

export async function playCompletionSound({ preview = false } = {}): Promise<void> {
  try {
    if (preview) await prepareCompletionSound();
    const context = audioContext;
    if (!context || context.state !== "running" || (!preview && !isCompletionSoundEnabled())) return;
    const buffer = await (soundBuffer ??= fetch(SOUND_URL).then(async (response) => {
      if (!response.ok) throw new Error("Completion sound unavailable");
      return context.decodeAudioData(await response.arrayBuffer());
    }).catch((error: unknown) => {
      soundBuffer = undefined;
      throw error;
    }));
    if (!preview && !isCompletionSoundEnabled()) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
  } catch { /* A failed sound should never interrupt chat updates. */ }
}
