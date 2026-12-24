import os
import wave
import numpy as np

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MASTER_AUDIO_WAV = os.path.join(BASE_DIR, "audio_master_90s.wav")

SAMPLE_RATE = 48000
TOTAL_DUR = 90.000
TOTAL_SAMPLES = int(SAMPLE_RATE * TOTAL_DUR)


def synthesize_audio():
    print(f"[AUDIO] Synthesizing 90.000s 48kHz stereo soundtrack + cursor-click SFX...")
    rng = np.random.default_rng(42)
    left = np.zeros(TOTAL_SAMPLES, dtype=np.float32)
    right = np.zeros(TOTAL_SAMPLES, dtype=np.float32)

    def add_sound(snd_l, snd_r, start_sec, gain=1.0):
        idx = int(start_sec * SAMPLE_RATE)
        if idx >= TOTAL_SAMPLES or idx < 0:
            return
        end_idx = min(idx + len(snd_l), TOTAL_SAMPLES)
        n = end_idx - idx
        left[idx:end_idx] += snd_l[:n] * gain
        right[idx:end_idx] += snd_r[:n] * gain

    # Warm ambient tech harmony (Cmaj7 -> G -> Am7 -> Fmaj7, 8s per cycle)
    chords = [
        [261.63, 329.63, 392.00, 493.88],
        [196.00, 246.94, 293.66, 392.00],
        [220.00, 261.63, 329.63, 440.00],
        [174.61, 220.00, 261.63, 349.23],
    ]
    prog_len = 8.0
    chord_len = 2.0
    for cycle in range(int(np.ceil(TOTAL_DUR / prog_len))):
        for c_idx, notes in enumerate(chords):
            c_start = cycle * prog_len + c_idx * chord_len
            if c_start >= TOTAL_DUR:
                break
            cur_dur = min(chord_len, TOTAL_DUR - c_start)
            n_samp = int(cur_dur * SAMPLE_RATE)
            t_c = np.linspace(0, cur_dur, n_samp, False)

            env = np.ones(n_samp, dtype=np.float32)
            att = min(n_samp // 3, int(SAMPLE_RATE * 0.25))
            rel = min(n_samp // 3, int(SAMPLE_RATE * 0.35))
            env[:att] = np.linspace(0, 1, att)
            env[-rel:] = np.linspace(1, 0, rel)

            prog_gain = 0.12 + 0.13 * min(1.0, c_start / 82.0)
            if c_start >= 83.5:
                prog_gain = 0.20 * max(0.0, 1.0 - (c_start - 83.5) / 6.5)

            pad_l = np.zeros(n_samp, dtype=np.float32)
            pad_r = np.zeros(n_samp, dtype=np.float32)
            for n_idx, freq in enumerate(notes):
                s = (
                    np.sin(2 * np.pi * freq * t_c)
                    + np.sin(2 * np.pi * (freq * 2.0) * t_c + 0.4) * 0.22
                    + np.sin(2 * np.pi * (freq * 0.5) * t_c) * 0.28
                )
                pan = (n_idx / max(1, len(notes) - 1)) * 0.4 + 0.3
                pad_l += s * (1.0 - pan)
                pad_r += s * pan
            add_sound(pad_l * env * prog_gain * 0.25, pad_r * env * prog_gain * 0.25, c_start)

    def make_bell(freq, dur=1.6, decay=3.2):
        t = np.linspace(0, dur, int(SAMPLE_RATE * dur), False)
        tone = (
            np.sin(2 * np.pi * freq * t) * 0.6
            + np.sin(2 * np.pi * freq * 2.756 * t) * 0.25
            + np.sin(2 * np.pi * freq * 5.404 * t) * 0.15
        ) * np.exp(-t * decay)
        return (tone * 0.38).astype(np.float32), (tone * 0.38).astype(np.float32)

    def make_whoosh(dur=0.55):
        n = int(SAMPLE_RATE * dur)
        t = np.linspace(0, dur, n, False)
        noise = rng.normal(0, 0.18, n)
        env = np.sin(np.pi * t / dur) ** 2.0
        sweep = np.sin(2 * np.pi * (280 + 380 * t / dur) * t) * 0.28
        snd = ((noise * 0.7 + sweep * 0.3) * env * 0.22).astype(np.float32)
        return snd, np.roll(snd, 96)

    def make_click():
        dur = 0.04
        t = np.linspace(0, dur, int(SAMPLE_RATE * dur), False)
        clk = (np.sin(2 * np.pi * 1750.0 * t) * np.exp(-t * 115.0) * 0.42).astype(np.float32)
        return clk, clk

    # Scene start timestamps across 90.000s timeline
    # 01:0.0(4.5) 02:4.5(6.5) 03:11.0(8.5) 04:19.5(7.5) 05:27.0(8.0) 06:35.0(10.0)
    # 07:45.0(7.5) 08:52.5(9.0) 09:61.5(7.5) 10:69.0(7.5) 11:76.5(7.0) 12:83.5(6.5)
    add_sound(*make_bell(880.0, 2.0, 2.5), 0.35, gain=0.8)

    click_times = [
        4.5 + 0.20 * 6.5,   # Scene 02 user input
        4.5 + 0.56 * 6.5,   # Scene 02 password input
        4.5 + 0.86 * 6.5,   # Scene 02 Sign In click
        11.0 + 0.44 * 8.5,  # Scene 03 Inspect Staff Matrix click
        19.5 + 0.45 * 7.5,  # Scene 04 Action Center switch click
        27.0 + 0.42 * 8.0,  # Scene 05 Contest Analytics tab click
        35.0 + 0.40 * 10.0, # Scene 06 Inspect Code click
        45.0 + 0.42 * 7.5,  # Scene 07 Last 30 Days click
        52.5 + 0.38 * 9.0,  # Scene 08 Student View Eye click
        61.5 + 0.45 * 7.5,  # Scene 09 Compare -> HR switch click
        69.0 + 0.40 * 7.5,  # Scene 10 Generate Preview click
        76.5 + 0.42 * 7.0,  # Scene 11 Ops -> Kiosk click
    ]
    clk_l, clk_r = make_click()
    for ct in click_times:
        add_sound(clk_l, clk_r, ct, gain=1.0)

    whoosh_times = [4.4, 10.9, 19.4, 26.9, 34.9, 44.9, 52.4, 61.4, 68.9, 76.4, 83.4]
    w_l, w_r = make_whoosh()
    for wt in whoosh_times:
        add_sound(w_l, w_r, wt, gain=0.85)

    # Signature reveal chime on Code Similarity modal, Student Radar & Grand Finale
    add_sound(*make_bell(1046.5, 1.4, 3.0), 39.6, gain=0.55)
    add_sound(*make_bell(987.77, 1.4, 3.0), 56.5, gain=0.55)
    add_sound(*make_bell(783.99, 2.2, 2.2), 83.8, gain=0.75)
    add_sound(*make_bell(1046.5, 2.5, 2.0), 84.3, gain=0.70)

    # Soft normalize & fade-out tail
    tail = int(SAMPLE_RATE * 1.5)
    fade_out = np.linspace(1.0, 0.0, tail, dtype=np.float32)
    left[-tail:] *= fade_out
    right[-tail:] *= fade_out

    peak = max(float(np.max(np.abs(left))), float(np.max(np.abs(right))), 1e-6)
    if peak > 0.85:
        scale = 0.85 / peak
        left *= scale
        right *= scale

    interleaved = np.empty(TOTAL_SAMPLES * 2, dtype=np.int16)
    interleaved[0::2] = np.clip(left * 32767.0, -32768, 32767).astype(np.int16)
    interleaved[1::2] = np.clip(right * 32767.0, -32768, 32767).astype(np.int16)

    with wave.open(MASTER_AUDIO_WAV, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(interleaved.tobytes())
    print(f"[AUDIO OK] Saved {MASTER_AUDIO_WAV}")


if __name__ == "__main__":
    synthesize_audio()
