import { basename } from 'node:path'
import type { ModelInfo, ModelStatus } from '../shared/types'
import type { Spoken } from '../shared/spoken'

/**
 * Settings → Models: which model reads what, for the spoken language picked. Plain logic: the paths come from setup
 * (installed()), Nemotron's from asr/nemotron.ts, and what runs right now from the speech servers (asr/index.ts).
 */

/** a model file's name as people know it; anything unknown keeps its file name without the extension */
export function modelName(path: string): string {
  const file = basename(path)
  const known: Array<[RegExp, string]> = [
    [/parakeet-tdt-0\.6b-v3/i, 'Parakeet TDT 0.6B v3'],
    [/nemotron-asr-streaming-mn-pilot\.f16/i, 'Nemotron mn-pilot (F16)'],
    [/nemotron-3-diarization/i, 'Nemotron 3 Diarization'],
    [/nemotron-asr-streaming-mn-pilot/i, 'Nemotron mn-pilot'],
    [/ggml-large-v3-turbo/i, 'Whisper large-v3 turbo'],
    [/ggml-(tiny|base|small|medium)(\.en)?[-.]/i, ''],
    [/gemma-4-e4b/i, 'Gemma 4 E4B'],
    [/gemma-4-26b/i, 'Gemma 4 26B'],
  ]
  for (const [re, name] of known) {
    const m = file.match(re)
    if (!m) continue
    if (name) return name
    // whisper's sizes: "Whisper base", "Whisper small (English)"
    return `Whisper ${m[1].toLowerCase()}${m[2] ? ' (English)' : ''}`
  }
  return file.replace(/\.(bin|gguf)$/i, '')
}

export type ModelsInput = {
  spoken: Spoken
  /** setup's models: the main whisper, and Parakeet where it is in use here */
  installed?: { asr: string; parakeet?: string } | undefined
  /** nemo-speech and the GGUF, where set up */
  nemotron?: { model: string } | null
  /** settings.json "localNotes" */
  localNotes: boolean
  /** Nemotron 3 Diarization, where set up (asr/diarize.ts); off: "diarization": false in settings.json */
  diarization?: { model: string } | null
  diarizationOff?: boolean
  /** the notes model in use, once it is downloaded */
  notesPath?: string
  /** is a speech server running with this model now? */
  running: (path: string) => boolean
  /** the file's size in bytes (null: it is not there) */
  size: (path: string) => number | null
}

const row = (role: ModelInfo['role'], path: string | undefined, status: ModelStatus, o: ModelsInput): ModelInfo =>
  path ? { role, name: modelName(path), bytes: o.size(path), status, running: o.running(path) } : { role, name: null, bytes: null, status, running: false }

/**
 * One row per job, in the order of Settings: English (Parakeet, or the main whisper where there is no Parakeet),
 * Mongolian (Nemotron), language detection and the fallback (whisper), notes and Ask (the notes model).
 * In use: it reads meetings in the spoken language picked. Standby: it is here, for another spoken language or when
 * the one in use can't read a stretch.
 */
export function modelsView(o: ModelsInput): ModelInfo[] {
  const english = o.installed?.parakeet ?? o.installed?.asr
  const mn = o.nemotron?.model
  return [
    row('english', english, !english ? 'not-set-up' : o.spoken === 'mn' && mn ? 'standby' : 'in-use', o),
    row('mongolian', mn, !mn ? 'not-set-up' : o.spoken === 'en' ? 'standby' : 'in-use', o),
    // whisper hears each track's language in Multi-language, and reads Mongolian itself where Nemotron is not set up
    row('detection', o.installed?.asr, !o.installed?.asr ? 'not-set-up' : o.spoken === 'multi' || (o.spoken === 'mn' && !mn) || !o.installed.parakeet ? 'in-use' : 'standby', o),
    o.diarizationOff ? { role: 'speakers', name: null, bytes: null, status: 'off', running: false } : row('speakers', o.diarization?.model, o.diarization ? 'in-use' : 'not-set-up', o),
    o.localNotes ? row('notes', o.notesPath, o.notesPath ? 'in-use' : 'not-set-up', o) : { role: 'notes', name: null, bytes: null, status: 'off', running: false },
  ]
}
