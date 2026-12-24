import os
import wave
import numpy as np

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MASTER_AUDIO_WAV = os.path.join(BASE_DIR, "audio_master_120s.wav")

SAMPLE_RATE = 48000
TOTAL_DUR = 120.000
TOTAL_SAMPLES = int(SAMPLE_RATE * TOTAL_DUR)


def synthesize_audio():
    print("[AUDIO] Synthesizing 120.000s 48kHz stereo soundtrack + cursor-click SFX...")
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

            prog_gain = 0.12 + 0.13 * min(1.0, c_start / 112.0)
            if c_start >= 113.0:
                prog_gain = 0.20 * max(0.0, 1.0 - (c_start - 113.0) / 7.0)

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

    # 14-Scene exact starts:
    # 01:0.0(5.0) 02:5.0(7.5) 03:12.5(9.0) 04:21.5(9.0) 05:30.5(8.0) 06:38.5(9.5) 07:48.0(11.5)
    # 08:59.5(7.5) 09:67.0(11.0) 10:78.0(8.0) 11:86.0(8.5) 12:94.5(9.5) 13:104.0(9.0) 14:113.0(7.0)
    add_sound(*make_bell(880.0, 2.0, 2.5), 0.35, gain=0.8)

    # Single crisp click matched millisecond-accurately to each scene's clickAt
    click_times = [
        5.0 + 0.18 * 7.5,     # Scene 02 user input
        5.0 + 0.54 * 7.5,     # Scene 02 password input
        5.0 + 0.84 * 7.5,     # Scene 02 Sign In click
        12.5 + 0.80 * 9.0,    # Scene 03 Launch Growth Engine click
        21.5 + 0.38 * 9.0,    # Scene 04 Faculty Mentors click
        30.5 + 0.40 * 8.0,    # Scene 05 Take Action click
        38.5 + 0.38 * 9.5,    # Scene 06 Force Live Re-Sync click
        48.0 + 0.36 * 11.5,   # Scene 07 View Code click
        59.5 + 0.44 * 7.5,    # Scene 08 Timeline click
        67.0 + 0.36 * 11.0,   # Scene 09 Student Eye View click
        86.0 + 0.38 * 8.5,    # Scene 11 Find Candidates click
        94.5 + 0.38 * 9.5,    # Scene 12 Generate Preview click
    ]
    clk_l, clk_r = make_click()
    for ct in click_times:
        add_sound(clk_l, clk_r, ct, gain=1.0)

    whoosh_times = [4.9, 12.4, 21.4, 30.4, 38.4, 47.9, 59.4, 66.9, 77.9, 85.9, 94.4, 103.9, 112.9]
    w_l, w_r = make_whoosh()
    for wt in whoosh_times:
        add_sound(w_l, w_r, wt, gain=0.85)

    # Signature reveal chimes on Code Comparison modal, Student 360 Radar, and Finale
    add_sound(*make_bell(1046.5, 1.4, 3.0), 53.1, gain=0.55)
    add_sound(*make_bell(987.77, 1.4, 3.0), 71.9, gain=0.55)
    add_sound(*make_bell(783.99, 2.2, 2.2), 113.4, gain=0.75)
    add_sound(*make_bell(1046.5, 2.5, 2.0), 114.1, gain=0.70)

    tail = int(SAMPLE_RATE * 1.6)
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

