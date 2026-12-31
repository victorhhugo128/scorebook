/* Runs in the audio thread: only gathers what comes in, for the page to listen to. */

const SIZE = 1024;

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(SIZE);
    this.filled = 0;
    this.time = 0;
    this.isOpen = true;
    // The page only writes to say that it is done
    this.port.onmessage = () => {
      this.isOpen = false;
      this.port.close();
    };
  }

  process([channels]) {
    if (!this.isOpen) return false;
    if (this.filled === 0) this.time = currentTime;
    const length = channels[0]?.length ?? 128;
    // An instrument plugged in one side of a stereo interface only comes in that channel
    for (let i = 0; i < length; i++) {
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      this.samples[this.filled + i] = sum;
    }
    this.filled += length;
    if (this.filled >= SIZE) {
      this.port.postMessage({ samples: this.samples, time: this.time }, [this.samples.buffer]);
      this.samples = new Float32Array(SIZE);
      this.filled = 0;
    }
    // It is kept running, even with nothing connected to it, until this is false
    return true;
  }
}

registerProcessor('epart-capture', Capture);
