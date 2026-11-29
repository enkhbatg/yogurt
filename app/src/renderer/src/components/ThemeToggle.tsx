import { useEffect, useState } from 'react'
import { Moon, Sun } from './Icons'
import { t } from '../../../shared/i18n'

/** Settings listens for this to read the Appearance choice again */
export const THEME_CHANGED = 'yogurt:theme-changed'

const darkNow = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false

/**
 * The toolbar's light/dark switch: one click to the other look, whatever it was following before (Settings →
 * Appearance still has Match my Mac). The icon shows where it goes: the sun in the dark, the moon in the light.
 */
export function ThemeToggle() {
  const [dark, setDark] = useState(darkNow)
  useEffect(() => {
    const m = globalThis.matchMedia?.('(prefers-color-scheme: dark)')
    if (!m) return
    const on = () => setDark(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  const label = dark ? t('Switch to light theme') : t('Switch to dark theme')
  const Icon = dark ? Sun : Moon
  const flip = () => void window.yogurt.settings.setTheme(dark ? 'light' : 'dark').then(() => window.dispatchEvent(new Event(THEME_CHANGED)))
  return (
    <button data-testid="theme-toggle" className="ghost-btn workspace-icon workspace-theme-toggle no-drag" aria-label={label} title={label} onClick={flip}>
      <Icon size={15} aria-hidden="true" />
    </button>
  )
}
