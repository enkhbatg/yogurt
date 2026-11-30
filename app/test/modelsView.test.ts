import { describe, expect, it } from 'vitest'
import { modelName, modelsView, type ModelsInput } from '../src/main/modelsView'

const PK = '/m/asr/ggml-parakeet-tdt-0.6b-v3-q8_0.bin', BASE = '/m/asr/ggml-base-q5_1.bin', NEMO = '/nsc/nemotron-asr-streaming-mn-pilot.f16.gguf', GEMMA = '/m/llm/gemma-4-E4B-it-Q3_K_S.gguf'
const input = (o: Partial<ModelsInput> = {}): ModelsInput => ({
  spoken: 'en', installed: { asr: BASE, parakeet: PK }, nemotron: { model: NEMO }, localNotes: false,
  running: () => false, size: (p) => (p === PK ? 668_757_119 : p === BASE ? 59_707_625 : p === NEMO ? 1_331_644_064 : null), ...o,
})
const statuses = (o: Partial<ModelsInput>) => Object.fromEntries(modelsView(input(o)).map((m) => [m.role, m.status]))

describe('model names', () => {
  it('names the models people know, and keeps any other file name', () => {
    expect(modelName(PK)).toBe('Parakeet TDT 0.6B v3')
    expect(modelName(BASE)).toBe('Whisper base')
    expect(modelName('/m/ggml-small.en-q5_1.bin')).toBe('Whisper small (English)')
    expect(modelName('/m/ggml-large-v3-turbo-q5_0.bin')).toBe('Whisper large-v3 turbo')
    expect(modelName(NEMO)).toBe('Nemotron mn-pilot (F16)')
    expect(modelName(GEMMA)).toBe('Gemma 4 E4B')
    expect(modelName('/m/something-else.gguf')).toBe('something-else')
  })
})

describe('Settings → Models', () => {
  it('one row per job, with the model, its size and whether it runs now', () => {
    const rows = modelsView(input({ running: (p) => p === PK }))
    expect(rows.map((m) => m.role)).toEqual(['english', 'mongolian', 'detection', 'speakers', 'notes'])
    expect(rows[0]).toEqual({ role: 'english', name: 'Parakeet TDT 0.6B v3', bytes: 668_757_119, status: 'in-use', running: true })
    expect(rows[1]).toMatchObject({ name: 'Nemotron mn-pilot (F16)', running: false })
    expect(rows[3]).toMatchObject({ role: 'speakers', status: 'not-set-up' })
    expect(rows[4]).toEqual({ role: 'notes', name: null, bytes: null, status: 'off', running: false })
  })
  it('English only: Parakeet reads, Nemotron and whisper stand by', () => {
    expect(statuses({ spoken: 'en' })).toEqual({ english: 'in-use', mongolian: 'standby', detection: 'standby', speakers: 'not-set-up', notes: 'off' })
  })
  it('Mongolian: Nemotron reads; without it, whisper reads Mongolian', () => {
    expect(statuses({ spoken: 'mn' })).toMatchObject({ english: 'standby', mongolian: 'in-use', detection: 'standby' })
    expect(statuses({ spoken: 'mn', nemotron: null })).toMatchObject({ english: 'in-use', mongolian: 'not-set-up', detection: 'in-use' })
  })
  it('Multi-language: whisper hears each track, Parakeet and Nemotron read what they know', () => {
    expect(statuses({ spoken: 'multi' })).toMatchObject({ english: 'in-use', mongolian: 'in-use', detection: 'in-use' })
  })
  it('no Parakeet here: the main whisper reads English too', () => {
    const rows = modelsView(input({ installed: { asr: BASE } }))
    expect(rows[0]).toMatchObject({ name: 'Whisper base', status: 'in-use' })
    expect(rows[2].status).toBe('in-use')
  })
  it('speaker separation: Nemotron 3 Diarization where set up, or off', () => {
    expect(modelsView(input({ diarization: { model: '/nsc/Nemotron-3-Diarization.q8_0.gguf' } }))[3]).toMatchObject({ name: 'Nemotron 3 Diarization', status: 'in-use' })
    expect(modelsView(input({ diarization: { model: '/nsc/d.gguf' }, diarizationOff: true }))[3]).toMatchObject({ name: null, status: 'off' })
  })
  it('local notes on: the notes model, or not set up while it downloads; speech not set up before setup is done', () => {
    expect(modelsView(input({ localNotes: true, notesPath: GEMMA }))[4]).toMatchObject({ name: 'Gemma 4 E4B', status: 'in-use' })
    expect(modelsView(input({ localNotes: true }))[4]).toMatchObject({ name: null, status: 'not-set-up' })
    expect(statuses({ installed: undefined, nemotron: null })).toMatchObject({ english: 'not-set-up', mongolian: 'not-set-up', detection: 'not-set-up' })
  })
})
