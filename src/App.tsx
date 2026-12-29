import { useEffect, useRef, useState } from 'react'

const WORDS = 'crane slate bloom frost grape stone lemon peach plant spark flute ocean smile cloud shore blush light chair train dream frame bread maple berry coral river flame brave globe honey rocks crest trail charm prism vivid pearl story'.split(' ')
const KEY_ROWS = ['Q W E R T Y U I O P', 'A S D F G H J K L', 'ENTER Z X C V B N M BACK']
const LENGTH = 5
const LIMIT = 6
const DAY = 86_400_000
const START = Date.UTC(2026, 0, 1)
// Fixed Central Standard Time (UTC−6): 8:00 a.m. CST is 14:00 UTC year-round.
const DAILY_RESET_OFFSET = (8 + 6) * 3_600_000
const DAILY_RESET_LABEL = '8:00 a.m. CST (UTC−6)'
const puzzleDate = (now = Date.now()) => new Date(now - DAILY_RESET_OFFSET).toISOString().slice(0, 10)
const nextDailyReset = (now = Date.now()) => (Math.floor((now - DAILY_RESET_OFFSET) / DAY) + 1) * DAY + DAILY_RESET_OFFSET

type Mark = 'correct' | 'present' | 'absent'
type View = 'Play' | 'Scores' | 'How to play'
type Mode = 'Daily' | 'Unlimited'
type Progress = { guesses: string[]; nickname: string }
type PlayableRound = { number: number; answer: string }
type Round = PlayableRound | { number: number; answer: null; previousAnswer?: string }
const ROUND_KEY = 'dailylexicon:unlimited-round'
const isFiveLetterWord = (word: unknown): word is string => typeof word === 'string' && /^[a-z]{5}$/.test(word)
const strengths = { absent: 1, present: 2, correct: 3 }
const descriptions = { correct: 'right spot', present: 'wrong spot', absent: 'not in the word' }
const colors = {
  correct: 'border-green-700 bg-green-700 text-white',
  present: 'border-yellow-500 bg-yellow-500 text-slate-900',
  absent: 'border-slate-500 bg-slate-500 text-white',
}
const squares = { correct: '🟩', present: '🟨', absent: '⬛' }
const primary = 'min-h-11 rounded-lg bg-green-700 px-4 py-2 text-sm font-bold text-white hover:bg-green-800'

function score(guess: string, answer: string): Mark[] {
  const remaining = [...answer]
  const result = [...guess].map<Mark>((letter, i) => {
    if (letter !== answer[i]) return 'absent'
    remaining[i] = ''
    return 'correct'
  })
  return result.map((mark, i) => {
    if (mark === 'correct') return mark
    const match = remaining.indexOf(guess[i])
    if (match === -1) return 'absent'
    remaining[match] = ''
    return 'present'
  })
}

async function checkWord(word: string, signal: AbortSignal, requireExactEntry = false) {
  const response = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, { signal })
  if (response.status === 404) {
    const missing = await response.json()
    if (missing?.title === 'No Definitions Found') return false
  }
  if (!response.ok) throw new Error('Dictionary unavailable')
  const entries: { word?: string }[] = await response.json()
  if (!Array.isArray(entries) || !entries.some((entry) => typeof entry?.word === 'string')) {
    throw new Error('Unexpected dictionary response')
  }
  return !requireExactEntry || entries.some((entry) => entry?.word?.toLowerCase() === word)
}

function readProgress(key: string): Progress {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (Array.isArray(saved?.guesses) && saved.guesses.every(isFiveLetterWord)) {
      return { guesses: saved.guesses.slice(0, LIMIT), nickname: typeof saved.nickname === 'string' ? saved.nickname : '' }
    }
  } catch {
    // Play still works when browser storage is unavailable.
  }
  return { guesses: [], nickname: '' }
}

async function pickAnswer(previousAnswer: string | undefined, signal: AbortSignal) {
  const { default: list } = await import('./unlimited-words.txt?raw')
  const candidates = list.split('\n').filter((word) => isFiveLetterWord(word) && word !== previousAnswer)
  // Sample without replacement and keep API usage bounded.
  for (let attempt = 0; attempt < 10 && candidates.length > 0; attempt++) {
    const i = Math.floor(Math.random() * candidates.length)
    const word = candidates[i]
    candidates[i] = candidates[candidates.length - 1]
    candidates.pop()
    if (await checkWord(word, signal, true)) return word
  }
  throw new Error('No dictionary answer available')
}

function readRound(): Round {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ROUND_KEY) ?? 'null')
    if (Number.isSafeInteger(saved?.number) && saved.number > 0) {
      if (isFiveLetterWord(saved.answer)) return { number: saved.number, answer: saved.answer }
      if (saved.answer === null) {
        return { number: saved.number, answer: null, previousAnswer: isFiveLetterWord(saved.previousAnswer) ? saved.previousAnswer : undefined }
      }
      // Keep existing rounds pinned to their original answer after upgrading.
      const legacy = Number.isInteger(saved.wordIndex) ? WORDS[saved.wordIndex] : undefined
      if (legacy) return { number: saved.number, answer: legacy }
    }
  } catch { /* Storage is optional. */ }
  return { number: 1, answer: null }
}

function Tile({ letter, mark, small = false }: { letter?: string; mark?: Mark; small?: boolean }) {
  return (
    <span
      aria-label={letter ? `${letter.toUpperCase()}${mark ? `, ${descriptions[mark]}` : ''}` : 'Empty'}
      className={`flex items-center justify-center rounded-md border-2 font-bold uppercase ${small ? 'size-10 text-xl' : 'aspect-square w-full text-[23px] min-[401px]:text-[26px]'} ${mark ? `${colors[mark]} ${small ? '' : 'animate-[tile-flip_.35s_ease]'}` : `bg-white ${letter ? 'border-slate-500' : 'border-slate-300'}`}`}
    >
      {letter}
    </span>
  )
}

function Keyboard({ marks, checking, onKey }: { marks: Partial<Record<string, Mark>>; checking: boolean; onKey: (key: string) => void }) {
  return (
    <div aria-label="On-screen keyboard" className="mt-auto flex w-full flex-col gap-1.5 pt-5">
      {KEY_ROWS.map((row) => (
        <div key={row} className="flex justify-center gap-[3px] sm:gap-[5px]">
          {row.split(' ').map((key) => {
            const wide = key.length > 1
            const mark = marks[key.toLowerCase()]
            return (
              <button
                type="button"
                key={key}
                aria-label={key === 'BACK' ? 'Backspace' : key === 'ENTER' ? 'Enter guess' : `${key}${mark ? `, ${descriptions[mark]}` : ''}`}
                aria-disabled={checking || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onKey(key)}
                className={`flex h-[52px] min-w-0 cursor-pointer items-center justify-center rounded-md font-bold transition-[background,transform] active:scale-95 ${wide ? 'max-w-[68px] flex-[1.6] text-xs' : 'max-w-11 flex-1 text-[15px]'} ${mark ? `${colors[mark]} hover:brightness-95` : 'bg-slate-300 hover:bg-slate-200'}`}
              >
                {key === 'BACK' ? (
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-[19px]">
                    <path d="M21 5H8l-6 7 6 7h13V5Z" /><path d="m11 9 6 6m0-6-6 6" />
                  </svg>
                ) : key}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

function Help() {
  const marks: Mark[] = ['correct', 'present', 'absent', 'absent', 'absent']
  return (
    <main className="flex-1 pt-6 pb-8">
      <h2 className="text-xl font-bold">How to play</h2>
      <ul className="mt-3 space-y-4 text-[15px] leading-relaxed text-slate-700">
        <li>Guess today’s 5-letter word in 6 tries or fewer.</li>
        <li>Each guess must be a real 5-letter English word. Guesses are checked by <a href="https://dictionaryapi.dev/" target="_blank" rel="noreferrer" className="font-semibold text-green-700 underline">Dictionary API</a>.</li>
        <li>
          After each guess, the tiles show how close you were.
          <div className="mt-3 mb-2 flex gap-1.5">
            {[...'STONE'].map((letter, i) => <Tile key={letter} letter={letter} mark={marks[i]} small />)}
          </div>
          <strong>S</strong> is in the right spot, <strong>T</strong> is in the word but in the wrong spot, and <strong>O, N, E</strong> aren’t in the word.
        </li>
        <li>A new Daily word unlocks every day at {DAILY_RESET_LABEL}.</li>
        <li>In Unlimited mode, each round has one fixed dictionary answer and six guesses. Start another round whenever you’re ready, with no daily wait.</li>
      </ul>
    </main>
  )
}

function Puzzle({ date, round, onNext }: { date: string; round?: PlayableRound; onNext: () => void }) {
  const day = Math.floor(Date.parse(date) / DAY)
  const number = day - START / DAY + 1
  const unlimited = round !== undefined
  const answer = round?.answer ?? WORDS[day % WORDS.length]
  const storageKey = round ? `dailylexicon:unlimited:${round.number}` : `dailylexicon:${date}`
  const [progress, setProgress] = useState(() => readProgress(storageKey))
  const [view, setView] = useState<View>('Play')
  const [input, setInput] = useState('')
  const [checking, setChecking] = useState(false)
  const [notice, setNotice] = useState('')
  const [shake, setShake] = useState(0)
  const [name, setName] = useState('')
  const [manualShare, setManualShare] = useState('')
  const request = useRef<AbortController | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)
  const board = useRef<HTMLDivElement>(null)
  const { guesses, nickname } = progress
  const won = guesses.at(-1) === answer
  const finished = won || guesses.length >= LIMIT
  const evaluations = guesses.map((guess) => score(guess, answer))
  const marks: Partial<Record<string, Mark>> = {}
  evaluations.forEach((row, i) => row.forEach((mark, j) => {
    const letter = guesses[i][j]
    const previous = marks[letter]
    if (!previous || strengths[mark] > strengths[previous]) marks[letter] = mark
  }))

  useEffect(() => {
    try { sessionStorage.setItem(storageKey, JSON.stringify(progress)) } catch { /* Storage is optional. */ }
  }, [progress, storageKey])

  useEffect(() => () => {
    request.current?.abort()
    request.current = null
    window.clearTimeout(noticeTimer.current)
  }, [])

  function announce(message: string) {
    window.clearTimeout(noticeTimer.current)
    setNotice(message)
    if (message) noticeTimer.current = window.setTimeout(() => setNotice(''), 4500)
  }

  async function submit() {
    if (request.current || finished) return
    if (input.length !== LENGTH) {
      setShake((value) => value + 1)
      announce('Please enter a 5-letter word.')
      return
    }
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 8000)
    request.current = controller
    setChecking(true)
    announce('')
    try {
      const valid = await checkWord(input, controller.signal)
      if (request.current !== controller) return
      if (!valid) {
        setShake((value) => value + 1)
        announce(`${input.toUpperCase()} wasn’t found in the dictionary.`)
        return
      }
      setProgress((previous) => ({ ...previous, guesses: [...previous.guesses, input] }))
      setInput('')
      announce(input === answer ? `You solved it in ${guesses.length + 1}!` : `Guess ${guesses.length + 1} accepted.`)
    } catch {
      if (request.current === controller) announce('Couldn’t reach the dictionary. Press Enter to try again.')
    } finally {
      window.clearTimeout(timeout)
      if (request.current === controller) {
        request.current = null
        setChecking(false)
      }
    }
  }

  function press(key: string) {
    if (view !== 'Play' || finished || request.current) return
    if (key === 'ENTER') void submit()
    else {
      announce('')
      setInput((current) => key === 'BACK' ? current.slice(0, -1) : (current + key.toLowerCase()).slice(0, LENGTH))
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (view !== 'Play' || finished || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select') || (event.key === 'Enter' && target.closest('button, a')))) return
      if (event.key === 'Enter' || event.key === 'Backspace' || /^[a-z]$/i.test(event.key)) {
        event.preventDefault()
        if (/^[a-z]$/i.test(event.key) && target instanceof HTMLElement && target.closest('button, a')) board.current?.focus()
        press(event.key === 'Enter' ? 'ENTER' : event.key === 'Backspace' ? 'BACK' : event.key)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  async function share() {
    const label = round ? `DailyLexicon Unlimited · Round ${round.number}` : `DailyLexicon #${number}`
    const text = `${label} ${won ? guesses.length : 'X'}/${LIMIT}\n\n${evaluations.map((row) => row.map((mark) => squares[mark]).join('')).join('\n')}`
    if (navigator.share) {
      try {
        await navigator.share({ text })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(text)
      announce('Result copied to clipboard.')
    } catch {
      setManualShare(text)
    }
  }

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className={notice ? 'pointer-events-none fixed top-[132px] left-1/2 z-20 w-max max-w-[90vw] -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2.5 text-center text-sm font-semibold text-white shadow-sm' : 'sr-only'}>
        {notice || (checking ? 'Checking the dictionary…' : '')}
      </div>

      {view === 'Play' && (
        <main className="flex flex-1 flex-col items-center pt-5 pb-6">
          <div ref={board} tabIndex={-1} aria-label="Guess board" role="group" className="grid w-full max-w-[284px] gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-green-700 min-[401px]:max-w-[314px]">
            {Array.from({ length: LIMIT }, (_, row) => {
              const active = row === guesses.length && !finished
              const word = guesses[row] ?? (active ? input : '')
              return (
                <div key={row} role="group" aria-label={`Guess ${row + 1}${active ? ', current' : ''}`} className="grid grid-cols-5 gap-1.5">
                  <div key={active ? shake : 0} className={`col-span-5 grid grid-cols-5 gap-1.5 ${active && shake ? 'animate-[tile-shake_.4s_ease]' : ''}`}>
                    {Array.from({ length: LENGTH }, (_, column) => (
                      <Tile key={column} letter={word[column]} mark={evaluations[row]?.[column]} />
                    ))}
                  </div>
                </div>
              )
            })}
          </div>

          {finished ? (
            <section aria-label="Puzzle result" className="mt-5 w-full rounded-[14px] border border-slate-200 bg-white p-5 text-center">
              <h2 className="text-[22px] font-bold text-green-700">{won ? 'Brilliant!' : 'Out of guesses'}</h2>
              <p className="mt-2 text-[15px] text-slate-700">{unlimited ? 'The word was:' : 'Today’s word:'} <strong className="uppercase">{answer}</strong></p>
              <p className="text-[15px] text-slate-600">{won ? `You solved it in ${guesses.length}/${LIMIT}.` : unlimited ? 'Give another word a try.' : 'Better luck tomorrow.'}</p>
              {!unlimited && !nickname && <form className="mt-4 flex flex-wrap justify-center gap-2" onSubmit={(event) => {
                event.preventDefault()
                if (!name.trim()) { announce('Please enter a nickname.'); return }
                setProgress((previous) => ({ ...previous, nickname: name.trim() }))
                setView('Scores')
              }}>
                <input aria-label="Nickname for your score" placeholder="Your nickname" maxLength={12} value={name} onChange={(event) => setName(event.target.value)} className="min-h-11 min-w-32 flex-1 rounded-lg border border-slate-400 px-3 text-sm" />
                <button type="submit" className={primary}>Save my result</button>
              </form>}
              {nickname && <p className="mt-3 text-sm text-green-700">Saved in this browser tab as <strong>{nickname}</strong>.</p>}
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {unlimited && <button type="button" onClick={onNext} className={primary}>Play next word</button>}
                <button type="button" onClick={() => void share()} className={unlimited ? 'min-h-11 rounded-lg border border-slate-400 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100' : primary}>Share my result</button>
              </div>
              {manualShare && <textarea aria-label="Result to copy" readOnly rows={evaluations.length + 2} value={manualShare} onFocus={(event) => event.target.select()} className="mt-3 block w-full rounded-md border border-slate-400 p-2 text-sm" />}
              {!unlimited && <p className="mt-3 text-sm text-slate-600">The next Daily word unlocks at {DAILY_RESET_LABEL}.</p>}
            </section>
          ) : (
            <>
              <p className="mt-4 text-center text-sm text-slate-600">{checking ? 'Checking the dictionary…' : 'On a computer? Just type on your keyboard and press Enter.'}</p>
              <Keyboard marks={marks} checking={checking} onKey={press} />
            </>
          )}
        </main>
      )}

      {view === 'Scores' && (
        <main className="flex-1 pt-6 pb-8">
          <h2 className="text-xl font-bold">Today’s scores</h2>
          <p className="mt-2 text-sm text-slate-600">Scores saved in this browser tab. Share your result to compare with friends.</p>
          {nickname ? (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-[10px] border border-green-700 bg-emerald-50 px-4 py-3 text-[15px]">
              <strong className="break-all">{nickname}</strong>
              <span className={won ? 'font-bold text-green-800' : 'font-bold text-slate-700'}>{won ? `${guesses.length}/${LIMIT}` : 'Not solved'}</span>
            </div>
          ) : (
            <div className="mt-4 rounded-[10px] border border-slate-200 bg-white p-4 text-[15px] text-slate-700">
              <p>{finished ? 'Your result is ready to save.' : 'Finish today’s puzzle to save a score.'}</p>
              <button type="button" className={`${primary} mt-3`} onClick={() => setView('Play')}>{finished ? 'View result' : 'Back to puzzle'}</button>
            </div>
          )}
        </main>
      )}
      {view === 'How to play' && <Help />}

      <nav aria-label="Game views" className="sticky bottom-0 z-10 flex gap-1 border-t border-slate-200 bg-white pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))]">
        {(['Play', 'Scores', 'How to play'] as const).filter((item) => !unlimited || item !== 'Scores').map((item) => (
          <button type="button" key={item} aria-current={view === item ? 'page' : undefined} onClick={() => { setView(item); announce('') }} className={`min-h-11 flex-1 cursor-pointer rounded-lg px-1 text-sm font-semibold ${view === item ? 'bg-emerald-50 text-green-700' : 'text-slate-600 hover:bg-slate-100'}`}>
            {item}
          </button>
        ))}
      </nav>
    </>
  )
}

export default function App() {
  const [date, setDate] = useState(puzzleDate)
  const [mode, setMode] = useState<Mode>('Daily')
  const [round, setRound] = useState(readRound)
  const [roundError, setRoundError] = useState(false)
  const [retry, setRetry] = useState(0)
  const unlimitedButton = useRef<HTMLButtonElement>(null)
  const number = (Date.parse(date) - START) / DAY + 1
  useEffect(() => {
    try { sessionStorage.setItem(ROUND_KEY, JSON.stringify(round)) } catch { /* Storage is optional. */ }
  }, [round])
  useEffect(() => {
    if (mode !== 'Unlimited' || round.answer !== null) return
    const controller = new AbortController()
    let active = true
    const timeout = window.setTimeout(() => controller.abort(), 12000)
    void pickAnswer(round.previousAnswer, controller.signal)
      .then((answer) => {
        if (active) setRound((current) => current === round ? { number: round.number, answer } : current)
      })
      .catch(() => { if (active) setRoundError(true) })
      .finally(() => window.clearTimeout(timeout))
    return () => {
      active = false
      controller.abort()
      window.clearTimeout(timeout)
    }
  }, [mode, round, retry])
  useEffect(() => {
    let timer: number | undefined
    const update = () => {
      window.clearTimeout(timer)
      const now = Date.now()
      setDate(puzzleDate(now))
      timer = window.setTimeout(update, nextDailyReset(now) - now)
    }
    update()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  function playNext() {
    if (round.answer === null) return
    try { sessionStorage.removeItem(`dailylexicon:unlimited:${round.number}`) } catch { /* Storage is optional. */ }
    setRoundError(false)
    setRound({ number: round.number + 1, answer: null, previousAnswer: round.answer })
    unlimitedButton.current?.focus()
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[500px] flex-col px-4">
      <header className="border-b border-slate-200 pt-5 pb-2 text-center">
        <h1 className="text-[28px] leading-[1.2] font-extrabold tracking-[.04em] text-green-700">DailyLexicon</h1>
        <p className="mt-1 text-sm text-slate-600" aria-live="polite">
          {mode === 'Daily' ? <>Puzzle #{number} · <time dateTime={date}>{new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(Date.parse(date))}</time></> : `Unlimited · Round ${round.number}`}
        </p>
      </header>
      <div role="group" aria-label="Game mode" className="mx-auto mt-3 flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {(['Daily', 'Unlimited'] as const).map((item) => (
          <button
            key={item}
            type="button"
            ref={item === 'Unlimited' ? unlimitedButton : undefined}
            aria-pressed={mode === item}
            onClick={() => {
              if (mode !== item) setRoundError(false)
              setMode(item)
            }}
            className={`min-h-11 min-w-24 cursor-pointer rounded-lg px-3 text-sm font-semibold ${mode === item ? 'bg-emerald-50 text-green-700' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            {item}
          </button>
        ))}
      </div>
      {mode === 'Daily' ? <Puzzle key={date} date={date} onNext={playNext} /> : round.answer !== null ? (
        <Puzzle key={`unlimited:${round.number}`} date={date} round={round} onNext={playNext} />
      ) : (
        <main className="flex flex-1 flex-col items-center justify-center py-10 text-center">
          <p role="status" className="text-sm text-slate-700">
            {roundError ? 'Couldn’t load a dictionary word. Please try again.' : 'Finding a dictionary word for this round…'}
          </p>
          {roundError && <button type="button" className={`${primary} mt-3`} onClick={() => {
            unlimitedButton.current?.focus()
            setRoundError(false)
            setRetry((count) => count + 1)
          }}>Try again</button>}
        </main>
      )}
    </div>
  )
}
