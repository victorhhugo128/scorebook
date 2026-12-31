import workletUrl from './capture-worklet.js?url';

export interface AudioInput {
  deviceId: string;
  /** What its delay is kept under; see `inputKey`. */
  key: string;
  /** What the browser thinks sound takes to go out and come back, in seconds. */
  readonly estimatedDelay: number;
  close: () => void;
}

export interface InputDevice {
  id: string;
  label: string;
}

export interface AudioDevices {
  inputs: InputDevice[];
  /** Name of the output the app plays through; empty in browsers that do not tell. */
  output: string;
}

/** The names are only known after the player allows the microphone. */
export async function listDevices(): Promise<AudioDevices> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const outputs = devices.filter(({ kind }) => kind === 'audiooutput');
  return {
    inputs: devices
      .filter(({ kind, deviceId }) => kind === 'audioinput' && deviceId !== '')
      .map(({ deviceId, label }, i) => ({ id: deviceId, label: label || `Entrada ${i + 1}` })),
    output: outputs.find(({ deviceId }) => deviceId === 'default')?.label ?? '',
  };
}

/** Ids of whatever input the system has chosen, which may be another one tomorrow. */
const SYSTEM_CHOICES = ['default', 'communications'];

/** Tells an input from the others, by its name when the id does not. */
export const inputKey = (deviceId: string, label: string): string =>
  SYSTEM_CHOICES.includes(deviceId) && label ? `${deviceId}:${label}` : deviceId;

const loaded = new WeakSet<BaseAudioContext>();

/** Opens an input and hands over what it hears, with the time of the context it was heard at. */
export async function openInput(
  ctx: AudioContext,
  deviceId: string | null,
  onSamples: (samples: Float32Array, time: number) => void,
  onLost: () => void,
): Promise<AudioInput> {
  if (!navigator.mediaDevices?.getUserMedia || !ctx.audioWorklet) {
    throw new DOMException('', 'NotSupportedError');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      // Made for speech: they would eat the bass and delay the attacks
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  const [track] = stream.getAudioTracks();
  const stopTracks = () => stream.getTracks().forEach((t) => t.stop());
  try {
    if (!loaded.has(ctx)) {
      await ctx.audioWorklet.addModule(workletUrl);
      loaded.add(ctx);
    }
    const source = ctx.createMediaStreamSource(stream);
    const capture = new AudioWorkletNode(ctx, 'epart-capture', { numberOfOutputs: 1 });
    capture.port.onmessage = ({ data }: MessageEvent<{ samples: Float32Array; time: number }>) =>
      onSamples(data.samples, data.time);
    source.connect(capture);
    // It gives out only silence, but a node that leads nowhere may never run
    capture.connect(ctx.destination);
    track.addEventListener('ended', onLost);

    const settings = track.getSettings() as MediaTrackSettings & { latency?: number };
    const openedId = settings.deviceId ?? deviceId ?? '';
    return {
      deviceId: openedId,
      key: inputKey(openedId, track.label),
      // Read each time: it changes with the output
      get estimatedDelay() {
        return (ctx.baseLatency || 0) + (ctx.outputLatency || 0.02) + (settings.latency ?? 0.01);
      },
      close: () => {
        track.removeEventListener('ended', onLost);
        capture.port.onmessage = null;
        capture.port.postMessage('close');
        source.disconnect();
        capture.disconnect();
        stopTracks();
      },
    };
  } catch (error) {
    stopTracks();
    throw error;
  }
}

/** What to tell the player when an input cannot be opened. */
export function inputErrorMessage(error: unknown): string {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
      return 'O navegador bloqueou o microfone. Libere o acesso no ícone ao lado do endereço e tente de novo.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Nenhuma entrada de áudio encontrada. Confira se a interface está ligada e tente de novo.';
    case 'NotReadableError':
      return 'Outro programa está usando esta entrada de áudio. Feche-o e tente de novo.';
    case 'NotSupportedError':
      return 'Este navegador não consegue ouvir o instrumento. Use o Chrome ou o Edge no endereço localhost.';
    default:
      return 'Não foi possível abrir a entrada de áudio. Escolha outra ou tente de novo.';
  }
}
