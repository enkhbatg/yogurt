import { existsSync } from 'node:fs'
import { AUDIO_SPEAKER } from '../../shared/audioUpload'

/**
 * Who is who on the other side of a call, by their voices: NVIDIA's Nemotron 3 Diarization (≤ 8 speakers) run by
 * nemo-speech, after a meeting, over the whole `them` track. Call names (callNames) stay the first word: a voice that
 * already has a name on some of its lines gives it to the rest, and the others become "Speaker 1", "Speaker 2"…
 * The mic is always You and is not read. This file is the plain logic; the requests are in diarizeTrack below.
 */

export type DiarizationSetup = { binary: string; model: string }
export const DIARIZATION_FILE = 'Nemotron-3-Diarization.q8_0.gguf'

/**
 * Where the diarization GGUF is: YOGURT_NEMOTRON_DIAR_MODEL, else "nemotron": { "diarModel" } in settings.json, else
 * the first of `defaults` that is there; nemo-speech is the one Nemotron uses (asr/nemotron.ts). "diarization": false
 * in settings.json turns it off. Null: not set up, and the other side stays Them unless the call app named them.
 */
export function diarizationSetup(
  env: Record<string, string | undefined>,
  settings: { nemotron?: unknown; diarization?: unknown } = {},
  binary: string | null | undefined,
  defaults: string[] = [],
  exists: (path: string) => boolean = existsSync,
): DiarizationSetup | null {
  if (settings.diarization === false || !binary) return null
  const saved = settings.nemotron && typeof settings.nemotron === 'object' ? (settings.nemotron as { diarModel?: unknown }).diarModel : undefined
  const named = [env.YOGURT_NEMOTRON_DIAR_MODEL?.trim(), typeof saved === 'string' ? saved.trim() : undefined].find((x): x is string => !!x)
  const model = named ? (exists(named) ? named : null) : defaults.find((d) => exists(d)) ?? null
  return model ? { binary, model } : null
}

/** a stretch of one voice, in seconds into the track, as nemo-speech's /v1/audio/diarizations gives it */
export type Turn = { start: number; end: number; speaker: number | string }
export type SpeakerLine = { id: number; startMs: number; endMs: number; speaker: string | null }

/** a voice with less than this share of the lines' time, and under MIN_VOICE_MS, is taken for a stray, not a person */
export const MIN_VOICE_SHARE = 0.03
export const MIN_VOICE_MS = 10_000

/** lines nobody named: Them, or an uploaded recording's Audio */
export const unnamed = (speaker: string | null): boolean => !speaker || speaker === AUDIO_SPEAKER

/**
 * New speakers for lines nobody named. Each line goes to the voice it overlaps most; a stray voice's lines go to the
 * voice of the line before (or after). One voice in all: nothing changes (Them is right). A voice with named lines
 * (≥ 60% of its named time under one name) gives that name to its unnamed lines; the rest are numbered in the order
 * they first speak, past any "Speaker N" already used.
 */
export function speakersForLines(lines: SpeakerLine[], turns: Turn[], label: (n: number) => string): Array<{ id: number; speaker: string }> {
  const sorted = [...lines].sort((a, b) => a.startMs - b.startMs)
  const voice = new Map<number, string>()
  for (const l of sorted) {
    const overlap = new Map<string, number>()
    for (const t of turns) {
      const o = Math.min(l.endMs, t.end * 1000) - Math.max(l.startMs, t.start * 1000)
      if (o > 0) overlap.set(String(t.speaker), (overlap.get(String(t.speaker)) ?? 0) + o)
    }
    const best = [...overlap].sort((a, b) => b[1] - a[1])[0]
    if (best) voice.set(l.id, best[0])
  }
  const total = sorted.reduce((n, l) => n + (voice.has(l.id) ? l.endMs - l.startMs : 0), 0)
  const time = new Map<string, number>()
  for (const l of sorted) { const v = voice.get(l.id); if (v) time.set(v, (time.get(v) ?? 0) + l.endMs - l.startMs) }
  const stray = (v: string) => { const ms = time.get(v) ?? 0; return ms < MIN_VOICE_MS && ms < total * MIN_VOICE_SHARE }
  // a stray's lines and lines with no voice take a neighbour's: the one before, else the one after
  const cleaned: Array<string | undefined> = sorted.map((l) => { const v = voice.get(l.id); return v && !stray(v) ? v : undefined })
  for (let i = 0; i < cleaned.length; i++) if (!cleaned[i] && voice.has(sorted[i].id)) cleaned[i] = cleaned.slice(0, i).reverse().find(Boolean) ?? cleaned.slice(i + 1).find(Boolean)
  const voices = [...new Set(cleaned.filter((v): v is string => !!v))]
  if (voices.length < 2) return []
  // names the call app gave a voice's lines
  const names = new Map<string, Map<string, number>>()
  sorted.forEach((l, i) => {
    const v = cleaned[i]
    if (!v || unnamed(l.speaker)) return
    const m = names.get(v) ?? new Map<string, number>()
    m.set(l.speaker!, (m.get(l.speaker!) ?? 0) + l.endMs - l.startMs)
    names.set(v, m)
  })
  const nameOf = new Map<string, string>()
  for (const [v, m] of names) {
    const all = [...m.values()].reduce((a, b) => a + b, 0)
    const [name, ms] = [...m].sort((a, b) => b[1] - a[1])[0]
    if (ms >= all * 0.6) nameOf.set(v, name)
  }
  // numbers past those already on lines (a meeting diarized before, then partly renamed)
  const taken = new Set(sorted.map((l) => l.speaker).filter((s): s is string => !!s))
  let n = 0
  const next = () => { let s: string; do s = label(++n); while (taken.has(s)); taken.add(s); return s }
  for (const v of voices) if (!nameOf.has(v)) nameOf.set(v, next())
  const out: Array<{ id: number; speaker: string }> = []
  sorted.forEach((l, i) => {
    const v = cleaned[i]
    if (v && unnamed(l.speaker)) out.push({ id: l.id, speaker: nameOf.get(v)! })
  })
  return out
}

/** what nemo-speech answers: a voice's stretches; the field holds a number from 1 (as text in some builds) */
export function turnsOf(body: unknown): Turn[] {
  const segs = (body as { segments?: unknown })?.segments
  if (!Array.isArray(segs)) return []
  return segs.map((s) => ({ start: Number(s?.start), end: Number(s?.end), speaker: s?.speaker }))
    .filter((t): t is Turn => Number.isFinite(t.start) && Number.isFinite(t.end) && t.end > t.start && (typeof t.speaker === 'number' || typeof t.speaker === 'string'))
}

/** the request's fields: streaming reads any length and kept two real voices apart better than offline (88% to 70%) */
export const diarizationFields = (): Record<string, string> => ({ mode: 'streaming' })
