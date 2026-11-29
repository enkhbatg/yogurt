import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A Mongolian recording uploaded is read by Nemotron, in the real app (not fake mode): with Mongolian picked, and with
 * Multi-language, where whisper can't tell Mongolian and Nemotron's Cyrillic does. Opt-in: YOGURT_NEMO_SPEECH,
 * YOGURT_NEMOTRON_MODEL, YOGURT_NEMOTRON_CLIP (a wav of Mongolian speech, English in it or not) and YOGURT_MODELS_DIR
 * (a folder with the speech and notes models already in, so nothing is downloaded). Skipped otherwise, as in CI.
 */
const { YOGURT_NEMO_SPEECH, YOGURT_NEMOTRON_MODEL, YOGURT_NEMOTRON_CLIP: clip, YOGURT_MODELS_DIR } = process.env
test.skip(!(YOGURT_NEMO_SPEECH && YOGURT_NEMOTRON_MODEL && clip && YOGURT_MODELS_DIR), 'needs nemo-speech, the Nemotron GGUF, a Mongolian clip and a models folder')

/** uploads the clip with this spoken language and gives the log once Cyrillic shows in the transcript */
async function upload(spoken: 'mn' | 'multi'): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), `yogurt-nemotron-${spoken}-`))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ spoken, introSeen: true, welcomed: true }))
  const env = { ...process.env, YOGURT_USER_DATA: dir }
  delete (env as Record<string, string | undefined>).YOGURT_FAKE
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, path) => { Object.assign(dialog, { showOpenDialog: async () => ({ canceled: false, filePaths: [path] }) }) }, clip!)
    await page.getByTestId('recording-choices').click({ timeout: 60_000 })
    await page.getByTestId('recording-upload').click()
    await page.getByRole('button', { name: 'Transcribe' }).click()
    await expect(page.getByText(/[А-Яа-яӨөҮүЁё]{3,}/).first()).toBeVisible({ timeout: 180_000 })
    return readFileSync(join(dir, 'logs', 'main.log'), 'utf8')
  } finally { await app.close() }
}

test('Mongolian picked: an uploaded recording is transcribed by Nemotron', async () => {
  test.setTimeout(240_000)
  expect(await upload('mn')).toMatch(/a saved recording: Nemotron \(nemotron-asr-streaming-mn-pilot\.f16\.gguf\) reads both tracks in Mongolian/)
})

test('Multi-language: whisper is unsure of it, Nemotron reads it in Cyrillic, and the track is Nemotron\'s', async () => {
  test.setTimeout(240_000)
  const log = await upload('multi')
  expect(log).toMatch(/a saved recording: Multi-language: .*; Nemotron \(nemotron-asr-streaming-mn-pilot\.f16\.gguf\) reads what turns out Mongolian/)
  expect(log).toMatch(/Nemotron reads this track: Nemotron knows mongolian/)
})
