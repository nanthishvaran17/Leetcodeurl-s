import os
import subprocess

FFMPEG = r"C:\Users\Nanth\AppData\Roaming\Python\Python314\site-packages\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SEG_DIR = os.path.join(BASE_DIR, "segments")
ROOT_OUT = os.path.abspath(os.path.join(BASE_DIR, "..", "..", "..", "output"))
os.makedirs(ROOT_OUT, exist_ok=True)

SEGMENTS = [
    "scene_01_intro.mp4",
    "scene_02_login.mp4",
    "scene_03_dashboard.mp4",
    "scene_04_governance.mp4",
    "scene_05_faculty_action.mp4",
    "scene_06_contests.mp4",
    "scene_07_code_similarity.mp4",
    "scene_08_growth.mp4",
    "scene_09_student_profile.mp4",
    "scene_10_compare_arena.mp4",
    "scene_11_hr_portal.mp4",
    "scene_12_reports.mp4",
    "scene_13_ops_kiosk.mp4",
    "scene_14_finale.mp4",
]


def main():
    concat_txt = os.path.join(SEG_DIR, "concat_list.txt")
    with open(concat_txt, "w", encoding="utf-8") as f:
        for s in SEGMENTS:
            seg_path = os.path.join(SEG_DIR, s)
            if not os.path.exists(seg_path):
                raise FileNotFoundError(f"Missing segment: {seg_path}")
            f.write(f"file '{s}'\n")

    concat_mp4 = os.path.join(BASE_DIR, "video_concat_120s.mp4")
    subprocess.run(
        [FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", concat_txt, "-c", "copy", concat_mp4],
        check=True,
    )

    audio_wav = os.path.join(BASE_DIR, "audio_master_120s.wav")
    final_mp4 = os.path.join(ROOT_OUT, "nandha_leetcode_intelligence_v494_2min_master.mp4")
    subprocess.run(
        [
            FFMPEG,
            "-y",
            "-i",
            concat_mp4,
            "-i",
            audio_wav,
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "320k",
            "-ar",
            "48000",
            "-movflags",
            "+faststart",
            "-shortest",
            final_mp4,
        ],
        check=True,
    )

    probe = subprocess.run([FFMPEG, "-i", final_mp4], stderr=subprocess.PIPE, text=True)
    for line in probe.stderr.splitlines():
        if "Duration:" in line or "Stream #0" in line:
            print("  " + line.strip())
    mb = os.path.getsize(final_mp4) / (1024 * 1024)
    print(f"[MASTER COMPLETE] {final_mp4} ({mb:.2f} MB)")


if __name__ == "__main__":
    main()

