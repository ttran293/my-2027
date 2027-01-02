'use client'
import { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react'
import { X, Volume2, VolumeX, Play, Square } from 'lucide-react'
import { memoryFor, forgetMemory } from './memories'
import { JournalSound } from './sound'
import {
  nhost,
  clearLegacySession,
  read,
  readRatings,
  write,
  iso,
  compress,
  type Day,
  type Days,
} from './data'

const dates = Array.from({ length: 365 }, (_, i) =>
  iso(new Date(2027, 0, i + 1)),
)
const colors = [
  '#deded9',
  '#e0f1de',
  '#c9e8c7',
  '#addcae',
  '#8dce94',
  '#69bc79',
  '#49a862',
  '#31834b',
  '#246b3c',
  '#18552e',
  '#0d3b20',
]

const dateOf = (key: string) => new Date(key + 'T12:00:00')
const formatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  year: 'numeric',
})
const labels = Object.fromEntries(
  dates.map((key) => [key, formatter.format(dateOf(key)).toLowerCase()]),
)
const pretty = (key: string) => labels[key]
// Keep the previous photo's footprint while the next date is loading.
// Undefined means the entry is pending, null means it has no photo.
function DayPhoto({ source, memory, thumbnail, sound }: {
  source: string | Blob | null | undefined
  memory?: boolean
  thumbnail?: string
  sound: JournalSound
}) {
  const [image, setImage] = useState<{ source: string | Blob, url: string } | null>(null)
  const [failed, setFailed] = useState<string | Blob | null>(null)
  const [height, setHeight] = useState(0)
  const current = !!image && image.source === source
  const preview = !current && thumbnail && failed !== source ? thumbnail : null
  const expanded = !!preview || current || (source !== null && failed !== source && height > 0)
  const [outgoing, setOutgoing] = useState<string | null>(null)
  const element = useRef<HTMLImageElement>(null)
  const lightbox = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!source || current) return
    const controller = new AbortController()
    const { signal } = controller
    async function load(source: string | Blob) {
      let blob: Blob
      if (typeof source !== 'string') blob = source
      else if (memory || source.startsWith('/api/memory?')) {
        const res = await fetch(source, { signal, cache: 'no-store' })
        if (!res.ok) throw Error()
        blob = await res.blob()
      } else blob = (await nhost.storage.getFile(source)).body
      if (signal.aborted) return
      const url = URL.createObjectURL(blob)
      const next = new Image()
      next.src = url
      try {
        await next.decode()
      } catch (error) {
        URL.revokeObjectURL(url)
        throw error
      }
      if (signal.aborted) return URL.revokeObjectURL(url)
      if (memory) {
        const previous = element.current
        setOutgoing(previous && Number(getComputedStyle(previous).opacity) > .7
          ? previous.src : null)
      }
      setImage({ source, url })
      if (memory) sound.cue('photo')
    }
    setFailed(null)
    load(source).catch(() => {
      if (!signal.aborted) setFailed(source)
    })
    return () => controller.abort()
  }, [source, current, memory, sound, preview])

  useEffect(() => {
    if (!outgoing) return
    const timer = setTimeout(() => setOutgoing(null), 520)
    return () => clearTimeout(timer)
  }, [outgoing])

  useEffect(() => {
    if (image) return () => {
      // Keep the outgoing layer alive for the crossfade.
      setTimeout(() => URL.revokeObjectURL(image.url), 550)
    }
  }, [image])

  useEffect(() => {
    if (!image || expanded) return
    const timer = setTimeout(() => setImage(null), 440)
    return () => clearTimeout(timer)
  }, [image, expanded])

  useLayoutEffect(() => {
    const img = element.current
    if (!expanded || !img) {
      setHeight(0)
      return
    }
    const measure = () => setHeight(img.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(img)
    return () => observer.disconnect()
  }, [image, expanded, preview])

  return (
    <>
      <div
        className="day-photo"
        data-expanded={expanded || undefined}
        aria-hidden={!current}
        style={{ height }}
      >
        {current && outgoing && (
          <img className="outgoing" data-preview={outgoing.startsWith('data:') || undefined}
            src={outgoing} alt="" />
        )}
        {(preview || image) && (
          <img
            key={preview || image!.url}
            ref={element}
            src={preview || image!.url}
            data-preview={!!preview || undefined}
            data-current={current || !!preview || undefined}
            alt="Journal photo"
          />
        )}
        {memory && current && (
          <button className="enlarge" aria-label="View full photo"
            onClick={() => lightbox.current?.showModal()} />
        )}
      </div>
      {memory && current && (
        <dialog ref={lightbox} className="lightbox" aria-label="Full photo"
          onKeyDown={e => e.stopPropagation()}
          onTouchStart={e => e.stopPropagation()}
          onTouchEnd={e => e.stopPropagation()}
          onClick={e => { e.stopPropagation(); lightbox.current?.close() }}>
          <img src={image.url} alt="Journal photo" />
          <button aria-label="Close full photo"><X /></button>
        </dialog>
      )}
      {!memory && source && failed === source && (
        <div className="blank" role="status">photo unavailable</div>
      )}
    </>
  )
}

function MemoryContent({ date, sound }: { date: string, sound: JournalSound }) {
  const [content, setContent] = useState<{
    date: string
    comment: string
    thumbnail?: string
    photo?: Blob | null
    failed?: boolean
  } | null>(null)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    let timer: number
    async function load(canRetry: boolean) {
      try {
        const entry = await memoryFor(date)
        if (!active) return
        const { comment, preview: thumbnail, failed } = entry
        setContent({ date, comment, thumbnail, failed, photo: entry.photo ? undefined : null })
        if (entry.photo) {
          const photo = await entry.photo
          if (active) setContent({ date, comment, thumbnail, photo, failed: !photo })
        }
      } catch {
        if (!active) return
        if (canRetry) timer = window.setTimeout(() => void load(false), 500)
        else setContent({ date, comment: '', photo: null, failed: true })
      }
    }
    void load(true)
    return () => {
      clearTimeout(timer)
      active = false
    }
  }, [date, attempt])
  const pending = content?.date !== date
  return (
    <>
      <DayPhoto memory sound={sound}
        thumbnail={!pending && content?.photo !== null ? content?.thumbnail : undefined}
        source={pending ? undefined : content?.photo} />
      {content && (
        <div key={content.date} aria-hidden={pending} className={pending ? 'leaving' : 'note'}>
          {content.comment?.trim() && <p className="description">{content.comment.trim()}</p>}
          {content.failed && !pending && (
            <button className="memoryAction" onClick={() => {
              setContent(null)
              retry(n => n + 1)
            }}>couldn’t load this day · retry</button>
          )}
        </div>
      )}
    </>
  )
}
export default function Home() {
  const [sound] = useState(() => new JournalSound())
  const [audible, setAudible] = useState(false)
  const [playing, setPlaying] = useState('')
  const [supported, setSupported] = useState(false)
  const [soundOpen, setSoundOpen] = useState(false)
  const soundControls = useRef<HTMLElement>(null)
  const wave = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    sound.waveform = wave.current
    return () => { sound.waveform = null }
  }, [supported, sound])
  useEffect(() => {
    if (!soundOpen) return
    const dismiss = (e: PointerEvent) => {
      if (!soundControls.current?.contains(e.target as Node)) setSoundOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [soundOpen])
  const lastRating = useRef(0)
  function stopYear() {
    sound.stop()
    setPlaying('')
  }
  useEffect(() => {
    setSupported(!!window.AudioContext)
    setAudible(sound.restore())
    const activate = () => sound.activate()
    const hide = () => {
      if (document.hidden) stopYear()
    }
    window.addEventListener('pointerdown', activate, true)
    window.addEventListener('keydown', activate, true)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pointerdown', activate, true)
      window.removeEventListener('keydown', activate, true)
      document.removeEventListener('visibilitychange', hide)
      sound.dispose()
    }
  }, [sound])
  const [days, setDays] = useState<Days>({})
  const [draft, edit] = useState<Day | null>(null),
    [panel, show] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const [email, account] = useState(''),
    [ready, loaded] = useState(false)
  const [hover, preview] = useState<string | null>(null)
  const [closing, setClosing] = useState(false)
  const [saved, markSaved] = useState('')
  const [initialLoadDone, finishLoad] = useState(false)
  const currentDraft = useRef<Day | null>(null)
  useLayoutEffect(() => {
    currentDraft.current = draft
  }, [draft])
  const drafts = useRef<Days>({})
  const pending = useRef<string | null>(null)
  const revision = useRef(0)
  const [focusIndex, focusDay] = useState(0)
  const [digits, setDigits] = useState(0)
  const grid = useRef<HTMLElement>(null)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const inline = panel === 'memory' || panel === 'edit'
  const selected = inline ? draft?.entry_date : undefined
  async function init() {
    const version = ++revision.current
    const mail = nhost.getUserSession()?.user.email || ''
    account(mail)
    loaded(false)
    if (!mail)
      setDays((previous) =>
        Object.fromEntries(
          Object.entries(previous).map(([key, d]) => [
            key,
            { entry_date: key, rating: d.rating, comment: '' },
          ]),
        ),
      )
    try {
      const journal = mail ? await read() : await readRatings()
      if (version === revision.current) {
        setDays(journal)
        loaded(true)
        if (pending.current) {
          const key = pending.current
          pending.current = null
          openDay(key, journal, !!mail)
        }
      }
    } catch {
      if (version === revision.current) {
        pending.current = null
        warn('calendar unavailable')
      }
    } finally {
      if (version === revision.current) finishLoad(true)
    }
  }
  useEffect(() => {
    clearLegacySession()
    // Back/forward navigation can restore a signed-in page, including its JS heap.
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && nhost.getUserSession()) {
        nhost.clearSession()
        window.location.reload()
      }
    }
    window.addEventListener('pageshow', restore)
    const frame = requestAnimationFrame(() => void init())
    return () => {
      window.removeEventListener('pageshow', restore)
      cancelAnimationFrame(frame)
    }
  }, [])
  // Seed a seven-day column, then open outwards in the current grid layout.
  useEffect(() => {
    if (!initialLoadDone) return
    const el = grid.current!
    const root = el.parentElement!
    let frame = 0
    const start = () => {
      if (document.hidden || root.dataset.started) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const bounds = el.getBoundingClientRect()
        const positions = Array.from(el.children, (cell) =>
          cell.getBoundingClientRect(),
        )
        const columns = Math.round(bounds.width / positions[0].width)
        const rows = Math.round(bounds.height / positions[0].height)
        const middle = Math.floor((columns - 1) / 2)
        const firstRow = Math.floor((rows - 7) / 2)
        positions.forEach((box, i) => {
          const col = Math.round((box.left - bounds.left) / box.width)
          const row = Math.round((box.top - bounds.top) / box.height)
          const dx = col - middle
          const dy = row - firstRow
          const excess = Math.max(0, -dy, dy - 6)
          const seed = dx === 0 && excess === 0
          const distance =
            Math.hypot(dx, excess) /
            Math.hypot(Math.ceil((columns - 1) / 2), Math.ceil((rows - 7) / 2))
          const wave = Math.sin(Math.abs(dx) * 0.38 + dy * 0.65)
          const style = (el.children[i] as HTMLElement).style
          style.setProperty(
            '--drift',
            seed
              ? (columns % 2 ? 0 : box.width / 2) + 'px'
              : -Math.sign(dx) * box.width * 0.4 + 'px',
          )
          style.setProperty(
            '--lift',
            seed
              ? '0px'
              : Math.sign(dy - 3) * box.height * 0.36 + wave * 2 + 'px',
          )
          style.setProperty(
            '--delay',
            (seed
              ? 35 + dy * 13
              : 145 + Math.round(distance * 405 + wave * 15)) + 'ms',
          )
        })
        root.dataset.started = 'true'
        sound.activate()
        sound.cue('rain')
      })
    }
    start()
    document.addEventListener('visibilitychange', start)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', start)
    }
  }, [initialLoadDone])
  function anchor(target: HTMLElement) {
    const b = target.getBoundingClientRect()
    const root = grid.current!.parentElement!
    root.style.setProperty(
      '--from-x',
      b.left + b.width / 2 - innerWidth / 2 + 'px',
    )
    root.style.setProperty(
      '--from-y',
      b.top + b.height / 2 - innerHeight / 2 + 'px',
    )
  }
  useLayoutEffect(() => {
    const dialog = modal.current!
    if (panel) {
      dialog.scrollTop = 0
      if (dialog.open && dialog.matches(':modal') === inline) dialog.close()
      if (!dialog.open) {
        if (inline) dialog.show()
        else dialog.showModal()
      }
      dialog
        .querySelector<HTMLInputElement>('.unlock input')
        ?.focus({ preventScroll: true })
    } else if (dialog.open) dialog.close()
  }, [panel])
  useLayoutEffect(() => {
    if (!closing) return
    const dialog = modal.current!
    let cancelled = false
    // Keep content mounted through the final exit frame, including quick reversals.
    const transitions = dialog
      .getAnimations()
      .map((animation) => animation.finished)
    Promise.allSettled(transitions).then(() => {
      if (cancelled) return
      dialog.close()
      show('')
      setClosing(false)
      preview(null)
    })
    return () => {
      cancelled = true
    }
  }, [closing])
  function open(name: string) {
    if (name && playing) stopYear()
    if (name === 'memory' || name === 'edit') sound.cue('open')
    if (!name && panel === 'memory') sound.cue('close')
    warn('')
    preview(null)
    if (!name && panel) {
      if (draft && panel === 'edit') delete drafts.current[draft.entry_date]
      pending.current = null
      setClosing(true)
      return
    }
    setClosing(false)
    setDigits(0)
    show(name)
  }
  function openDay(key: string, journal: Days, signedIn: boolean) {
    markSaved('')
    const entry = journal[key]
    if (!entry && !signedIn) {
      pending.current = key
      open('login')
      return
    }
    edit(
      (signedIn && drafts.current[key]) ||
        entry || { entry_date: key, rating: 0, comment: '' },
    )
    open(signedIn ? 'edit' : 'memory')
  }
  function select(key: string) {
    if (busy || closing) return
    if (key === selected) {
      open('')
      return
    }
    if (panel === 'edit' && currentDraft.current)
      drafts.current[currentDraft.current.entry_date] = currentDraft.current
    if (!ready) {
      pending.current = key
      if (error) void init()
      return
    }
    openDay(key, days, !!email)
  }
  const recorded = useMemo(() => dates.filter((key) => days[key]), [days])
  const total = recorded.length
  const warmed = useRef(false)
  useEffect(() => {
    if (!ready || email || !total || document.hidden) return
    const { connection } = navigator as Navigator & {
      connection?: { saveData?: boolean, effectiveType?: string }
    }
    if (connection?.saveData || connection?.effectiveType?.includes('2g')) return
    const target = hover && days[hover] ? hover : null
    if (target ? target === selected : warmed.current || panel) return
    const timer = setTimeout(() => {
      if (document.hidden) return
      warmed.current = true
      void memoryFor(target || recorded[0]).catch(() => {})
    }, target ? 140 : 1000)
    return () => clearTimeout(timer)
  }, [ready, email, total, hover, days, selected, panel, recorded])
  function moveMemory(step: number) {
    if (panel !== 'memory' || !draft || closing || busy) return
    const key = recorded[recorded.indexOf(draft.entry_date) + step]
    if (!key) return
    const button = grid.current?.children[dates.indexOf(key)] as HTMLElement
    if (button) {
      anchor(button)
      focusDay(dates.indexOf(key))
      preview(null)
    }
    sound.cue('open')
    edit(days[key])
    modal.current?.scrollTo(0, 0)
  }
  function scrub(e: React.PointerEvent<HTMLElement>) {
    const start = drag.current
    if (e.pointerType === 'mouse' && !e.buttons) return
    if (
      !start ||
      !e.isPrimary ||
      Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6
    )
      return
    start.moved = true
    const dot = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest('button[data-date]')
    if (!dot) return
    const key = dot.getAttribute('data-date')
    if (panel === 'memory' && key && days[key] && key !== selected && !closing) {
      moveMemory(recorded.indexOf(key) - recorded.indexOf(selected))
    }
    if (key && key !== hover) sound.touch(days[key]?.rating)
    preview(key)
  }

  const displayed = selected || playing || hover
  const displayedRating = selected ? draft?.rating : displayed && days[displayed]?.rating
  const caption = !initialLoadDone
    ? ''
    : displayed
      ? pretty(displayed) + (displayedRating ? ' — ' + displayedRating + '/10' : '')
      : String(total).padStart(3, '0') + ' / 365'
  function cell(key: string, i: number) {
    const rating = days[key]?.rating
    return (
      <button
        key={key}
        data-date={key}
        data-playing={playing === key || undefined}
        aria-current={key === selected ? 'date' : undefined}
        className={saved === key && !panel ? 'dot saved' : 'dot'}
        aria-label={pretty(key) + (rating ? ', ' + rating + '/10' : '')}
        tabIndex={i === focusIndex ? 0 : -1}
        onKeyDown={(event) => {
          const parent = event.currentTarget.parentElement!
          const horizontal = getComputedStyle(parent).gridAutoFlow === 'column'
          const columns =
            getComputedStyle(parent).gridTemplateColumns.split(' ').length
          const step: Record<string, number> = {
            ArrowUp: horizontal ? -1 : -columns,
            ArrowDown: horizontal ? 1 : columns,
            ArrowRight: horizontal ? 7 : 1,
            ArrowLeft: horizontal ? -7 : -1,
          }
          if (event.key === 'Escape') {
            event.currentTarget.blur()
            return
          }
          if (
            panel === 'memory' &&
            (event.key === 'ArrowRight' || event.key === 'ArrowLeft')
          )
            return
          if (!step[event.key]) return
          event.preventDefault()
          parent.querySelectorAll('button')[i + step[event.key]]?.focus()
        }}
        onFocus={(e) => {
          focusDay(i)
          if (e.currentTarget.matches(':focus-visible')) {
            preview(key)
            sound.touch(rating)
          }
        }}
        onBlur={() => preview(null)}
        onClick={(e) => {
          if (e.detail && drag.current?.moved) {
            drag.current = null
            return
          }
          anchor(e.currentTarget)
          select(key)
        }}
        onPointerMove={(e) => {
          // The sliding grid can trigger pointerenter under a stationary mouse.
          if (e.pointerType !== 'mouse' || e.buttons || e.currentTarget.dataset.hover) return
          e.currentTarget.dataset.hover = 'true'
          preview(key)
          sound.touch(rating)
        }}
        onPointerLeave={(e) => {
          delete e.currentTarget.dataset.hover
          if (e.pointerType === 'mouse' && !drag.current) preview(null)
        }}
      >
        <span style={{ backgroundColor: colors[rating || 0] }} />
      </button>
    )
  }
  // Reuse the 365 buttons while typing, dragging or changing a rating.
  const cells = useMemo(
    () => dates.map(cell),
    [
      days,
      playing,
      focusIndex,
      saved,
      panel,
      email,
      ready,
      error,
      selected,
      busy,
      closing,
    ],
  )
  async function save(remove = false) {
    if (!draft || busy) return
    wait(true)
    warn('')
    try {
      const { result, cleanupFailed } = await write(days, draft, remove)
      forgetMemory(draft.entry_date)
      setDays(result)
      sound.cue(remove ? 'close' : 'save')
      delete drafts.current[draft.entry_date]
      markSaved(draft.entry_date)
      open('')
      if (cleanupFailed) warn('Saved, but the old photo could not be deleted from storage.')
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      warn(message === 'upload' ? 'Photo upload failed. Check S3 access.' :
        message === 'conflict' ? 'This day changed elsewhere. Copy your note and reload before editing.' :
        message === 'image' ? 'Couldn’t process this photo. Try another image.' :
        message === 'session' ? 'Please sign in again.' :
        'Could not save this change. Check your connection and try again.')
    } finally {
      wait(false)
    }
  }
  async function unlock(pin: string) {
    wait(true)
    warn('')
    try {
      const res = await fetch('/api/session', { method: 'POST', body: pin })
      if (res.redirected || !res.headers.get('content-type')?.includes('application/json')) {
        setDigits(0)
        warn('Check Vercel deployment access.')
        return
      }
      const result = await res.json()
      if (!res.ok) {
        sound.cue('error')
        setDigits(0)
        const messages: Record<string, string> = {
          origin: 'This domain is not configured for sign-in.',
          otp: 'Try a fresh authenticator code.',
          totp_config: 'Check JOURNAL_TOTP_SECRET on this deployment.',
          journal_config: 'Journal credentials are missing.',
          limiter_config: 'Couldn’t check sign-in attempts with Nhost.',
          nhost: 'Nhost sign-in failed. Check the journal credentials.',
          limit: 'Too many attempts. Try again later.',
          invalid_request: 'Enter six digits.',
        }
        warn(messages[result.error] || 'Sign-in unavailable')
        return
      }
      nhost.sessionStorage.set(result)
      sound.cue('unlock')
      if (!pending.current) open('')
      await init()
    } catch {
      setDigits(0)
      warn('Sign-in unavailable')
    } finally {
      wait(false)
    }
  }
  return (
    <main
      className={panel === 'memory' ? 'browsing' : inline ? 'expanded' : panel && !closing ? 'away' : ''}
      onKeyDown={(e) => {
        if (playing && e.key === 'Escape') stopYear()
        if (inline && e.key === 'Escape' && !busy) {
          e.preventDefault()
          open('')
          return
        }
        if (
          panel === 'memory' &&
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        ) {
          e.preventDefault()
          moveMemory(e.key === 'ArrowLeft' ? -1 : 1)
        }
      }}
    >
      <h1>
        <button
          disabled={busy || closing}
          aria-label={email ? 'my 2027, sign out' : 'my 2027, sign in'}
          onClick={(e) => {
            if (playing) stopYear()
            anchor(e.currentTarget)
            if (email) {
              const refreshToken = nhost.getUserSession()?.refreshToken
              if (refreshToken)
                void nhost.auth.signOut({ refreshToken }).catch(() => {})
              drafts.current = {}
              nhost.clearSession()
              show('')
              edit(null)
              preview(null)
              warn('')
              void init()
            } else open('login')
          }}
        >
          <em>my</em> 2027
        </button>
      </h1>
      {supported && (
        <aside
          ref={soundControls}
          className="sound"
          aria-label="Sound"
          data-open={soundOpen}
          data-enabled={audible}
          data-playing={!!playing}
          onPointerEnter={e => {
            if (e.pointerType === 'mouse') setSoundOpen(true)
          }}
          onPointerLeave={e => {
            if (e.pointerType === 'mouse' && !e.currentTarget.matches(':has(:focus-visible)'))
              setSoundOpen(false)
          }}
          onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget)) setSoundOpen(false)
          }}
          onKeyDown={e => {
            if (e.key === 'Escape' && soundOpen) {
              e.stopPropagation()
              if (playing) stopYear()
              wave.current?.focus()
              setSoundOpen(false)
            }
          }}
        >
          <button
            className="wave"
            ref={wave}
            aria-label={audible ? 'Sound controls, sound on' : 'Sound controls, muted'}
            aria-expanded={soundOpen}
            onClick={() => setSoundOpen(!soundOpen)}
          >
            <i /><i /><i /><i /><i />
          </button>
          {!panel && total > 0 && (
            <button
              className="listen"
              inert={!soundOpen}
              aria-label={playing ? 'Stop playback' : 'Listen to your year'}
              title={playing ? 'Stop playback' : 'Listen to your year'}
              onClick={() => {
                if (playing) return stopYear()
                sound.enable(true)
                setAudible(true)
                sound.play(recorded.map(date => ({ date, rating: days[date].rating })), setPlaying)
              }}
            >
              {playing ? <Square fill="currentColor" /> : <Play />}
            </button>
          )}
          <button
            className="volume"
            inert={!soundOpen}
            aria-label={audible ? 'Mute sound' : 'Enable sound'}
            title={audible ? 'Mute sound' : 'Enable sound'}
            onClick={() => {
              sound.enable(!audible)
              setAudible(!audible)
              if (audible) setPlaying('')
              else sound.cue('rain')
            }}
          >
            {audible ? <Volume2 /> : <VolumeX />}
          </button>
        </aside>
      )}
      <section
        ref={grid}
        aria-label="2027"
        className="grid"
        onPointerDown={(e) => {
          if (!e.isPrimary) return
          drag.current = { x: e.clientX, y: e.clientY, moved: false }
          if (e.pointerType !== 'mouse')
            preview(
              (e.target as HTMLElement).closest('button')?.dataset.date || null,
            )
        }}
        onPointerMove={scrub}
        onPointerCancel={() => {
          drag.current = null
          preview(null)
        }}
        onPointerUp={(e) => {
          if (!panel && !email && drag.current?.moved && !busy && ready) {
            const dot = document.elementFromPoint(e.clientX, e.clientY)
              ?.closest<HTMLButtonElement>('button[data-date]')
            const key = dot?.dataset.date
            if (key && days[key]) select(key)
          }
          if (!drag.current?.moved) drag.current = null
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') {
            drag.current = null
            preview(null)
          }
        }}
      >
        {cells}
      </section>
      <footer
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget && grid.current)
            grid.current.parentElement!.dataset.started = 'done'
        }}
      >
        <span>{panel === 'memory' ? String(total).padStart(3, '0') + ' / 365' : !panel && error ? error : caption}</span>
      </footer>
      <dialog
        ref={modal}
        aria-label={
          panel === 'login'
            ? 'sign in'
            : draft
              ? pretty(draft.entry_date)
              : 'journal'
        }
        onTouchStart={(e) => {
          swipe.current =
            panel === 'memory' && e.touches.length === 1
              ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
              : null
        }}
        onTouchEnd={(e) => {
          const start = swipe.current
          swipe.current = null
          if (!start || panel !== 'memory') return
          const dx = e.changedTouches[0].clientX - start.x,
            dy = e.changedTouches[0].clientY - start.y
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.6)
            moveMemory(dx < 0 ? 1 : -1)
          else if (dy > 64 && dy > Math.abs(dx) * 1.5 && window.scrollY <= 0)
            open('')
        }}
        onTouchCancel={() => {
          swipe.current = null
        }}
        className={
          (inline ? 'inline ' : '') + panel + (closing ? ' closing' : '')
        }
        inert={closing}
        onCancel={(e) => {
          if (e.target !== modal.current) return
          e.preventDefault()
          if (!busy) open('')
        }}
        onClick={(e) => {
          if (e.target === modal.current && !busy) open('')
        }}
      >
        <article>
          {panel === 'memory' && (
            <div className="memory-heading">
              <button aria-label="Dismiss memory" onClick={() => open('')} />
              {selected && <span key={selected}>{pretty(selected)} <small>{displayedRating}/10</small></span>}
            </div>
          )}
          <button
            className="close"
            aria-label="Close"
            disabled={busy}
            onClick={() => open('')}
          >
            <X />
          </button>
          {panel === 'memory' && draft && (
            <MemoryContent date={draft.entry_date} sound={sound} />
          )}
          {panel === 'edit' && draft && (
            <div className="editor">
              <div
                className="rate"
                onPointerDown={() => { lastRating.current = 0 }}
                onPointerMove={(e) => {
                  if (e.pointerType === 'mouse' || !e.isPrimary) return
                  const button = document.elementFromPoint(e.clientX, e.clientY)
                  if (button?.parentElement !== e.currentTarget) return
                  const rating = Number(button.textContent)
                  if (rating && rating !== lastRating.current) {
                    lastRating.current = rating
                    sound.touch(rating)
                  }
                }}
                onPointerUp={(e) => {
                  if (e.pointerType === 'mouse' || !lastRating.current) return
                  const button = document.elementFromPoint(e.clientX, e.clientY)
                  if (button?.parentElement === e.currentTarget) {
                    const rating = Number(button.textContent)
                    edit({ ...draft, rating })
                    sound.touch(rating, true)
                  }
                }}
              >
                {colors.slice(1).map((c, i) => (
                  <button
                    key={c}
                    aria-pressed={draft.rating === i + 1}
                    style={{
                      background: c,
                      animationDelay: 140 + i * 22 + 'ms',
                    }}
                    onPointerEnter={(e) => {
                      if (e.pointerType === 'mouse') sound.touch(i + 1)
                    }}
                    onClick={(e) => {
                      if (e.detail && lastRating.current) return
                      sound.touch(i + 1, true)
                      edit({ ...draft, rating: i + 1 })
                    }}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>

              <textarea
                key={draft.entry_date}
                aria-label="Comment"
                placeholder="note"
                maxLength={5000}
                value={draft.comment || ''}
                onChange={(e) => edit({ ...draft, comment: e.target.value })}
              />
              <div className="upload">
                <DayPhoto
                  source={draft.blob || (draft.s3_photo_id
                    ? '/api/memory?date=' + draft.entry_date + '&photo=1&v=' + draft.s3_photo_id
                    : draft.photo_id || null)}
                  sound={sound}
                />
                {(draft.blob || draft.photo_id || draft.s3_photo_id) && (
                  <button
                    aria-label="Remove photo"
                    onClick={() =>
                      edit({ ...draft, photo_id: null, s3_photo_id: null, blob: undefined })
                    }
                  >
                    <X />
                  </button>
                )}
                <label>
                  {draft.blob || draft.photo_id || draft.s3_photo_id
                    ? 'replace photo'
                    : 'add a photo'}
                  <input
                    hidden
                    key={draft.entry_date}
                    type="file"
                    disabled={busy}
                    accept="image/*"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      if (!f) return
                      wait(true)
                      warn('')
                      try {
                        const blob = await compress(f)
                        edit(
                          (prev) => prev && { ...prev, blob, photo_id: null, s3_photo_id: null },
                        )
                      } catch {
                        warn('Try a smaller JPEG, PNG or WebP image.')
                      } finally {
                        wait(false)
                      }
                    }}
                  />
                </label>
              </div>
              <div className="bar">
                {days[draft.entry_date] ? (
                  <button disabled={busy} onClick={() => open('delete')}>
                    delete
                  </button>
                ) : (
                  <span />
                )}
                <button
                  className="primary"
                  disabled={busy || !draft.rating}
                  onClick={() => save()}
                >
                  save
                </button>
              </div>
            </div>
          )}
          {panel === 'delete' && (
            <>
              <h2>delete this entry?</h2>
              <button
                disabled={busy}
                className="primary"
                onClick={() => save(true)}
              >
                delete entry
              </button>
            </>
          )}
          {panel === 'login' && (
            <div className="unlock">
              <div className="pins" aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <i
                    key={i}
                    className={i < digits ? 'filled' : ''}
                    style={{
                      animationDelay: 160 + Math.abs(i - 2.5) * 42 + 'ms',
                    }}
                  />
                ))}
              </div>
              <input
                autoFocus
                aria-label="Six-digit authenticator code"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                readOnly={busy}
                onChange={(e) => {
                  const field = e.currentTarget
                  field.value = field.value.replace(/[^0-9]/g, '').slice(0, 6)
                  if (field.value.length > digits) sound.cue('key')
                  setDigits(field.value.length)
                  if (field.value.length === 6) {
                    void unlock(field.value)
                    field.value = ''
                  }
                }}
              />
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </article>
      </dialog>
    </main>
  )
}
