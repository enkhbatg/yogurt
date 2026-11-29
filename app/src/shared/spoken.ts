/**
 * The language people speak in meetings, picked in the note's footer or Settings → Language. English only (the default)
 * tells whisper and Apple's speech it is English, so nothing is guessed; Multi-language leaves whisper to hear which it is.
 * Not the interface's language, and not the one the notes are written in.
 */
export type Spoken = 'en' | 'multi' | 'mn'
export const SPOKEN: readonly Spoken[] = ['en', 'multi', 'mn']
export const spokenOf = (v: unknown): Spoken => (v === 'multi' || v === 'mn' ? v : 'en')
/**
 * what whisper is told for each chunk: English, Mongolian (only where Nemotron is not set up, asr/nemotron.ts), or
 * nothing (it detects, then keeps each track's language)
 */
export const whisperLanguage = (s: Spoken): string | undefined => (s === 'en' ? 'en' : s === 'mn' ? 'mn' : undefined)
/** how many languages whisper can hear (whisper.cpp's g_lang list less Cantonese, which large-v3 added) */
export const WHISPER_LANGUAGES = 99
