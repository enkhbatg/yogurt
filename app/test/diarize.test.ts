import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { diarizationSetup, speakersForLines, turnsOf, type SpeakerLine, type Turn } from '../src/main/asr/diarize'
import { createDiarizer } from '../src/main/diarizeMeeting'
import { nemotronArgs } from '../src/main/asr/nemotron'
import { AUDIO_SPEAKER } from '../src/shared/audioUpload'
import { openStore, type Store } from '../src/main/store'

const label = (n: number) => `Speaker ${n}`
/** a line of the other side: seconds in, seconds out */
const line = (id: number, a: number, b: number, speaker: string | null = null): SpeakerLine => ({ id, startMs: a * 1000, endMs: b * 1000, speaker })
const turn = (start: number, end: number, speaker: number): Turn => ({ start, end, speaker })

describe('telling voices apart', () => {
  it('numbers the voices in the order they first speak', () => {
    const lines = [line(1, 0, 10), line(2, 11, 20), line(3, 21, 30), line(4, 31, 40)]
    const turns = [turn(0, 10.5, 2), turn(10.5, 20.5, 1), turn(20.5, 30.5, 2), turn(30.5, 40, 1)]
    expect(speakersForLines(lines, turns, label)).toEqual([
      { id: 1, speaker: 'Speaker 1' }, { id: 2, speaker: 'Speaker 2' }, { id: 3, speaker: 'Speaker 1' }, { id: 4, speaker: 'Speaker 2' },
    ])
  })
  it('one voice in all: nothing changes, Them is right', () => {
    expect(speakersForLines([line(1, 0, 10), line(2, 11, 30)], [turn(0, 30, 1)], label)).toEqual([])
  })
  it('a stray voice (a few seconds of a long meeting) is not a person: its line goes with the one before', () => {
    const lines = [line(1, 0, 60), line(2, 61, 63), line(3, 64, 120), line(4, 121, 180)]
    const turns = [turn(0, 60, 1), turn(61, 63, 3), turn(64, 120, 1), turn(121, 180, 2)]
    expect(speakersForLines(lines, turns, label).map((x) => x.speaker)).toEqual(['Speaker 1', 'Speaker 1', 'Speaker 1', 'Speaker 2'])
  })
  it('a voice the call app named on some lines gives the name to its unnamed ones; named lines stay', () => {
    const lines = [line(1, 0, 10, 'Priya Nair'), line(2, 11, 20), line(3, 21, 30), line(4, 31, 40)]
    const turns = [turn(0, 20.5, 1), turn(20.5, 40, 2)]
    expect(speakersForLines(lines, turns, label)).toEqual([{ id: 2, speaker: 'Priya Nair' }, { id: 3, speaker: 'Speaker 1' }, { id: 4, speaker: 'Speaker 1' }])
  })
  it("an uploaded recording's Audio lines count as unnamed, and numbers already used are skipped", () => {
    const lines = [line(1, 0, 10, AUDIO_SPEAKER), line(2, 11, 20, 'Speaker 1'), line(3, 21, 30, AUDIO_SPEAKER)]
    const turns = [turn(0, 10.5, 1), turn(10.5, 20.5, 2), turn(20.5, 30, 3)]
    expect(speakersForLines(lines, turns, label)).toEqual([{ id: 1, speaker: 'Speaker 2' }, { id: 3, speaker: 'Speaker 3' }])
  })
  it("reads nemo-speech's answer, and leaves out what isn't a stretch of a voice", () => {
    expect(turnsOf({ segments: [{ start: 0, end: 1.5, speaker: 1 }, { start: 2, end: 2, speaker: 2 }, { start: 'x', end: 3, speaker: 1 }, { start: 3, end: 4, speaker: '2' }] }))
      .toEqual([{ start: 0, end: 1.5, speaker: 1 }, { start: 3, end: 4, speaker: '2' }])
    expect(turnsOf({})).toEqual([])
  })
})

describe('where diarization is', () => {
  const on = (...paths: string[]) => (p: string) => paths.includes(p)
  it('the environment, then settings.json, then the usual place; nemo-speech is needed, and "diarization": false turns it off', () => {
    expect(diarizationSetup({ YOGURT_NEMOTRON_DIAR_MODEL: '/env/d.gguf' }, {}, '/bin/ns', ['/m/d.gguf'], on('/env/d.gguf', '/m/d.gguf'))).toEqual({ binary: '/bin/ns', model: '/env/d.gguf' })
    expect(diarizationSetup({}, { nemotron: { diarModel: '/set/d.gguf' } }, '/bin/ns', [], on('/set/d.gguf'))).toEqual({ binary: '/bin/ns', model: '/set/d.gguf' })
    expect(diarizationSetup({}, {}, '/bin/ns', ['/m/d.gguf'], on('/m/d.gguf'))).toEqual({ binary: '/bin/ns', model: '/m/d.gguf' })
    expect(diarizationSetup({}, {}, null, ['/m/d.gguf'], on('/m/d.gguf'))).toBeNull()
    expect(diarizationSetup({}, { diarization: false }, '/bin/ns', ['/m/d.gguf'], on('/m/d.gguf'))).toBeNull()
    expect(diarizationSetup({ YOGURT_NEMOTRON_DIAR_MODEL: '/gone' }, {}, '/bin/ns', ['/m/d.gguf'], on('/m/d.gguf'))).toBeNull()
  })
  it('nemo-speech serves the diarization model alone', () => {
    expect(nemotronArgs({ model: '/m/d.gguf', port: 9, platform: 'darwin', diarization: true })).toEqual(['serve', '--host', '127.0.0.1', '--port', '9', '--no-ui', '--diar-model', '/m/d.gguf', '--device', 'metal'])
  })
})

describe('after a meeting', () => {
  const dirs: string[] = []
  const stores: Store[] = []
  afterEach(() => { stores.splice(0).forEach((s) => s.close()); dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })) })
  function setup(turns: Turn[], o: { setUp?: boolean } = {}) {
    const d = mkdtempSync(join(tmpdir(), 'yogurt-diarize-'))
    dirs.push(d)
    const store = openStore(join(d, 'yogurt.db'))
    stores.push(store)
    const m = store.createMeeting({ title: 'Sync', startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [], state: 'done' })
    store.addSegments([
      { meetingId: m.id, track: 'me', startMs: 0, endMs: 5000, text: 'Hi all.', speaker: null },
      { meetingId: m.id, track: 'them', startMs: 5000, endMs: 20_000, text: 'Morning.', speaker: null },
      { meetingId: m.id, track: 'them', startMs: 21_000, endMs: 40_000, text: 'Hello there.', speaker: null },
    ])
    const sent: number[] = []
    const stops = vi.fn()
    const refresh = vi.fn()
    const diarizer = createDiarizer({
      store, setup: () => (o.setUp === false ? null : { binary: '/bin/ns', model: '/m/d.gguf' }), label, refresh,
      track: async () => (async function* () { yield new Float32Array(16000 * 20); yield new Float32Array(16000 * 20) })(),
      server: () => ({ url: async () => 'http://x', stop: async () => { stops() } }),
      diarize: async (_t, samples) => { sent.push(samples.length); return turns },
    })
    return { store, m, diarizer, sent, stops, refresh }
  }
  it('reads the whole track once, stops nemo-speech, names the other side and refreshes the window', async () => {
    const s = setup([turn(5, 20.5, 1), turn(20.5, 40, 2)])
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try { await s.diarizer.schedule(s.m.id) } finally { info.mockRestore() }
    expect(s.sent).toEqual([16000 * 40])
    expect(s.stops).toHaveBeenCalledOnce()
    expect(s.store.segments(s.m.id).map((x) => [x.track, x.speaker])).toEqual([['me', null], ['them', 'Speaker 1'], ['them', 'Speaker 2']])
    expect(s.refresh).toHaveBeenCalledWith(s.m.id)
  })
  it('does nothing where it is not set up, and starts nothing', async () => {
    const s = setup([turn(5, 20.5, 1), turn(20.5, 40, 2)], { setUp: false })
    await s.diarizer.schedule(s.m.id)
    expect(s.sent).toEqual([])
    expect(s.store.segments(s.m.id).every((x) => x.speaker === null)).toBe(true)
  })
})

describe('renaming a speaker', () => {
  it("renames every line of that voice in the meeting, Them's too, and back to Them", () => {
    const d = mkdtempSync(join(tmpdir(), 'yogurt-rename-'))
    const store = openStore(join(d, 'yogurt.db'))
    try {
      const m = store.createMeeting({ title: 'Sync', startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [], state: 'done' })
      store.addSegments([
        { meetingId: m.id, track: 'them', startMs: 0, endMs: 1, text: 'a', speaker: 'Speaker 1' },
        { meetingId: m.id, track: 'them', startMs: 2, endMs: 3, text: 'b', speaker: null },
        { meetingId: m.id, track: 'them', startMs: 4, endMs: 5, text: 'c', speaker: 'Speaker 1' },
        { meetingId: m.id, track: 'me', startMs: 6, endMs: 7, text: 'd', speaker: null },
      ])
      expect(store.renameSpeaker(m.id, 'Speaker 1', 'Supervisor')).toBe(2)
      expect(store.renameSpeaker(m.id, null, 'Jack')).toBe(1)
      expect(store.segments(m.id).map((x) => x.speaker)).toEqual(['Supervisor', 'Jack', 'Supervisor', null])
      expect(store.renameSpeaker(m.id, 'Jack', null)).toBe(1)
      expect(store.segments(m.id).map((x) => x.speaker)).toEqual(['Supervisor', null, 'Supervisor', null])
    } finally { store.close(); rmSync(d, { recursive: true, force: true }) }
  })
})
