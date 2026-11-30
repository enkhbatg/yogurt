import { describe, expect, it } from 'vitest'
import { emailBody, mailtoUrl, recipients } from '../src/main/email'

describe('email', () => {
  it("goes to the attendees with an address, once each, never to the person's own", () => {
    expect(recipients([
      { name: 'Jack', email: 'jack@uni.ac.nz' }, { name: 'Me', email: 'ME@mail.com' }, { name: 'No mail', email: null },
      { name: 'Jack again', email: 'Jack@uni.ac.nz' }, { name: 'Bad', email: 'not an address' },
    ], 'me@mail.com')).toEqual(['jack@uni.ac.nz'])
  })
  it('holds the notes, then the transcript under its heading; nothing at all: no draft', () => {
    const o = { heading: 'Transcript', onClipboard: 'The transcript is in your clipboard: paste it here.' }
    expect(emailBody({ ...o, notes: '## Plan\n- ship', transcript: 'Them: hello' })).toEqual({ body: '## Plan\n- ship\n\nTranscript\n\nThem: hello' })
    expect(emailBody({ ...o, notes: '  ', transcript: 'Them: hello' })).toEqual({ body: 'Transcript\n\nThem: hello' })
    expect(emailBody({ ...o, notes: '', transcript: '' })).toBeNull()
  })
  it('a transcript too long for a link goes on the clipboard, and the draft says so', () => {
    const r = emailBody({ heading: 'Transcript', onClipboard: 'Paste it here.', notes: 'Notes', transcript: 'x'.repeat(200), max: 100 })
    expect(r).toEqual({ body: 'Notes\n\nTranscript\n\nPaste it here.', clipboard: 'x'.repeat(200) })
  })
  it('encodes the addresses, subject and body, with line breaks as CRLF', () => {
    expect(mailtoUrl({ to: ['jack@uni.ac.nz', 'a+b@x.org'], subject: 'Capstone & data', body: 'Line 1\nLine 2' }))
      .toBe('mailto:jack%40uni.ac.nz,a%2Bb%40x.org?subject=Capstone%20%26%20data&body=Line%201%0D%0ALine%202')
    expect(mailtoUrl({ to: [], subject: 'S', body: 'B' })).toBe('mailto:?subject=S&body=B')
  })
})
