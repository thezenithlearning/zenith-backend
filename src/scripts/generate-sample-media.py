"""Generate original sample practice papers (PDF).

Run from the repository root after installing reportlab.
The committed media files allow seed:content to run without Python.
"""
import json
from pathlib import Path
import sys
import textwrap

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".dist" / "seed-deps"))
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor

topics = json.loads((ROOT / "backend/src/scripts/fixtures/sample-content.json").read_text())
out = ROOT / "frontend/public/sample-content"
out.mkdir(parents=True, exist_ok=True)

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
    print(f"Created {key}: 2-page paper")
