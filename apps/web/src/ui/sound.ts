// The short synthesized sounds of the site (ported from the legacy effects.js). Each cue draws its notes on
// the audio context it is given; nothing here keeps state.

interface VoiceOptions {
  type?: OscillatorType;
  gain?: number;
  slide?: number;
}

function voice(
  audio: AudioContext,
  master: AudioNode,
  frequency: number,
  start: number,
  length: number,
  { type = 'triangle', gain = 0.16, slide }: VoiceOptions = {},
) {
  const oscillator = audio.createOscillator();
  const envelope = audio.createGain();
  const at = audio.currentTime + start;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, at);
  if (slide) oscillator.frequency.exponentialRampToValueAtTime(slide, at + length);
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(gain, at + 0.012);
  envelope.gain.exponentialRampToValueAtTime(0.0008, at + length);
  oscillator.connect(envelope).connect(master);
  oscillator.start(at);
  oscillator.stop(at + length + 0.03);
}

type Cue = (audio: AudioContext, master: AudioNode) => void;

const cue =
  (play: (note: (...args: [number, number, number, VoiceOptions?]) => void) => void): Cue =>
  (audio, master) => {
    play((frequency, start, length, options) => {
      voice(audio, master, frequency, start, length, options);
    });
  };

export const synthCues = {
  tap: cue((v) => {
    v(720, 0, 0.06, { gain: 0.07 });
  }),
  place: cue((v) => {
    v(300, 0, 0.08, { type: 'sine', gain: 0.2, slide: 180 });
    v(900, 0.01, 0.05, { gain: 0.05 });
  }),
  flip: cue((v) => {
    v(520, 0, 0.09, { type: 'square', gain: 0.04, slide: 880 });
  }),
  tick: cue((v) => {
    v(980, 0, 0.05, { type: 'square', gain: 0.045 });
  }),
  turn: cue((v) => {
    v(587, 0, 0.14);
    v(880, 0.11, 0.22);
  }),
  good: cue((v) => {
    v(660, 0, 0.12);
    v(880, 0.09, 0.12);
    v(1320, 0.18, 0.28);
  }),
  bad: cue((v) => {
    v(196, 0, 0.28, { type: 'sawtooth', gain: 0.1, slide: 120 });
    v(147, 0.05, 0.3, { type: 'square', gain: 0.05 });
  }),
  coin: cue((v) => {
    v(1319, 0, 0.08, { type: 'square', gain: 0.06 });
    v(1760, 0.07, 0.26, { type: 'square', gain: 0.06 });
  }),
  reveal: cue((v) => {
    v(392, 0, 0.1);
    v(523, 0.08, 0.1);
    v(659, 0.16, 0.1);
    v(784, 0.24, 0.3);
  }),
  drum: cue((v) => {
    v(130, 0, 0.34, { type: 'sine', gain: 0.34, slide: 46 });
    v(90, 0, 0.2, { gain: 0.2, slide: 40 });
  }),
  win: cue((v) => {
    [523, 659, 784, 1047].forEach((note, index) => {
      v(note, index * 0.13, 0.2, { gain: 0.15 });
    });
    [1047, 1319, 1568].forEach((note) => {
      v(note, 0.56, 0.9, { gain: 0.1 });
    });
  }),
  lose: cue((v) => {
    v(392, 0, 0.22);
    v(330, 0.2, 0.22);
    v(262, 0.4, 0.55, { slide: 196 });
  }),
  out: cue((v) => {
    v(220, 0, 0.5, { type: 'sawtooth', gain: 0.09, slide: 70 });
    v(110, 0.05, 0.7, { type: 'sine', gain: 0.28, slide: 45 });
  }),
} satisfies Record<string, Cue>;
