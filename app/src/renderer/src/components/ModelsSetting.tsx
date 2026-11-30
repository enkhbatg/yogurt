import { useEffect, useState } from 'react'
import { LoadingContent } from './LoadingContent'
import { AudioLines, FileText, Globe, Languages, UsersRound } from './Icons'
import type { ModelInfo, ModelRole, ModelStatus } from '../../../shared/types'
import { t } from '../../../shared/i18n'

/** how often the rows are read again while Settings is open: a speech server starts and stops with meetings */
const REFRESH_MS = 4000

const ROLE: Record<ModelRole, { icon: typeof AudioLines; label: () => string }> = {
  english: { icon: AudioLines, label: () => t('English speech') },
  mongolian: { icon: Languages, label: () => t('Mongolian speech') },
  detection: { icon: Globe, label: () => t('Language detection and fallback') },
  speakers: { icon: UsersRound, label: () => t('Speaker separation') },
  notes: { icon: FileText, label: () => t('Notes and Ask') },
}
const STATUS: Record<ModelStatus, () => string> = {
  'in-use': () => t('In use'),
  standby: () => t('Standby'),
  off: () => t('Off'),
  'not-set-up': () => t('Not set up'),
}

/** "638 MB", "1.3 GB" (a tiny file in kB), in the app's language */
export function sizeText(bytes: number, locale?: string): string {
  const [unit, per] = bytes >= 1e9 ? ['gigabyte', 1e9] as const : bytes >= 1e6 ? ['megabyte', 1e6] as const : ['kilobyte', 1e3] as const
  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: unit === 'gigabyte' ? 1 : 0 }).format(Math.max(bytes / per, unit === 'kilobyte' ? 1 : 0))
}

function detail(m: ModelInfo): string {
  if (m.name) return m.bytes == null ? m.name : `${m.name} · ${sizeText(m.bytes, document.documentElement.lang || undefined)}`
  if (m.role === 'notes' && m.status === 'off') return t('No notes model is downloaded.')
  if (m.role === 'mongolian' || m.role === 'speakers') return t('Nemotron is not set up on this computer.')
  return ''
}

/** Settings → Models: which model reads what for the spoken language picked, and which one is loaded right now */
export function ModelsSetting() {
  const [models, setModels] = useState<ModelInfo[]>()
  useEffect(() => {
    let gone = false
    const read = () => void window.yogurt.settings.models().then((m) => { if (!gone) setModels(m) }).catch(() => {})
    read()
    const timer = setInterval(read, REFRESH_MS)
    window.addEventListener('focus', read)
    return () => { gone = true; clearInterval(timer); window.removeEventListener('focus', read) }
  }, [])
  return (<>
    <h2 className="settings-section-heading">{t('Models')}</h2>
    <LoadingContent pending={!models}><ul data-testid="settings-models" className="settings-group">
      {(models ?? []).map((m) => {
        const { icon: Icon, label } = ROLE[m.role]
        const about = detail(m)
        return (
          <li key={m.role} data-testid="model-row" data-role={m.role} data-status={m.status} data-running={m.running} className="settings-row">
            <span className="settings-permission-icon"><Icon size={17} aria-hidden="true" /></span>
            <div className="settings-row-copy">
              <p className="settings-permission-label">
                {label()}
                <span data-testid="model-status" className="settings-permission-status">{STATUS[m.status]()}</span>
                {m.running && <span data-testid="model-running" className="settings-permission-status" data-tone="live">{t('Running now')}</span>}
              </p>
              {about && <p className="settings-description">{about}</p>}
            </div>
          </li>
        )
      })}
    </ul></LoadingContent>
  </>)
}
