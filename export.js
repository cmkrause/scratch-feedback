import { fmt, isComplete } from "./core.js?v=1.7.1";
import { buildResults, RESULTS_ATTACHMENT_NAME } from "./results.js?v=1.7.1";

let fontPromise;
async function fontBytes() {
  fontPromise ??= fetch("assets/fonts/atkinson-next-regular.ttf")
    .then((r) => {
      if (!r.ok) throw Error("Report font unavailable.");
      return r.arrayBuffer();
    })
    .then((bytes) => new Uint8Array(bytes))
    .catch((error) => {
      fontPromise = undefined;
      throw error;
    });
  return fontPromise;
}
function base64(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

// PDF text and the embedded file both come exclusively from this results snapshot.
export async function createResultsPdf(results, { jsPDF, PDFDocument, font, description = "" }) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.addFileToVFS("Atkinson.ttf", base64(font));
  doc.addFont("Atkinson.ttf", "Atkinson", "normal");
  doc.setFont("Atkinson");
  let y = 15;
  const margin = 14,
    width = 182,
    bottom = 280;
  function newPage() {
    doc.addPage();
    y = 15;
    doc.setFontSize(10);
    doc.setTextColor(90);
    doc.text("Scratch Feedback", margin, y);
    y += 6;
  }
  function boldText(value, x, baseline, size) {
    doc.saveGraphicsState();
    // Give the embedded regular font a bold appearance with a thin stroke.
    doc.setDrawColor(25);
    doc.setLineWidth(size * 0.013);
    doc.text(value, x, baseline, { renderingMode: "fillThenStroke" });
    doc.restoreGraphicsState();
  }
  function text(value, size, color = 25, { bold = false, align = "left" } = {}) {
    doc.setFontSize(size);
    doc.setTextColor(color);
    const lines = doc.splitTextToSize(String(value), width);
    for (const line of lines) {
      if (y + size * 0.45 > bottom) {
        newPage();
        doc.setFontSize(size);
        doc.setTextColor(color);
      }
      if (bold) {
        boldText(line, margin, y, size);
      } else {
        doc.text(line, align === "right" ? margin + width : margin, y, { align });
      }
      y += size * 0.4 + 0.5;
    }
    y += 1;
  }
  text(results.activity.title, 17, 25, { bold: true });
  if (description) text(description, 10, 70);
  text(
    `Final Score ${fmt(results.summary.pointsEarned)} / ${fmt(results.summary.pointsPossible)}`,
    13,
    25,
    { align: "right" },
  );
  y += 2;
  const maxPoints = fmt(results.activity.pointsByAttempt[0]);
  const scores = results.questions.map((row) => `${fmt(row.pointsEarned)} / ${maxPoints}`);
  doc.setFontSize(10);
  const scoreWidth = Math.max(...scores.map((score) => doc.getTextWidth(score)));
  const attemptOffset = 23;
  const attemptWidth = width - attemptOffset - scoreWidth - 5;
  for (const [index, row] of results.questions.entries()) {
    const lineHeight = 4.2;
    doc.setFontSize(10);
    const attemptLines = [[]];
    let used = 0;
    row.attempts.forEach((choice, index) => {
      const correct = index === row.attempts.length - 1;
      const arrow = !correct;
      const choiceWidth = doc.getTextWidth(choice);
      const itemWidth = choiceWidth + 4 + (arrow ? 6 : 0);
      if (used + itemWidth > attemptWidth) {
        attemptLines.push([]);
        used = 0;
      }
      attemptLines.at(-1).push({ choice, correct, arrow, choiceWidth, offset: used });
      used += itemWidth;
    });
    const height = attemptLines.length * lineHeight + 2;
    if (y + height > bottom) newPage();
    if (index === 0) {
      doc.setDrawColor(215);
      doc.line(margin, y - 3.8, margin + width, y - 3.8);
    }
    doc.setFontSize(10);
    doc.setTextColor(25);
    boldText(`Q${row.number}`, margin, y, 10);
    doc.text(scores[index], margin + width, y, { align: "right" });
    // Draw the marks and arrows because the embedded report font lacks those glyphs.
    attemptLines.forEach((line, i) => {
      const baseline = y + i * lineHeight;
      for (const item of line) {
        const x = margin + attemptOffset + item.offset;
        const mark = x + item.choiceWidth + 0.7;
        const color = item.correct ? "#195c91" : "#974500";
        doc.setTextColor(color);
        doc.setDrawColor(color);
        doc.text(item.choice, x, baseline);
        if (item.correct) {
          doc.line(mark, baseline - 0.9, mark + 0.7, baseline - 0.2);
          doc.line(mark + 0.7, baseline - 0.2, mark + 2, baseline - 1.8);
        } else {
          doc.line(mark, baseline - 1.7, mark + 1.5, baseline - 0.2);
          doc.line(mark, baseline - 0.2, mark + 1.5, baseline - 1.7);
        }
        if (item.arrow) {
          const tip = mark + 6.5;
          const middle = baseline - 0.95;
          doc.setDrawColor(50);
          doc.line(mark + 3.3, middle, tip, middle);
          doc.line(tip - 0.8, middle - 0.7, tip, middle);
          doc.line(tip - 0.8, middle + 0.7, tip, middle);
        }
      }
    });
    doc.setDrawColor(215);
    doc.line(margin, y + height - 4, margin + width, y + height - 4);
    y += height;
  }
  const date = new Date(results.generatedAt);
  const timestamp = date.toLocaleString();
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(timestamp, margin, 287);
    if (pages > 1) {
      doc.text(`${i} / ${pages}`, margin + width, 287, { align: "right" });
    }
  }
  const pdf = await PDFDocument.load(doc.output("arraybuffer"), {
    updateMetadata: false,
  });
  await pdf.attach(
    new TextEncoder().encode(JSON.stringify(results, null, 2) + "\n"),
    RESULTS_ATTACHMENT_NAME,
    {
      mimeType: "application/json",
      description:
        `Machine-readable Scratch Feedback results, schema version ${results.schemaVersion}`,
      creationDate: date,
      modificationDate: date,
    },
  );
  return pdf.save();
}
export async function exportPDF(session) {
  if (!isComplete(session.c, session.attempts))
    throw Error("Complete every question before downloading results.");
  const description = session.c.description.trim();
  const results = await buildResults(session, { baseUrl: location.href });
  if (!window.jspdf || !window.PDFLib)
    throw Error("PDF libraries unavailable. Reload and try again.");
  const bytes = await createResultsPdf(results, {
    jsPDF: window.jspdf.jsPDF,
    PDFDocument: window.PDFLib.PDFDocument,
    font: await fontBytes(),
    description,
  });
  const url = URL.createObjectURL(
    new Blob([bytes], { type: "application/pdf" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download =
    (results.activity.title
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "activity") + "-results.pdf";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
