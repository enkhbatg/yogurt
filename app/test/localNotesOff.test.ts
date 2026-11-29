import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Catalog, Hardware } from '@yogurt/picker'
import bundled from '../../catalog/catalog.json'
import { SetupController } from '../src/main/setup'
import { fakeDownloadDeps } from '../src/main/fake'
import type { DownloadDeps } from '../src/main/downloader'
import { localNotesOn } from '../src/main/settings'
import { openStore, type Meeting, type Store } from '../src/main/store'
import { hookNotes } from '../src/main/notes'
import { createQueue } from '../src/main/notes/queue'

const catalog = bundled as unknown as Catalog
const mac8: Hardware = { os: 'darwin', arch: 'arm64', cpuModel: 'Apple M2', totalRamGB: 8.6, freeDiskGB: 500, gpu: { kind: 'unified', name: 'Apple M2', vramGB: 6 } }
const dirs: string[] = []
const stores: Store[] = []
afterEach(() => {
  stores.splice(0).forEach((s) => s.close())
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'yogurt-local-notes-')); dirs.push(d); return d }

describe('the localNotes setting', () => {
  it('is on unless turned off', () => {
    expect(localNotesOn({})).toBe(true)
    expect(localNotesOn({ localNotes: true })).toBe(true)
    expect(localNotesOn({ localNotes: false })).toBe(false)
  })
})

describe('setup with local notes off', () => {
  it('downloads the speech models only: no notes model, no embedding model, nothing bigger to offer', async () => {
    const asked: string[] = []
    const inner = fakeDownloadDeps({ stepMs: 0 })
    const download: DownloadDeps['download'] = async (url, dir, file, onProgress, signal) => { asked.push(url); return inner.download(url, dir, file, onProgress, signal) }
    const c = new SetupController({ getHardware: async () => mac8, getCatalog: async () => catalog, modelsDir: temp(), download: { ...inner, download }, sha256Override: 'FAKE', retryDelaysMs: [0], localNotes: () => false })
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      await c.start()
      await c.idle()
      expect(c.state.phase).toBe('ready')
      const notesUrls = [...catalog.models.flatMap((m) => m.builds.map((b) => b.url)), catalog.embedding.url]
      expect(asked.filter((u) => notesUrls.includes(u))).toEqual([])
      expect(asked.length).toBeGreaterThan(0)
      expect(c.notesPath()).toBeUndefined()
      expect(c.installed()?.embed).toBeUndefined()
      expect(c.state.notesUpgradeBytes).toBeUndefined()
      c.downloadUpgrade()
      await c.idle()
      expect(asked.filter((u) => notesUrls.includes(u))).toEqual([])
      expect(info.mock.calls.some((a) => a[0] === 'NOTES' && /local notes are turned off/.test(String(a[1])))).toBe(true)
    } finally { info.mockRestore() }
  })
})

describe('notes with local notes off', () => {
  function setup() {
    const store = openStore(join(temp(), 'yogurt.db'))
    stores.push(store)
    const m = store.createMeeting({ title: 'Sync', startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [], state: 'stopped' })
    store.addSegments([{ meetingId: m.id, track: 'them', startMs: 0, endMs: 1000, text: 'We ship Tuesday.', speaker: null }])
    const stops: Array<(m: Meeting) => void> = []
    const asked = vi.fn()
    const notes = hookNotes({
      store, queue: createQueue({ recording: () => false, smallMac: true }), model: { llm: async () => { asked(); throw new Error('no notes model') } },
      transcribed: async () => {}, language: () => 'english', onStop: (fn) => stops.push(fn), send: () => {}, changed: () => {}, off: () => true,
    })
    return { store, m, notes, asked, stop: () => stops.forEach((f) => f(m)) }
  }
  it('a stopped meeting is finished once transcribed, and the notes model is never asked for', async () => {
    const s = setup()
    s.stop()
    await vi.waitFor(() => expect(s.store.meeting(s.m.id)?.state).toBe('done'))
    expect(s.notes.view(s.m.id)).toMatchObject({ status: 'idle', enhanced: null })
    expect(s.asked).not.toHaveBeenCalled()
  })
  it('writing again does nothing, and meetings left without notes are not queued at start', async () => {
    const s = setup()
    await s.notes.writeAgain(s.m.id)
    s.notes.recover()
    await new Promise((r) => setTimeout(r, 20))
    expect(s.asked).not.toHaveBeenCalled()
  })
})
