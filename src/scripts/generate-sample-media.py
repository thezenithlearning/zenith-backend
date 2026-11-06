"""Generate original sample papers and silent, captioned lesson videos.

Run from the repository root after installing reportlab, Pillow and imageio-ffmpeg.
The committed media files allow seed:content to run without Python.
"""
import json
from pathlib import Path
import subprocess
import sys
import textwrap

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".dist" / "seed-deps"))
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
import imageio_ffmpeg

topics = json.loads((ROOT / "backend/src/scripts/fixtures/sample-content.json").read_text())
out = ROOT / "frontend/public/sample-content"
out.mkdir(parents=True, exist_ok=True)
work = ROOT / ".dist/sample-media"
work.mkdir(parents=True, exist_ok=True)
font_path = "C:/Windows/Fonts/arial.ttf"
bold_path = "C:/Windows/Fonts/arialbd.ttf"

for topic in topics:
    key = topic["key"]
    pdf = canvas.Canvas(str(out / (key + "-practice.pdf")), pagesize=(595, 842))
    pdf.setTitle(topic["category"] + " - Sample Practice Paper")
    for answers in (False, True):
        pdf.setFillColor(HexColor("#0c1d4a"))
        pdf.rect(0, 736, 595, 106, fill=1, stroke=0)
        pdf.setFillColor(HexColor("#e8b53a"))
        pdf.setFont("Helvetica-Bold", 11)
        pdf.drawString(40, 807, "ZENITH LEARNING / SAMPLE MATERIAL")
        pdf.setFillColor(HexColor("#ffffff"))
        pdf.setFont("Helvetica-Bold", 21)
        pdf.drawString(40, 775, topic["category"] + (" - Answer Guide" if answers else " - Practice Paper"))
        pdf.setFillColor(HexColor("#4b5b7b"))
        pdf.setFont("Helvetica", 10)
        pdf.drawString(40, 712, "Original sample questions. Not an official previous-year exam paper.")
        y = 680
        for i, (question, options, correct, explanation) in enumerate(topic["questions"]):
            pdf.setFillColor(HexColor("#0c1d4a"))
            pdf.setFont("Helvetica-Bold", 11)
            for line in textwrap.wrap(str(i + 1) + ". " + question, 78):
                pdf.drawString(40, y, line)
                y -= 16
            pdf.setFont("Helvetica", 10)
            content = [f"Answer: {chr(65 + correct)}. {options[correct]}", explanation] if answers else [f"{chr(65+j)}. {option}" for j, option in enumerate(options)]
            for item in content:
                for line in textwrap.wrap(item, 90):
                    pdf.drawString(55, y, line)
                    y -= 15
            y -= 18
        pdf.setFont("Helvetica", 9)
        pdf.drawString(40, 35, "Practice thoughtfully. Check your working. Review the answer guide.")
        pdf.showPage()
    pdf.save()
    for i, lesson in enumerate(topic["lessons"]):
        slide = Image.new("RGB", (1280, 720), "#0c1d4a")
        draw = ImageDraw.Draw(slide)
        draw.rounded_rectangle((70, 55, 1180, 65), radius=5, fill="#e8b53a")
        draw.text((70, 100), "ZENITH LEARNING  /  SAMPLE MINI LESSON", font=ImageFont.truetype(bold_path, 22), fill="#e8b53a")
        draw.text((70, 175), topic["category"], font=ImageFont.truetype(bold_path, 60), fill="white")
        for n, line in enumerate(textwrap.wrap(lesson, 53)):
            draw.text((70, 285 + n*52), line, font=ImageFont.truetype(font_path, 37), fill="#eaf0ff")
        draw.text((70, 640), f"READ & LEARN  /  {i+1} OF 3  /  NO AUDIO", font=ImageFont.truetype(bold_path, 21), fill="#e8b53a")
        slide.save(work / f"{key}-{i}.png")
        if i == 0:
            slide.save(out / f"{key}-poster.png")
    # One frame per eight seconds, encoded at 24 fps for broad browser playback.
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-framerate", "1/8",
        "-i", str(work / f"{key}-%d.png"), "-c:v", "libx264", "-r", "24", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", str(out / f"{key}-demo.mp4")], check=True)
    print(f"Created {key}: 2-page paper, poster and 24-second video")
