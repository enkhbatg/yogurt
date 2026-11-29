import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A Mongolian recording uploaded with Mongolian picked is read by Nemotron, in the real app (not fake mode). Opt-in:
 * YOGURT_NEMO_SPEECH, YOGURT_NEMOTRON_MODEL, YOGURT_NEMOTRON_CLIP (a wav of Mongolian speech) and YOGURT_MODELS_DIR
 * (a folder with the speech and notes models already in, so nothing is downloaded). Skipped otherwise, as in CI.
 */
const { YOGURT_NEMO_SPEECH, YOGURT_NEMOTRON_MODEL, YOGURT_NEMOTRON_CLIP: clip, YOGURT_MODELS_DIR } = process.env
test.skip(!(YOGURT_NEMO_SPEECH && YOGURT_NEMOTRON_MODEL && clip && YOGURT_MODELS_DIR), 'needs nemo-speech, the Nemotron GGUF, a Mongolian clip and a models folder')

test('an uploaded Mongolian recording is transcribed by Nemotron', async () => {
  test.setTimeout(240_000)
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-nemotron-'))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ spoken: 'mn', introSeen: true, welcomed: true }))
  const env = { ...process.env, YOGURT_USER_DATA: dir }
  delete (env as Record<string, string | undefined>).YOGURT_FAKE
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, path) => { Object.assign(dialog, { showOpenDialog: async () => ({ canceled: false, filePaths: [path] }) }) }, clip!)
    await page.getByTestId('recording-choices').click({ timeout: 60_000 })
    await page.getByTestId('recording-upload').click()
    await page.getByRole('button', { name: 'Transcribe' }).click()
    // Cyrillic only Mongolian has (ө, ү), or any Cyrillic word at all: whisper told "mn" would write Latin gibberish here less often, so the log says who read it
    await expect(page.getByText(/[А-Яа-яӨөҮүЁё]{3,}/).first()).toBeVisible({ timeout: 180_000 })
    const log = readFileSync(join(dir, 'logs', 'main.log'), 'utf8')
    expect(log).toMatch(/a saved recording: Nemotron \(nemotron-asr-streaming-mn-pilot\.f16\.gguf\) reads both tracks in Mongolian/)
  } finally { await app.close() }
})
