"""Listens to a recording of a single bass and prints the notes it hears, as JSON.

Two independent listeners are compared: pYIN follows one pitch at a time, and Basic Pitch hears
several, including the wrong octaves. What to write on the staff is decided elsewhere, by
packages/core/src/importers/recording.ts.

    python transcribe.py take.wav > notes.json
    python transcribe.py --prepare    (once, after installing)
"""

import contextlib
import io
import json
import sys
import warnings
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

warnings.filterwarnings("ignore")

RATE = 22050
HOP = 128
STEP = HOP / RATE
PITCH_RATE = 11025
PITCH_HOP = 128
PITCH_STEP = PITCH_HOP / PITCH_RATE
LOWEST_HZ, HIGHEST_HZ = 29, 420
# Below this the string is only ringing or being damped
SILENCE_DB = -38
# The lowest string a bass has here is a B0
LOWEST_MIDI = 23
# How much louder the even harmonics are, in dB, when the note is the octave above
OCTAVE_DB = 9
# A slide is heard on the frets it passes over for at least this many instants of pYIN
GLIDE_FRAMES = 2
# Longest way from one pitch to the next, in seconds: a slide takes its time, a hammer-on does not
JUMP_GAP = 0.2
GLIDE_GAP = 0.45
# Two notes struck together, to Basic Pitch: how strong the weaker one is, by itself and next to
# the other, how much of the note it lasts and how far apart they begin, in seconds. Other strings
# ring along with the one that is played, and that must not count
PAIR_STRENGTH = 0.6
PAIR_BALANCE = 0.85
PAIR_SHARE = 0.7
PAIR_GAP = 0.06
# Closer than this, in half steps, it is the same note heard twice; farther, no hand gets there
PAIR_REACH = range(3, 22)
# The harmonics of the lower note sound like notes above it
HARMONICS = (12, 19)


def track_pitch(samples):
    import librosa

    pitch, _, _ = librosa.pyin(
        samples,
        fmin=LOWEST_HZ,
        fmax=HIGHEST_HZ,
        sr=PITCH_RATE,
        frame_length=1024,
        hop_length=PITCH_HOP,
    )
    return pitch[: len(samples) // PITCH_HOP]


def compile_tracker():
    """Compiles pYIN, which takes long only the first time.

    It must be done before other processes start: compiling at once, they damage the cache they
    share, and pYIN then hangs or crashes for good.
    """
    import numpy as np

    track_pitch(np.zeros(PITCH_HOP * 40, dtype="float32"))


def hear_basic_pitch(path):
    # Its library prints to stdout, which belongs to the JSON
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        import basic_pitch
        from basic_pitch.inference import predict

        model = Path(basic_pitch.__file__).parent / "saved_models/icassp_2022/nmp.onnx"
        _, _, events = predict(
            path,
            str(model),
            minimum_frequency=LOWEST_HZ,
            maximum_frequency=HIGHEST_HZ,
            minimum_note_length=60,
        )
    return sorted((float(a), float(b), int(p), float(v)) for a, b, p, v, _ in events)


def most_common(values):
    import numpy as np

    if len(values) == 0:
        return None
    notes, counts = np.unique(np.round(values).astype(int), return_counts=True)
    return int(notes[counts.argmax()])


def evenness(samples, rate, start, end, note):
    """How much louder the even harmonics of a note are than its odd ones, in dB.

    The even ones are all that the octave above has, so that is what is sounding when the others
    are nearly gone.
    """
    import numpy as np

    part = samples[int((start + 0.02) * rate) : int(min(end, start + 0.17) * rate)]
    if len(part) < 0.04 * rate:
        return 0.0
    window = np.hanning(len(part))
    base = 440 * 2 ** ((note - 69) / 12)
    clock = np.arange(len(part)) / rate

    def loudness(harmonic):
        # The string may be a little out of tune
        waves = [
            np.exp(-2j * np.pi * base * harmonic * bend * clock) for bend in (0.985, 1, 1.015)
        ]
        return max(abs(np.sum(part * window * wave)) for wave in waves) ** 2 + 1e-12

    even, odd = (sum(loudness(h) for h in harmonics) for harmonics in ((2, 4, 6), (1, 3, 5)))
    return float(10 * np.log10(even / odd))


def glided(pitches, before, after):
    """Whether the pitch passed over the half steps between two notes, instead of jumping."""
    import numpy as np

    low, high = sorted((before, after))
    between = np.round(pitches[np.isfinite(pitches)])
    between = between[(between > low) & (between < high)]
    # Next to each other there is nothing in between to tell them apart
    return bool(
        len(between) >= GLIDE_FRAMES and len(np.unique(between)) >= (high - low - 1) / 2
    )


def struck_together(events, start, end):
    """The lower and the higher of two notes played at once, or None."""
    strong = {}
    for a, b, note, strength in events:
        share = (min(b, end) - max(a, start)) / (end - start)
        if abs(a - start) < PAIR_GAP and share >= PAIR_SHARE and strength >= PAIR_STRENGTH:
            strong[note] = max(strength, strong.get(note, 0))
    if len(strong) < 2:
        return None
    low, high = sorted(sorted(strong, key=strong.get)[-2:])
    balanced = min(strong[low], strong[high]) >= PAIR_BALANCE * max(strong[low], strong[high])
    if not balanced or high - low not in PAIR_REACH or high - low in HARMONICS:
        return None
    return low, high


def listen(path):
    import librosa
    import numpy as np
    import soundfile as sf

    samples, rate = sf.read(path, dtype="float32", always_2d=True)
    samples = samples.mean(axis=1)
    duration = len(samples) / rate
    peak = float(np.abs(samples).max()) if len(samples) else 0.0
    if duration < 1 or peak < 1e-3:
        return {"duration": duration, "notes": []}
    # The thresholds below were set on a take that peaks at -4 dBFS
    samples = samples * (0.63 / peak)
    y = librosa.resample(samples, orig_sr=rate, target_sr=RATE)
    y_pitch = librosa.resample(samples, orig_sr=rate, target_sr=PITCH_RATE)

    size = PITCH_HOP * 2048
    chunks = [y_pitch[i : i + size] for i in range(0, len(y_pitch), size)]
    compile_tracker()
    with ProcessPoolExecutor(4) as pool:
        polyphonic = pool.submit(hear_basic_pitch, path)
        pitch = np.concatenate(list(pool.map(track_pitch, chunks)))
        events = polyphonic.result()
    midi = librosa.hz_to_midi(pitch)
    times = np.arange(len(midi)) * PITCH_STEP

    # Attacks
    spectrum = librosa.feature.melspectrogram(
        y=y, sr=RATE, n_fft=1024, hop_length=HOP, n_mels=80, fmax=8000
    )
    novelty = librosa.onset.onset_strength(
        S=librosa.power_to_db(spectrum, top_db=70), sr=RATE, hop_length=HOP, lag=3, max_size=3
    )
    attacks = librosa.onset.onset_detect(
        onset_envelope=novelty,
        sr=RATE,
        hop_length=HOP,
        units="time",
        delta=0.08,
        wait=int(0.06 / STEP),
    )
    level = librosa.amplitude_to_db(
        librosa.feature.rms(y=y, frame_length=1024, hop_length=HOP)[0], ref=1.0, top_db=None
    )
    # A plucked string is bright for an instant, and nothing else brings that back
    bands = librosa.mel_frequencies(n_mels=80, fmax=8000)
    bright = 10 * np.log10(spectrum[bands > 600].sum(axis=0) + 1e-9)
    level_times = np.arange(len(level)) * STEP

    fall = int(0.05 / STEP)
    damped = np.zeros(len(level), dtype=bool)
    damped[fall:] = level[fall:] - level[:-fall] < -12

    def around(track, time):
        before = track[(level_times >= time - 0.07) & (level_times < time - 0.015)]
        after = track[(level_times >= time - 0.005) & (level_times < time + 0.06)]
        if len(before) == 0 or len(after) == 0:
            return 60.0
        return float(after.max() - before.mean())

    starts = [(float(t), "attack") for t in attacks]
    slid = set()

    # Changes of pitch without an attack: hammer-ons, slides and soft notes
    rounded = np.round(midi)
    runs, i = [], 0
    while i < len(rounded):
        j = i
        while j < len(rounded) and rounded[j] == rounded[i]:
            j += 1
        if np.isfinite(rounded[i]) and (j - i) * PITCH_STEP >= 0.07:
            runs.append((times[i], rounded[i], times[j - 1]))
        i = max(j, i + 1)
    for (_, note, end), (start, next_note, _) in zip(runs, runs[1:]):
        changed = note != next_note and abs(note - next_note) != 12
        if not changed or start - end >= GLIDE_GAP:
            continue
        slides = glided(midi[(times > end) & (times < start)], note, next_note)
        if (slides or start - end < JUMP_GAP) and (
            len(attacks) == 0 or np.abs(attacks - start).min() > 0.07
        ):
            starts.append((float(start), "legato"))
            if slides:
                slid.add(float(start))
    for start, end, note, _ in events:
        heard = midi[(times >= start + 0.03) & (times < start + 0.12)]
        heard = heard[np.isfinite(heard)]
        if (
            len(heard) > 3
            and abs(np.median(heard) - note) < 0.5
            and end - start > 0.08
            and min((abs(t - start) for t, _ in starts), default=1) > 0.09
        ):
            starts.append((start, "soft"))
    starts.sort()

    notes = []
    for index, (start, kind) in enumerate(starts):
        limit = starts[index + 1][0] if index + 1 < len(starts) else duration
        window = (level_times >= start + 0.01) & (level_times < limit)
        if window.sum() < 3 or level[window].max() < SILENCE_DB:
            continue
        # A note lasts until it dies out or a hand damps it, however much it has faded meanwhile
        quiet = np.flatnonzero((level[window] < SILENCE_DB - 4) | damped[window])
        end = limit
        if len(quiet) and quiet[0] * STEP > 0.04:
            end = start + 0.01 + quiet[0] * STEP

        heard = midi[(times >= start + 0.025) & (times < min(end, start + 0.4))]
        voiced = heard[np.isfinite(heard)]
        single = most_common(voiced) if len(voiced) > max(2, 0.4 * len(heard)) else None
        pair = struck_together(events, start, end)
        if pair and single == pair[1]:
            # The lower one is then an open string, ringing along with what is played
            pair = None
        if pair:
            # Together they repeat at a pitch below both, which is what pYIN may follow
            single = pair[0]
        weights = {}
        for a, b, note, strength in events:
            overlap = min(b, end) - max(a, start)
            if overlap > 0.03:
                weights[note] = weights.get(note, 0) + overlap * strength
        # The octaves above are often heard too, so the lowest of the strong ones wins
        several = (
            min(n for n, w in weights.items() if w >= 0.35 * max(weights.values()))
            if weights
            else None
        )
        if single is None or single < LOWEST_MIDI:
            continue
        agreed = single == several and not pair
        # What only one of them hears down there, or for an instant, is a string being damped
        if not agreed and not pair and (single < 33 or end - start < 0.09):
            continue
        # While the low octave still rings, pYIN goes on following it under the new note
        above = weights.get(single + 12, 0)
        if (
            not pair
            and above > 0
            and above >= 0.9 * max(weights.values())
            and evenness(samples, rate, start, end, single) > OCTAVE_DB
        ):
            single += 12
            # Only the ear can be sure
            agreed = False
        notes.append(
            {
                "start": round(start, 4),
                "end": round(float(end), 4),
                "midi": single,
                "agreed": agreed,
                "kind": kind,
                "rise": round(around(level, start), 1),
                "brightness": round(around(bright, start), 1),
                **({"glided": start in slid} if kind == "legato" else {}),
                **({"second": pair[1]} if pair else {}),
            }
        )
    return {"duration": round(duration, 3), "notes": notes}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python transcribe.py take.wav | --prepare")
    if sys.argv[1] == "--prepare":
        compile_tracker()
    else:
        print(json.dumps(listen(sys.argv[1])))
