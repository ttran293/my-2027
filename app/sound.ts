// Two pentatonic octaves. Each rating keeps its pitch throughout the journal.
const pitches = [196, 220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.26]
const preference = 'my2027.sound'
type Cue = 'rain' | 'open' | 'close' | 'photo' | 'save' | 'key' | 'unlock' | 'error'

export class JournalSound {
  private ctx?: AudioContext
  private bus?: GainNode
  private analyser?: AnalyserNode
  private meterFrame = 0
  private meterUntil = 0
  waveform: HTMLElement | null = null
  private noise?: AudioBuffer
  private enabled = false
  private lastTick = -Infinity
  private frame = 0
  private playing = false

  restore() {
    try {
      this.enabled = localStorage.getItem(preference) === 'on'
    } catch {}
    return this.enabled
  }

  private connect() {
    const ctx = this.ctx ??= new AudioContext()
    if (!this.analyser) {
      this.analyser = ctx.createAnalyser()
      this.analyser.fftSize = 1024
      this.analyser.smoothingTimeConstant = 0.48
      this.analyser.maxDecibels = -20
      this.analyser.connect(ctx.destination)
    }
    if (!this.bus) {
      this.bus = ctx.createGain()
      this.bus.gain.value = 0.32
      this.bus.connect(this.analyser)
    }
    return ctx
  }

  // Read the output only while a sound is scheduled. Keep animation off React's render path.
  private animate(until: number) {
    this.meterUntil = Math.max(this.meterUntil, until)
    if (this.meterFrame || !this.waveform || !this.analyser || !this.ctx ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const meter = this.analyser
    const ctx = this.ctx
    const bins = new Uint8Array(meter.frequencyBinCount)
    const edges = [60, 245, 370, 540, 820, 3200].map(hz =>
      Math.round(hz * meter.fftSize / ctx.sampleRate))
    const draw = () => {
      if (!this.waveform || ctx.currentTime >= this.meterUntil || ctx.state !== 'running') {
        this.resetMeter()
        return
      }
      meter.getByteFrequencyData(bins)
      Array.from(this.waveform.children).forEach((bar, index) => {
        let peak = 0
        for (let i = edges[index]; i < edges[index + 1]; i++) peak = Math.max(peak, bins[i])
        ;(bar as HTMLElement).style.setProperty('--peak', (peak / 255) ** 2 * 15 + 'px')
      })
      this.meterFrame = requestAnimationFrame(draw)
    }
    this.meterFrame = requestAnimationFrame(draw)
  }

  private resetMeter() {
    cancelAnimationFrame(this.meterFrame)
    this.meterFrame = this.meterUntil = 0
    if (this.waveform) {
      for (const bar of this.waveform.children) (bar as HTMLElement).style.removeProperty('--peak')
    }
  }

  // Browsers may require a tap before the audio clock can run.
  activate() {
    if (!this.enabled || !window.AudioContext) return
    try {
      const ctx = this.connect()
      if (ctx.state !== 'running') void ctx.resume().catch(() => {})
    } catch {}
  }

  enable(value: boolean) {
    this.enabled = value
    try {
      localStorage.setItem(preference, value ? 'on' : 'off')
    } catch {}
    if (value) this.activate()
    else this.stop()
  }

  stop() {
    this.resetMeter()
    cancelAnimationFrame(this.frame)
    this.playing = false
    if (this.bus && this.ctx) {
      const old = this.bus
      old.gain.setTargetAtTime(0, this.ctx.currentTime, 0.008)
      window.setTimeout(() => old.disconnect(), 70)
      this.bus = undefined
    }
  }

  dispose() {
    this.stop()
    void this.ctx?.close().catch(() => {})
    this.ctx = undefined
    this.analyser = undefined
    this.noise = undefined
  }

  private voice(source: AudioScheduledSourceNode, at: number, level: number,
    duration: number, attack = 0.003, filter?: AudioNode) {
    const env = this.ctx!.createGain()
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(level, at + attack)
    env.gain.exponentialRampToValueAtTime(0.0001, at + duration)
    if (filter) source.connect(filter).connect(env)
    else source.connect(env)
    env.connect(this.bus!)
    source.start(at)
    source.stop(at + duration + 0.01)
    this.animate(at + duration + 0.05)
  }

  private tone(hz: number, at: number, level: number, length: number, bend = 1) {
    const osc = this.ctx!.createOscillator()
    osc.frequency.setValueAtTime(hz * bend, at)
    osc.frequency.exponentialRampToValueAtTime(hz, at + 0.03)
    this.voice(osc, at, level, length)
  }

  private brush(at: number, hz: number, level: number, length: number, attack = 0.002) {
    const ctx = this.ctx!
    if (!this.noise) {
      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const samples = this.noise.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    }
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = hz
    this.voice(src, at, level, length, attack, filter)
  }

  private pluck(rating: number, at: number, volume: number, length: number) {
    const hz = pitches[rating - 1]
    if (!hz) return
    this.tone(hz, at, volume, length, 1.04)
    this.tone(hz * 2.01, at, volume * 0.28, length * 0.48)
    this.tone(hz * 4.18, at, volume * 0.09, 0.085)
    this.brush(at, 1350, volume * 0.55, 0.045)
  }

  touch(rating = 0, full = false) {
    if (!this.enabled || this.playing || document.hidden || this.ctx?.state !== 'running') return
    const now = this.connect().currentTime
    if (!full && now - this.lastTick < (rating ? 0.042 : 0.085)) return
    this.lastTick = now
    if (rating) this.pluck(rating, now, full ? 0.29 : 0.15, full ? 0.85 : 0.36)
    else this.brush(now, 980, 0.13, 0.056)
  }

  cue(kind: Cue) {
    if (!this.enabled || this.playing || !this.ctx || document.hidden) return
    if (this.ctx.state !== 'running' && kind !== 'rain') return
    const t = this.connect().currentTime
    switch (kind) {
      case 'rain':
        ;[6, 9, 7, 10, 8].forEach((n, i) =>
          this.tone(pitches[n - 1] * 2, t + [0.08, 0.19, 0.38, 0.61, 0.97][i],
            0.115 - i * 0.018, 0.58, 0.76))
        break
      case 'open':
        this.brush(t, 1850, 0.34, 0.07)
        this.tone(310, t + 0.04, 0.18, 0.095, 1.6)
        break
      case 'photo': this.brush(t, 2600, 0.08, 0.42, 0.065); break
      case 'close': this.brush(t, 1100, 0.15, 0.19, 0.11); break
      case 'save':
        this.pluck(4, t, 0.21, 0.6)
        this.pluck(6, t + 0.125, 0.25, 1.1)
        break
      case 'key': this.tone(530, t, 0.1, 0.048, 1.8); break
      case 'unlock':
        this.brush(t, 1400, 0.28, 0.07)
        this.tone(784, t + 0.066, 0.11, 0.32)
        break
      case 'error': this.tone(155, t, 0.28, 0.19, 1.5); break
    }
  }

  play(notes: { date: string, rating: number }[], highlight: (key: string) => void) {
    if (!notes.length || !this.enabled || !this.ctx) return
    this.stop()
    this.playing = true
    const ctx = this.connect()
    let next = ctx.currentTime
    const started = performance.now()
    let i = 0
    const tick = () => {
      if (ctx.state !== 'running' && performance.now() - started > 1500) {
        this.stop()
        highlight('')
        return
      }
      if (ctx.currentTime >= next && ctx.state === 'running') {
        if (i === notes.length) {
          this.playing = false
          highlight('')
          return
        }
        const note = notes[i++]
        highlight(note.date)
        const downbeat = i % 4 === 1
        this.pluck(note.rating, ctx.currentTime, downbeat ? 0.31 : 0.235, 1.04)
        if (downbeat) this.tone(98, ctx.currentTime, 0.14, 1.3)
        const gap = notes[i] && Date.parse(notes[i].date) - Date.parse(note.date)
        const beat = notes.length < 12 ? 0.52 : 0.28
        next = Math.max(next, ctx.currentTime - 0.03) +
          (!gap ? 1.05 : beat * (gap > 86400000 ? 1.65 : i % 2 ? 1.08 : 0.92))
      }
      this.frame = requestAnimationFrame(tick)
    }
    tick()
  }
}
