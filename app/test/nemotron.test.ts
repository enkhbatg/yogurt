import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { NEMOTRON_LANGUAGE, nemotronArgs, nemotronFields, nemotronSegments, nemotronSetup } from '../src/main/asr/nemotron'
import { createNemotronTranscriber } from '../src/main/asr/transcribe'
import { speechFits, wantedSpeechLocale } from '../src/main/asr/appleSpeech'
import { spokenOf, whisperLanguage } from '../src/shared/spoken'
import { liveTranscriptionOn } from '../src/main/settings'
import type { Chunk } from '../src/main/asr/chunker'

const servers: Server[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r())))) })

/** a stand-in nemo-speech: remembers each request's path and form fields, answers what `reply` says */
async function stub(reply: () => unknown) {
  const seen: Array<{ path: string; fields: Record<string, string> }> = []
  const server = createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d: Buffer) => parts.push(d))
    req.on('end', () => {
      const fields: Record<string, string> = {}
      for (const m of Buffer.concat(parts).toString('latin1').matchAll(/name="([^"]+)"(?!; filename)\r\n\r\n([^\r]*)\r\n/g)) fields[m[1]] = m[2]
      seen.push({ path: req.url ?? '', fields })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(reply()))
    })
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: async () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen }
}
const chunk = (track: 'me' | 'them', startMs: number, sec = 5): Chunk => ({ track, startMs, samples: new Float32Array(16000 * sec), clearMs: sec * 800 })
/** nemo-speech's verbose_json, as it answered for a radio clip */
const SAID = { task: 'transcribe', language: 'mn-MN', duration: 4.27, text: 'сайн байна уу? танд юугаар туслах вэ?', words: [
  { word: 'сайн', start: 0.72, end: 0.8, confidence: 1 }, { word: 'байна', start: 0.96, end: 1.04, confidence: 1 }, { word: 'уу?', start: 1.28, end: 1.36, confidence: 1 },
  { word: 'танд', start: 1.6, end: 1.7, confidence: 1 }, { word: 'юугаар', start: 1.8, end: 2.0, confidence: 1 }, { word: 'туслах', start: 2.1, end: 2.3, confidence: 1 }, { word: 'вэ?', start: 2.4, end: 2.5, confidence: 1 },
] }

describe('where nemo-speech and the Nemotron GGUF are', () => {
  const on = (...paths: string[]) => (p: string) => paths.includes(p)
  it('takes the environment first, then settings.json, then the usual places', () => {
    const defaults = { binary: ['/app/nemo-speech'], model: ['/models/mn.gguf'] }
    expect(nemotronSetup({ YOGURT_NEMO_SPEECH: '/env/ns', YOGURT_NEMOTRON_MODEL: '/env/m.gguf' }, { nemotron: { binary: '/set/ns', model: '/set/m.gguf' } }, defaults, on('/env/ns', '/env/m.gguf', '/set/ns', '/set/m.gguf')))
      .toEqual({ binary: '/env/ns', model: '/env/m.gguf' })
    expect(nemotronSetup({}, { nemotron: { binary: '/set/ns', model: '/set/m.gguf' } }, defaults, on('/set/ns', '/set/m.gguf'))).toEqual({ binary: '/set/ns', model: '/set/m.gguf' })
    expect(nemotronSetup({}, {}, defaults, on('/app/nemo-speech', '/models/mn.gguf'))).toEqual({ binary: '/app/nemo-speech', model: '/models/mn.gguf' })
  })
  it('is not set up without both files, and a path someone named is not swapped for another', () => {
    expect(nemotronSetup({}, {}, { binary: ['/app/nemo-speech'] }, on('/app/nemo-speech'))).toBeNull()
    expect(nemotronSetup({ YOGURT_NEMO_SPEECH: '/gone' }, {}, { binary: ['/app/nemo-speech'], model: ['/m.gguf'] }, on('/app/nemo-speech', '/m.gguf'))).toBeNull()
    expect(nemotronSetup({}, { nemotron: 'nonsense' }, {}, on())).toBeNull()
  })
})

describe('nemo-speech serve', () => {
  it('runs the HTTP API only, on the Mac graphics, or the processor when asked', () => {
    expect(nemotronArgs({ model: '/m.gguf', port: 4242, platform: 'darwin' })).toEqual(['serve', '--host', '127.0.0.1', '--port', '4242', '--no-ui', '--asr-model', '/m.gguf', '--device', 'metal'])
    expect(nemotronArgs({ model: '/m.gguf', port: 4242, cpuOnly: true, platform: 'darwin' }).slice(-2)).toEqual(['--device', 'cpu'])
    expect(nemotronArgs({ model: '/m.gguf', port: 4242, platform: 'linux' }).slice(-2)).toEqual(['--device', 'auto'])
  })
  it('is always told Mongolian (mn-MN, the slot the fine-tune learned), with word times', () => {
    expect(nemotronFields()).toEqual({ language: NEMOTRON_LANGUAGE, response_format: 'verbose_json', 'timestamp_granularities[]': 'word' })
    expect(NEMOTRON_LANGUAGE).toBe('mn-MN')
  })
})

describe("Nemotron's words as lines", () => {
  it('end where a sentence does, and words start with a space like whisper\'s', () => {
    const s = nemotronSegments(SAID, 5)
    expect(s.map((x) => x.text)).toEqual([' сайн байна уу?', ' танд юугаар туслах вэ?'])
    expect(s[0]).toMatchObject({ start: 0.72, end: 1.36 })
    expect(s[0].words?.map((w) => w.word)).toEqual([' сайн', ' байна', ' уу?'])
  })
  it('a pause of a second starts a new line', () => {
    const s = nemotronSegments({ words: [{ word: 'тэгээд', start: 0, end: 0.4 }, { word: 'за', start: 2, end: 2.2 }] }, 3)
    expect(s.map((x) => x.text)).toEqual([' тэгээд', ' за'])
  })
  it('only a text: one line over the audio; nothing: no line', () => {
    expect(nemotronSegments({ text: '  сайн  байна ', duration: 2 }, 3)).toEqual([{ start: 0, end: 2, text: ' сайн байна' }])
    expect(nemotronSegments({ text: '', words: [] }, 3)).toEqual([])
  })
})

describe("Nemotron's transcriber", () => {
  it('posts a finished chunk to /v1/audio/transcriptions in Mongolian and gives lines on meeting time', async () => {
    const ns = await stub(() => SAID)
    const heard: Array<[string, string, number, boolean]> = []
    const read = createNemotronTranscriber({ url: ns.url }, { onLanguage: (t, l, n, locked) => heard.push([t, l, n, locked]) })
    const lines = await read(chunk('them', 60_000))
    expect(ns.seen).toHaveLength(1)
    expect(ns.seen[0].path).toBe('/v1/audio/transcriptions')
    expect(ns.seen[0].fields).toMatchObject({ language: 'mn-MN', response_format: 'verbose_json', 'timestamp_granularities[]': 'word' })
    expect(lines.map((l) => [l.track, l.startMs, l.endMs, l.text])).toEqual([['them', 60_720, 61_360, 'сайн байна уу?'], ['them', 61_600, 62_500, 'танд юугаар туслах вэ?']])
    expect(lines[0].words?.[0]).toEqual({ text: ' сайн', startMs: 60_720, endMs: 60_800 })
    expect(heard).toEqual([['them', 'mongolian', 'сайн байна уу? танд юугаар туслах вэ?'.length, true]])
  })
  it('reads nothing for a partial, so the open chunk is not read again and again', async () => {
    const ns = await stub(() => SAID)
    expect(await createNemotronTranscriber({ url: ns.url })(chunk('me', 0), { partial: true })).toEqual([])
    expect(ns.seen).toHaveLength(0)
  })
  it('hears nothing in silence', async () => {
    const ns = await stub(() => ({ text: '', words: [], duration: 5 }))
    const heard: string[] = []
    expect(await createNemotronTranscriber({ url: ns.url }, { onLanguage: (_t, l) => heard.push(l) })(chunk('me', 0))).toEqual([])
    expect(heard).toEqual([])
  })
})

describe('Mongolian as the spoken language', () => {
  it('is kept, and whisper (where Nemotron is not set up) is told mn', () => {
    expect(spokenOf('mn')).toBe('mn')
    expect(whisperLanguage('mn')).toBe('mn')
  })
  it("leaves Apple's speech out: it has no Mongolian", () => {
    expect(wantedSpeechLocale({ spoken: 'mn', supported: ['en-US', 'ru-RU'], last: 'mongolian', ui: 'en-US' })).toBeNull()
    expect(speechFits('mn', 'en-US')).toBe(false)
    expect(speechFits('en', 'en-US')).toBe(true)
    expect(speechFits('multi', 'ru-RU')).toBe(true)
  })
})

describe('transcribing during the meeting', () => {
  it('is on unless turned off', () => {
    expect(liveTranscriptionOn({})).toBe(true)
    expect(liveTranscriptionOn({ liveTranscription: true })).toBe(true)
    expect(liveTranscriptionOn({ liveTranscription: false })).toBe(false)
  })
})
