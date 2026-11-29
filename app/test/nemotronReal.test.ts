import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { createWhisperServer } from '../src/main/asr/server'
import { createNemotronTranscriber } from '../src/main/asr/transcribe'

/**
 * Against the real nemo-speech and the Mongolian Nemotron GGUF, opt-in: set YOGURT_NEMO_SPEECH, YOGURT_NEMOTRON_MODEL
 * and YOGURT_NEMOTRON_CLIP (a 16 kHz mono 16-bit wav of someone speaking Mongolian). Skipped otherwise, as in CI.
 */
const { YOGURT_NEMO_SPEECH: binary, YOGURT_NEMOTRON_MODEL: model, YOGURT_NEMOTRON_CLIP: clip } = process.env
const ready = !!(binary && model && clip)

/** the samples of a plain PCM16 wav, as the chunker hands them on */
function samplesOf(path: string): Float32Array {
  const b = readFileSync(path)
  let at = 12
  while (at + 8 <= b.length && b.toString('ascii', at, at + 4) !== 'data') at += 8 + b.readUInt32LE(at + 4)
  const n = b.readUInt32LE(at + 4) / 2
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(at + 8 + i * 2) / 32768
  return out
}

describe.skipIf(!ready)('Nemotron on this computer', () => {
  const srv = ready ? createWhisperServer({ binary: binary!, engine: 'nemotron', model: model!, startTimeoutMs: 120_000 }) : undefined
  afterAll(async () => { await srv?.stop() })
  it('starts nemo-speech, and reads Mongolian into lines on meeting time', async () => {
    const read = createNemotronTranscriber({ url: () => srv!.url() })
    const samples = samplesOf(clip!)
    const lines = await read({ track: 'them', startMs: 10_000, samples, clearMs: samples.length / 16 })
    console.log(lines.map((l) => `${l.startMs}-${l.endMs} ${l.text}`).join('\n'))
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.map((l) => l.text).join(' ')).toMatch(/[а-яөү]/i)
    expect(lines[0].startMs).toBeGreaterThanOrEqual(10_000)
    expect(await srv!.alive()).toBe(true)
  }, 180_000)
})
