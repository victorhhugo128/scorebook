import type { Page } from 'playwright-core';

declare global {
  interface Window {
    e2e: {
      /** Name of the error the browser gives when the microphone is asked for. */
      deny: string | null;
      output: string;
      /** Waits for the next count-in and plays the loop, with one note in four wrong if asked. */
      playLoop: (how: 'right' | 'mistakes') => Promise<void>;
      /** Waits for the clicks of the calibration and plays a note with each one. */
      playClicks: () => Promise<void>;
      /** Takes the microphone away, as pulling its cable would. */
      unplug: () => void;
      /** The loudest the app gets for some time, in milliseconds. */
      loudness: (ms: number) => Promise<number>;
      /** How many pieces of sound the page got from the microphones, open or not. */
      captured: number;
    };
  }
}

/**
 * Replaces the sound card: the microphone becomes a player made of code, who hears the clicks of
 * the app and plays what is written `latency` seconds late, as a real card would deliver it.
 */
export async function fakeAudio(page: Page, studyId: string, latency: number): Promise<void> {
  await page.addInitScript(
    ({ studyId, latency }) => {
      const RATE = 48000;
      let ctx: AudioContext;
      let microphone: MediaStreamAudioDestinationNode;
      let clicks: number[] = [];
      /** When the music already heard ends: what sounds before that is not a new count-in. */
      let heardUntil = 0;

      window.AudioContext = class extends AudioContext {
        constructor(options?: AudioContextOptions) {
          super(options);
          ctx = this;
        }
      };
      // Everything the app schedules ahead of time, the first of which is a click
      for (const node of [OscillatorNode, AudioBufferSourceNode]) {
        const start = node.prototype.start as (...args: unknown[]) => void;
        node.prototype.start = function (this: AudioNode, ...args: unknown[]) {
          if (args[0] && !('isPlayer' in this)) clicks.push(args[0] as number);
          return start.apply(this, args);
        } as typeof node.prototype.start;
      }

      // All that sounds goes by here on its way out
      let meter: AnalyserNode | undefined;
      const connect = AudioNode.prototype.connect as (...args: unknown[]) => AudioNode;
      AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
        if (this instanceof DynamicsCompressorNode) {
          meter = this.context.createAnalyser();
          connect.call(this, meter);
        }
        return connect.apply(this, args);
      } as typeof connect;

      window.AudioWorkletNode = class extends AudioWorkletNode {
        constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
          super(...args);
          this.port.addEventListener('message', () => (window.e2e.captured += 1));
        }
      };

      navigator.mediaDevices.getUserMedia = async () => {
        if (window.e2e.deny) throw new DOMException('', window.e2e.deny);
        microphone = ctx.createMediaStreamDestination();
        return microphone.stream;
      };
      navigator.mediaDevices.enumerateDevices = async () =>
        [
          { kind: 'audioinput', deviceId: 'card', label: 'Interface' },
          { kind: 'audiooutput', deviceId: 'default', label: window.e2e.output },
        ] as MediaDeviceInfo[];

      const firstClick = async () => {
        clicks = [];
        for (;;) {
          const next = clicks.filter((time) => time >= heardUntil);
          if (next.length > 0) return Math.min(...next);
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      };
      // Vitest would rewrite a plain `import()`, and this one runs in the page
      const load = new Function('path', 'return import(path)') as (path: string) => Promise<any>;
      /** Plays notes whose times count from `origin`. */
      const play = async (notes: Array<{ time: number; midi: number | null }>, origin: number) => {
        const { simulateBass } = await load('/src/assessment/bass-simulator.ts');
        // The sound begins a little before the first note
        const begin = notes[0].time - 0.3;
        const seconds = notes[notes.length - 1].time - begin + 0.6;
        const sound: Float32Array<ArrayBuffer> = simulateBass(
          notes.map((n) => ({ ...n, time: n.time - begin })),
          RATE,
          seconds,
        );
        const buffer = ctx.createBuffer(1, sound.length, RATE);
        buffer.copyToChannel(sound, 0);
        const source = Object.assign(ctx.createBufferSource(), { isPlayer: true, buffer });
        source.connect(microphone);
        const at = origin + begin + latency;
        if (at < ctx.currentTime) throw new Error('The computer is too slow for this test');
        source.start(at);
      };

      window.e2e = {
        deny: null,
        output: 'Fones',
        unplug: () => {
          // The music stops with it
          heardUntil = 0;
          microphone.stream.getAudioTracks()[0].dispatchEvent(new Event('ended'));
        },
        loudness: async (ms) => {
          const samples = new Float32Array(meter!.fftSize);
          let peak = 0;
          for (const end = performance.now() + ms; performance.now() < end; ) {
            meter!.getFloatTimeDomainData(samples);
            peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), peak);
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          return peak;
        },
        captured: 0,
        playClicks: async () => {
          const start = await firstClick();
          const beat = 60 / 90;
          heardUntil = start + 15.5 * beat;
          await play(
            Array.from({ length: 12 }, (_, i) => ({ time: (i + 4) * beat, midi: 33 })),
            start,
          );
        },
        playLoop: async (how) => {
          const start = await firstClick();
          const [scoreNotes, { studies }] = await Promise.all([
            load('/src/assessment/score-notes.ts'),
            fetch('/api/studies').then((response) => response.json()),
          ]);
          const doc = studies.find((s: { id: string }) => s.id === studyId).validation.document;
          // Without the fields, it is the whole music
          const field = (label: string, whole: number) =>
            Number(
              document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)?.value ?? whole,
            );
          const from = field('Compasso inicial do loop', 0);
          const to = field('Compasso final do loop', doc.measures.length - 1);
          const secPerQuarter =
            60 / Number(document.querySelector<HTMLInputElement>('#transport-bpm')!.value);
          const measure = doc.time.quarterBeats * secPerQuarter;
          heardUntil = start + (to - from + 2) * measure - 0.05;
          const played = Array.from({ length: to - from + 1 }, (_, i) => ({
            measureIndex: from + i,
            startTime: (i + 1) * measure,
            secPerQuarter,
          }));
          const notes: Array<{ time: number; midis: number[] }> = scoreNotes.expectedNotes(
            scoreNotes.scoreNotes(doc),
            played,
          );
          await play(
            notes.map(({ time, midis }, i) => ({
              time,
              midi: midis[0] + (how === 'mistakes' && i % 4 === 1 ? 1 : 0),
            })),
            start,
          );
        },
      };
    },
    { studyId, latency },
  );
}
