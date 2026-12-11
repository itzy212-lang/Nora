// Runs on the audio thread: turns the microphone into 16 kHz, 16-bit mono pieces of about 50 ms for the speech service,
// and reports how loud it is so the screen can show it is listening.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 16000
    this.pos = 0
    this.buf = []
    this.level = 0
    this.frames = 0
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    let sum = 0
    for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i]
    this.level = Math.max(this.level, Math.sqrt(sum / ch.length))
    // Average each group of samples down to 16 kHz.
    for (let i = 0; i < ch.length; i++) {
      this.pos += 1
      this.acc = (this.acc || 0) + ch[i]
      if (this.pos >= this.ratio) {
        this.buf.push(this.acc / this.pos)
        this.acc = 0
        this.pos -= this.ratio
      }
    }
    if (this.buf.length >= 800) { // 50 ms at 16 kHz
      const out = new Int16Array(this.buf.length)
      for (let i = 0; i < this.buf.length; i++) {
        const s = Math.max(-1, Math.min(1, this.buf[i]))
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff
      }
      this.buf = []
      this.port.postMessage({ pcm: out.buffer, level: this.level }, [out.buffer])
      this.level = 0
    }
    return true
  }
}
registerProcessor('capture', Capture)
