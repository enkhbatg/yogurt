import { existsSync } from 'node:fs'
import type { HeardSegment } from './parakeet'

/**
 * Nemotron 3.5 streaming ASR fine-tuned for Mongolian (Enkhbat0822/nemotron-asr-streaming-mn-pilot, its F16 GGUF: the
 * Q8_0 one repeats words), run by NVIDIA's NeMo-Speech.cpp (`nemo-speech serve`). When Mongolian is the spoken
 * language, it reads both tracks instead of whisper, whose Mongolian is weak. This file is the plain logic: where the
 * program and the model are, what a request carries, and how its words become lines.
 */

/** the prompt slot the fine-tune was trained in; without it the server falls back to `auto`, which it never learned */
export const NEMOTRON_LANGUAGE = 'mn-MN'
/** the name the notes and the language counts use for what Nemotron reads (whisper's own name for it) */
export const NEMOTRON_LANGUAGE_NAME = 'mongolian'

export type NemotronSetup = { binary: string; model: string }

/**
 * Where nemo-speech and the GGUF are: YOGURT_NEMO_SPEECH and YOGURT_NEMOTRON_MODEL, else "nemotron": { "binary",
 * "model" } in settings.json, else the first of `defaults` that is there. Both files must exist; otherwise null, and
 * Mongolian falls back to whisper (told "mn").
 */
export function nemotronSetup(
  env: Record<string, string | undefined>,
  settings: { nemotron?: unknown } = {},
  defaults: { binary?: string[]; model?: string[] } = {},
  exists: (path: string) => boolean = existsSync,
): NemotronSetup | null {
  const saved = (settings.nemotron && typeof settings.nemotron === 'object' ? settings.nemotron : {}) as { binary?: unknown; model?: unknown }
  const pick = (fromEnv: string | undefined, fromSettings: unknown, fallbacks: string[] = []) => {
    const named = [fromEnv?.trim(), typeof fromSettings === 'string' ? fromSettings.trim() : undefined].filter((x): x is string => !!x)
    // a path someone named on purpose and that isn't there is not quietly swapped for another
    if (named.length) return exists(named[0]) ? named[0] : null
    return fallbacks.find((f) => exists(f)) ?? null
  }
  const binary = pick(env.YOGURT_NEMO_SPEECH, saved.binary, defaults.binary)
  const model = pick(env.YOGURT_NEMOTRON_MODEL, saved.model, defaults.model)
  return binary && model ? { binary, model } : null
}

/**
 * `nemo-speech serve`'s arguments: the HTTP API only, on this address, with the GGUF on the Mac's graphics or the
 * processor. diarization: the GGUF is Nemotron 3 Diarization (asr/diarize.ts), served alone.
 */
export function nemotronArgs(o: { model: string; port: number; cpuOnly?: boolean; platform?: string; diarization?: boolean }): string[] {
  const device = o.cpuOnly ? 'cpu' : (o.platform ?? process.platform) === 'darwin' ? 'metal' : 'auto'
  return ['serve', '--host', '127.0.0.1', '--port', String(o.port), '--no-ui', o.diarization ? '--diar-model' : '--asr-model', o.model, '--device', device]
}

/** what `POST /v1/audio/transcriptions` is sent besides the file: Mongolian, with each word's times */
export const nemotronFields = (): Record<string, string> => ({
  language: NEMOTRON_LANGUAGE,
  response_format: 'verbose_json',
  'timestamp_granularities[]': 'word',
})

/** a word as nemo-speech's verbose_json has it: seconds into the audio */
export type NemotronWord = { word: string; start: number; end: number; confidence?: number }
export type NemotronAnswer = { text?: string; duration?: number; words?: NemotronWord[] }

const SENTENCE_END = /[.?!…]["'”’)\]»]*$/
/** a pause this long between two words starts a new line, so a long chunk is not one wall of text */
export const NEMOTRON_LINE_GAP_S = 1

/**
 * nemo-speech's words as whisper-shaped segments (asr/transcribe.ts reads both the same way): words start with a space,
 * a line ends where a sentence does or at a pause of a second. No words but a text: one line over the whole audio.
 */
export function nemotronSegments(a: NemotronAnswer, seconds: number): HeardSegment[] {
  const words = (a.words ?? [])
    .map((w) => ({ word: String(w.word ?? '').trim(), start: Number(w.start), end: Number(w.end) }))
    .filter((w) => w.word && Number.isFinite(w.start) && Number.isFinite(w.end))
  if (!words.length) {
    const text = (a.text ?? '').replace(/\s+/g, ' ').trim()
    return text ? [{ start: 0, end: a.duration ?? seconds, text: ` ${text}` }] : []
  }
  const out: HeardSegment[] = []
  let open: HeardSegment | undefined
  for (const w of words) {
    if (open && w.start - open.end >= NEMOTRON_LINE_GAP_S) open = undefined
    if (!open) { open = { start: w.start, end: w.end, text: '', words: [] }; out.push(open) }
    open.text += ` ${w.word}`
    open.end = Math.max(open.end, w.end)
    open.words!.push({ word: ` ${w.word}`, start: w.start, end: w.end })
    if (SENTENCE_END.test(w.word)) open = undefined
  }
  return out
}

/** whisper's name for Mongolian, its code, or a locale of it */
export const isMongolian = (language: string | null | undefined): boolean => {
  const l = (language ?? '').trim().toLowerCase()
  return l === NEMOTRON_LANGUAGE_NAME || l.split(/[-_]/)[0] === 'mn'
}

/** how much of a text's letters are Cyrillic (0 with no letters) */
export function cyrillicShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? []
  if (!letters.length) return 0
  return letters.filter((ch) => /\p{Script=Cyrillic}/u.test(ch)).length / letters.length
}
/**
 * Multi-language: whisper's small models can't tell Mongolian (a radio clip came out "persian", 0.25, with no words),
 * so a chunk whisper is unsure of is read by Nemotron as well, and it is Mongolian when that reading is at least this
 * Cyrillic. Nemotron writes English it hears in Latin, so a Mongolian sentence with English in it still counts, and an
 * English one does not. (Russian and the like are heard by whisper itself, sure of them, and never get here.)
 */
export const NEMOTRON_CYRILLIC = 0.3

/** nemo-speech alone (diarization needs no Nemotron ASR model): as nemotronSetup finds it */
export function nemoSpeechBinary(env: Record<string, string | undefined>, settings: { nemotron?: unknown } = {}, defaults: string[] = [], exists: (path: string) => boolean = existsSync): string | null {
  const saved = settings.nemotron && typeof settings.nemotron === 'object' ? (settings.nemotron as { binary?: unknown }).binary : undefined
  const named = [env.YOGURT_NEMO_SPEECH?.trim(), typeof saved === 'string' ? saved.trim() : undefined].find((x): x is string => !!x)
  if (named) return exists(named) ? named : null
  return defaults.find((d) => exists(d)) ?? null
}
