import type { Store } from './store'
import { createWhisperServer, type WhisperServer } from './asr/server'
import { diarizeSamples, type Target } from './asr/transcribe'
import { speakersForLines, unnamed, type DiarizationSetup, type Turn } from './asr/diarize'

/** under this much unnamed speech on the other side there is nobody to tell apart */
export const MIN_UNNAMED_MS = 20_000

/**
 * After a meeting (its transcript final, the call's names in), the other side's voices are told apart (asr/diarize.ts)
 * and its unnamed lines get a speaker. One meeting at a time, in the background; nemo-speech is started for it and
 * stopped after, so it holds no memory between meetings.
 */
export function createDiarizer(d: {
  store: Pick<Store, 'meeting' | 'segments' | 'setSegmentSpeakers'>
  /** nemo-speech and the GGUF, read for each meeting (null: not set up, or turned off) */
  setup: () => DiarizationSetup | null
  /** the `them` track as 16 kHz mono, on meeting time; null: no saved audio */
  track: (meetingId: string) => Promise<AsyncIterable<Float32Array> | null>
  /** "Speaker 1", in the app's language */
  label: (n: number) => string
  /** lines changed: the window reads the transcript's speakers again */
  refresh: (meetingId: string) => void
  pidFile?: string
  /** for tests */
  server?: (setup: DiarizationSetup) => Pick<WhisperServer, 'url' | 'stop'>
  diarize?: (t: Target, samples: Float32Array) => Promise<Turn[]>
}) {
  let chain: Promise<void> = Promise.resolve()
  const pending = new Set<string>()

  const run = async (id: string) => {
    const setup = d.setup()
    const m = d.store.meeting(id)
    if (!setup || !m || m.state === 'recording' || m.transcriptionPending) return
    const lines = d.store.segments(id).filter((s) => s.track === 'them')
    const open = lines.filter((s) => unnamed(s.speaker)).reduce((n, s) => n + s.endMs - s.startMs, 0)
    if (open < MIN_UNNAMED_MS) return
    const source = await d.track(id)
    if (!source) return
    const parts: Float32Array[] = []
    let length = 0
    for await (const x of source) { parts.push(x); length += x.length }
    const samples = new Float32Array(length)
    let at = 0
    for (const x of parts) { samples.set(x, at); at += x.length }
    parts.length = 0
    const srv = d.server ? d.server(setup) : createWhisperServer({ binary: setup.binary, engine: 'nemotron-diar', model: setup.model, pidFile: d.pidFile, startTimeoutMs: 120_000 })
    const t0 = Date.now()
    let turns: Turn[]
    try { turns = await (d.diarize ?? diarizeSamples)({ url: () => srv.url() }, samples) } finally { await srv.stop() }
    // read again: the person may have renamed someone meanwhile
    const now = d.store.segments(id).filter((s) => s.track === 'them')
    const changes = speakersForLines(now.map((s) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker })), turns, d.label)
    const voices = new Set(turns.map((x) => String(x.speaker))).size
    console.info('ASR', `speakers: ${voices} voice${voices === 1 ? '' : 's'} on the other side of ${id} in ${Math.round((Date.now() - t0) / 1000)} s; ${changes.length} of ${now.length} lines given a speaker`)
    if (!changes.length) return
    d.store.setSegmentSpeakers(changes)
    d.refresh(id)
  }

  return {
    /** tell this meeting's voices apart once its transcript is done (again, when asked again) */
    schedule(id: string): Promise<void> {
      if (pending.has(id)) return chain
      pending.add(id)
      chain = chain.then(() => run(id)).catch((e) => console.error('telling the speakers apart failed', id, e)).finally(() => pending.delete(id))
      return chain
    },
    idle: () => chain,
  }
}
