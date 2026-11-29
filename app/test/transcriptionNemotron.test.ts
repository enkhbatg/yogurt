import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hookTranscription, settleTranscription, stopTranscriptionServer } from '../src/main/asr'
import type { WhisperServer } from '../src/main/asr/server'
import type { Spoken } from '../src/shared/spoken'
import { openStore, type Meeting, type Store } from '../src/main/store'

// the session around the pipeline; the echo canceller is tested on its own
vi.mock('../src/main/asr/aec3', () => ({ loadAec3: async () => {}, aec3: vi.fn(() => null) }))

let store: Store
beforeEach(() => { store = openStore(':memory:') })
const meeting = (): Meeting => store.createMeeting({ title: 't', startedAt: 1, endedAt: null, eventId: null, app: null, attendees: [], state: 'recording' })
const disposers: Array<() => void> = []
afterEach(async () => { disposers.splice(0).forEach((d) => d()); await settleTranscription(2000); stopTranscriptionServer() })

/** stand-in speech servers, remembered by the model they were started for */
function fakeServers() {
  const made: Array<{ model: string; pidFile?: string; urls: number }> = []
  const make = (model: string, pidFile?: string) => {
    const rec = { model, pidFile, urls: 0 }
    made.push(rec)
    return { url: async () => { rec.urls++; return 'http://127.0.0.1:1' }, resetBudget: () => {}, gpuAgain: () => false, timeoutMs: () => 30_000, timed: () => {}, tooSlow: false, cpuRtf: null, cpuOnly: false, wedged: async () => 'http://127.0.0.1:1', alive: async () => true, kill: () => {}, stop: async () => {} } as unknown as WhisperServer
  }
  return { made, make, urls: (model: string) => made.filter((m) => m.model === model).reduce((n, m) => n + m.urls, 0) }
}

const WHISPER = '/m/ggml-base-q5_1.bin', PARAKEET = '/m/pk.bin', NEMO = '/m/nemotron-asr-streaming-mn-pilot.f16.gguf'

function hooks(o: { spoken?: Spoken; nemotron?: boolean; parakeet?: boolean; afterMeeting?: boolean; liveOff?: boolean }) {
  const s = fakeServers()
  const starts: Array<(m: Meeting) => void> = [], stops: Array<(m: Meeting) => void> = []
  const warns: string[] = []
  disposers.push(hookTranscription({
    store, modelPath: () => WHISPER, send: () => {}, warn: (c) => warns.push(c), server: s.make, serverIdleMs: 60_000, pidFile: join('/profile', 'whisper-server.pid'),
    parakeet: () => (o.parakeet ? { model: PARAKEET, lid: WHISPER } : undefined), spoken: () => o.spoken ?? 'en', afterMeeting: () => !!o.afterMeeting,
    liveOff: () => !!o.liveOff, nemotron: () => (o.nemotron ? { binary: '/bin/nemo-speech', model: NEMO } : null),
    onStart: (fn) => { starts.push(fn) }, onStop: (fn) => { stops.push(fn) },
  }))
  return { s, warns, begin: (m: Meeting) => starts.forEach((f) => f(m)), end: async (m: Meeting) => { stops.forEach((f) => f(m)); await settleTranscription(2000) } }
}

/** what the log said under the ASR tag (info and warn) */
function asrLog() {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  return {
    lines: () => [...info.mock.calls, ...warn.mock.calls].map((a) => a.map(String).join(' ')).filter((l) => l.startsWith('ASR')),
    restore: () => { info.mockRestore(); warn.mockRestore() },
  }
}

describe('a meeting in Mongolian', () => {
  it('Nemotron is warmed up and reads both tracks; whisper and Parakeet are not started', async () => {
    const log = asrLog()
    try {
      const h = hooks({ spoken: 'mn', nemotron: true, parakeet: true })
      const m = meeting()
      h.begin(m)
      expect(h.s.made.map((x) => [x.model, x.pidFile])).toEqual([[NEMO, join('/profile', 'nemo-speech.pid')]])
      expect(h.s.urls(NEMO)).toBe(1)
      expect(log.lines().join('\n')).toMatch(/meeting start: Nemotron \(nemotron-asr-streaming-mn-pilot\.f16\.gguf\) reads both tracks in Mongolian/)
      await h.end(m)
    } finally { log.restore() }
  })
  it('where Nemotron is not set up, whisper is told mn, and the log says why', async () => {
    const log = asrLog()
    try {
      const h = hooks({ spoken: 'mn' })
      const m = meeting()
      h.begin(m)
      expect(h.s.made.map((x) => x.model)).toEqual([WHISPER])
      expect(log.lines().join('\n')).toMatch(/Mongolian is picked but Nemotron is not set up here/)
      await h.end(m)
    } finally { log.restore() }
  })
  it("stays live where the speed check says whisper can't keep up", async () => {
    const h = hooks({ spoken: 'mn', nemotron: true, afterMeeting: true })
    const m = meeting()
    h.begin(m)
    await new Promise((r) => setTimeout(r, 450))
    expect(h.warns).not.toContain('live-paused')
    await h.end(m)
  })
  it('Multi-language: Nemotron is there for tracks that turn out Mongolian, and not started until one does', async () => {
    const log = asrLog()
    try {
      const h = hooks({ spoken: 'multi', nemotron: true, parakeet: true })
      const m = meeting()
      h.begin(m)
      expect(h.s.made.map((x) => x.model)).toContain(NEMO)
      expect(h.s.urls(NEMO)).toBe(0)
      expect(log.lines().join('\n')).toMatch(/Multi-language: .*; Nemotron \(nemotron-asr-streaming-mn-pilot\.f16\.gguf\) reads what turns out Mongolian/)
      await h.end(m)
    } finally { log.restore() }
  })
  it('English with Nemotron set up: Nemotron is not used', async () => {
    const h = hooks({ spoken: 'en', nemotron: true })
    const m = meeting()
    h.begin(m)
    expect(h.s.made.map((x) => x.model)).toEqual([WHISPER])
    await h.end(m)
  })
})

describe('transcribing during the meeting turned off', () => {
  it('nothing is started or read: the meeting is only recorded, and the person is told it is transcribed afterwards', async () => {
    const log = asrLog()
    try {
      const h = hooks({ spoken: 'mn', nemotron: true, liveOff: true })
      const m = meeting()
      h.begin(m)
      expect(h.s.urls(NEMO)).toBe(0)
      await vi.waitFor(() => expect(h.warns).toContain('live-paused'))
      expect(log.lines().join('\n')).toMatch(/live transcription is turned off in Settings/)
      await h.end(m)
      // left for the saved recording to finish
      expect(store.meeting(m.id)?.transcriptionPending).toBe(true)
    } finally { log.restore() }
  })
  it('the same with Parakeet in English, which otherwise always reads live', async () => {
    const h = hooks({ spoken: 'en', parakeet: true, liveOff: true })
    const m = meeting()
    h.begin(m)
    expect(h.s.urls(PARAKEET) + h.s.urls(WHISPER)).toBe(0)
    await vi.waitFor(() => expect(h.warns).toContain('live-paused'))
    await h.end(m)
  })
})
