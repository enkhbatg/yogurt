import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranscriber, PARAKEET_LOCK_MS } from '../src/main/asr/transcribe'
import { cyrillicShare, isMongolian } from '../src/main/asr/nemotron'
import type { Chunk } from '../src/main/asr/chunker'

const servers: Server[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r())))) })

/** a stand-in speech server: counts requests and answers what `reply` says (a status of its own with __status) */
async function stub(reply: (n: number) => unknown) {
  let n = 0
  const server = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      const answer = reply(n++) as { __status?: number }
      res.setHeader('content-type', 'application/json')
      if (answer?.__status) res.statusCode = answer.__status
      res.end(JSON.stringify(answer))
    })
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: async () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, count: () => n }
}

/** whisper: what it heard, in which language, how sure (base on a Mongolian radio clip: "persian", 0.25, nothing) */
const whisperSays = (text: string, language: string, prob: number) => ({ language, detected_language: language, detected_language_probability: prob, segments: text ? [{ start: 0.2, end: 2, text: ` ${text}`, avg_logprob: -0.1, no_speech_prob: 0.01 }] : [] })
const UNSURE = whisperSays('', 'persian', 0.25)
/** Nemotron: its words at a talking pace */
const nemotronSays = (text: string) => ({ text, words: text.split(' ').map((word, i) => ({ word, start: 0.3 + i * 0.4, end: 0.6 + i * 0.4, confidence: 1 })) })
const MN = 'за тэгээд судалгааны асуултаа дараа долоо хоногт явуулна'
/** a chunk this long with clear speech in most of it */
const chunk = (track: 'me' | 'them', startMs: number, sec = 5): Chunk => ({ track, startMs, samples: new Float32Array(16000 * sec), clearMs: sec * 800 })

describe('Mongolian helpers', () => {
  it('names Mongolian by whisper\'s name, its code or a locale', () => {
    expect(['mongolian', 'mn', 'mn-MN', 'Mongolian'].every(isMongolian)).toBe(true)
    expect(['english', 'persian', 'ru', undefined, null].some(isMongolian)).toBe(false)
  })
  it('measures how Cyrillic a reading is, English said in it included', () => {
    expect(cyrillicShare(MN)).toBe(1)
    expect(cyrillicShare('We need to finish this')).toBe(0)
    expect(cyrillicShare('сайн байна уу? Хаан банкны лавлах төв байна. We need to finish the research questions')).toBeGreaterThan(0.3)
    expect(cyrillicShare('... 123')).toBe(0)
  })
})

describe('Multi-language with Nemotron', () => {
  it('a chunk whisper is unsure of and Nemotron reads in Cyrillic is Mongolian: its lines, and after 10 s the track is Nemotron\'s', async () => {
    const whisper = await stub(() => UNSURE)
    const nemo = await stub(() => nemotronSays(MN))
    const heard: string[] = []
    const engines: string[] = []
    const read = createTranscriber({ url: whisper.url, nemotron: { url: nemo.url, onEngine: (_t, e) => engines.push(e) }, onLanguage: (_t, l) => heard.push(l) })
    const first = await read(chunk('them', 0))
    expect(first.map((l) => l.text).join(' ')).toBe(MN)
    expect(heard).toEqual(['mongolian'])
    expect(engines).toEqual([])
    // 10 s of it: locked on Mongolian, Nemotron's from here on
    await read(chunk('them', 5000))
    expect(engines).toEqual(['nemotron'])
    expect(PARAKEET_LOCK_MS).toBe(10_000)
    const before = whisper.count()
    const third = await read(chunk('them', 10_000))
    expect(third.map((l) => l.text).join(' ')).toBe(MN)
    expect(whisper.count()).toBe(before)
    // no partials on a Nemotron track: nothing is read again while someone talks
    expect(await read(chunk('them', 15_000), { partial: true })).toEqual([])
    expect(whisper.count()).toBe(before)
  })
  it('English whisper is sure of never goes to Nemotron', async () => {
    const whisper = await stub(() => whisperSays('we will meet next week', 'english', 0.99))
    const nemo = await stub(() => nemotronSays(MN))
    const read = createTranscriber({ url: whisper.url, nemotron: { url: nemo.url } })
    for (let i = 0; i < 3; i++) await read(chunk('me', i * 5000))
    expect(nemo.count()).toBe(0)
  })
  it('a chunk whisper is unsure of that Nemotron reads in Latin stays whisper\'s', async () => {
    const whisper = await stub(() => whisperSays('we will meet next week', 'english', 0.6))
    const nemo = await stub(() => nemotronSays('we will meet next week'))
    const heard: string[] = []
    const read = createTranscriber({ url: whisper.url, nemotron: { url: nemo.url }, onLanguage: (_t, l) => heard.push(l) })
    const lines = await read(chunk('me', 0))
    expect(nemo.count()).toBe(1)
    expect(lines[0]).toMatchObject({ startMs: 200, endMs: 2000, text: 'we will meet next week' })
    expect(heard).toEqual(['english'])
  })
  it('nemo-speech failing twice on a track: whisper keeps it, and it is told once', async () => {
    const whisper = await stub(() => whisperSays('сайн байна уу', 'mongolian', 0.5))
    const nemo = await stub(() => ({ __status: 500 }))
    const failed = vi.fn()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const read = createTranscriber({ url: whisper.url, nemotron: { url: nemo.url, onFailed: failed } })
      for (let i = 0; i < 4; i++) expect((await read(chunk('them', i * 5000))).map((l) => l.text)).toEqual(['сайн байна уу'])
      expect(nemo.count()).toBe(2)
      expect(failed).toHaveBeenCalledOnce()
    } finally { vi.mocked(console.warn).mockRestore() }
  })
})

describe('Multi-language with Parakeet and Nemotron', () => {
  it('Mongolian is not a language Parakeet misses: no bigger whisper is asked for, and the small one does not read it again', async () => {
    const small = await stub(() => UNSURE)
    const big = await stub(() => whisperSays('nonsense', 'persian', 0.9))
    const pk = await stub(() => ({ duration: 5, text: '', tokens: [] }))
    const nemo = await stub(() => nemotronSays(MN))
    const uncovered = vi.fn()
    const read = createTranscriber({ url: big.url, parakeet: { url: pk.url, lid: { url: small.url }, onUncovered: uncovered }, nemotron: { url: nemo.url } })
    const lines = await read(chunk('them', 0))
    expect(lines.map((l) => l.text).join(' ')).toBe(MN)
    expect(big.count()).toBe(0)
    expect(uncovered).not.toHaveBeenCalled()
  })
})
