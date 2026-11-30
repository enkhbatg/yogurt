import type { Person } from './store'

/**
 * Share → Email: a draft in the person's own mail app (mailto:), never sent by Yogurt. It goes to the meeting's
 * attendees with an email (not the person themself), titled after the meeting, with the notes and then the transcript.
 */

/** a body longer than this may not survive a mailto: link in every mail app: the transcript then goes on the clipboard */
export const MAIL_BODY_MAX = 50_000

/** the attendees' addresses, once each, without the person's own */
export function recipients(attendees: Person[], own?: string | null): string[] {
  const me = own?.trim().toLowerCase()
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of attendees) {
    const e = p.email?.trim()
    if (!e || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e) || e.toLowerCase() === me || seen.has(e.toLowerCase())) continue
    seen.add(e.toLowerCase())
    out.push(e)
  }
  return out
}

/**
 * The draft's body: the notes, then the transcript under its heading. Too long for a link: the notes and a line saying
 * the transcript is on the clipboard (clipboard: what to put there). Nothing to say: null.
 */
export function emailBody(o: { notes: string; transcript: string; heading: string; onClipboard: string; max?: number }): { body: string; clipboard?: string } | null {
  const notes = o.notes.trim(), transcript = o.transcript.trim()
  if (!notes && !transcript) return null
  const whole = [notes, transcript && `${o.heading}\n\n${transcript}`].filter(Boolean).join('\n\n')
  if (whole.length <= (o.max ?? MAIL_BODY_MAX) || !transcript) return { body: whole }
  return { body: [notes, `${o.heading}\n\n${o.onClipboard}`].filter(Boolean).join('\n\n'), clipboard: transcript }
}

/** mailto: with each address and the subject and body encoded (line breaks as CRLF, as mail expects) */
export function mailtoUrl(o: { to: string[]; subject: string; body: string }): string {
  const enc = (s: string) => encodeURIComponent(s.replace(/\r?\n/g, '\r\n'))
  return `mailto:${o.to.map((a) => encodeURIComponent(a)).join(',')}?subject=${enc(o.subject)}&body=${enc(o.body)}`
}
