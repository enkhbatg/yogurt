import { Popover } from '@base-ui/react/popover'
import { useId, useRef, useState, type ReactNode } from 'react'
import { toasts } from './TrashToast'
import { t } from '../../../shared/i18n'

/**
 * The other side's name over their turn in the transcript. Once the meeting is over it can be clicked to say who it
 * is: every line said by that voice (or by Them) in the meeting is renamed, and the attendees are offered to pick from.
 */
export function SpeakerName({ meetingId, speaker, label, editable, className, children, ...data }: {
  meetingId: string
  /** the lines' speaker as saved: null for Them */
  speaker: string | null
  /** what is shown: the name, Them, Audio */
  label: string
  editable: boolean
  className: string
  children: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const [open, setOpen] = useState(false)
  const [people, setPeople] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const list = useId()
  const input = useRef<HTMLInputElement>(null)
  if (!editable) return <span className={className} {...data}>{children}</span>
  const show = (value: boolean) => {
    setOpen(value)
    if (value) void window.yogurt.meetings.get(meetingId).then((m) => setPeople((m?.attendees ?? []).map((p) => p.name).filter((n) => n.trim() && n !== speaker))).catch(() => setPeople([]))
  }
  const field = 'h-8 w-full min-w-0 rounded-md border border-line bg-card px-2.5 text-[13px] font-normal text-ink placeholder:text-muted'
  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger type="button" data-rename="speaker" className={`${className} speaker-name-button no-drag`} aria-label={t('Rename {name}', { name: label })} title={t('Rename {name}', { name: label })} {...data}>
        {children}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12} positionMethod="fixed" className="z-[90]">
          <Popover.Popup data-testid="speaker-rename" className="people-card menu-entry w-[min(300px,calc(100vw-48px))] rounded-lg border border-line bg-float text-ink shadow-[var(--shadow)]" initialFocus={input}>
            <form noValidate onSubmit={async (e) => {
              e.preventDefault()
              if (busy) return
              const to = input.current?.value.trim() ?? ''
              setBusy(true)
              try { await window.yogurt.transcript.renameSpeaker(meetingId, speaker, to || null); setOpen(false) }
              catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
              finally { setBusy(false) }
            }}>
              <fieldset disabled={busy} className="grid min-w-0 gap-3 p-4">
                <h3 className="text-sm font-semibold">{t('Who is speaking?')}</h3>
                <label className="grid gap-1 text-xs font-medium">{t('Name')}
                  <input ref={input} data-testid="speaker-rename-input" name="name" list={list} defaultValue={speaker ?? ''} maxLength={200} spellCheck={false} autoComplete="off" className={field} />
                  <datalist id={list}>{people.map((p) => <option key={p} value={p} />)}</datalist>
                </label>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => setOpen(false)} className="workspace-button">{t('Cancel')}</button>
                  <button type="submit" data-testid="speaker-rename-save" className="workspace-button primary">{t('Save')}</button>
                </div>
              </fieldset>
            </form>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
