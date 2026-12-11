import React, { useState, useEffect, useRef, useId } from "react";
import { supabase } from "./supabaseClient";
import { jsPDF } from "jspdf";
import "jspdf-autotable";

// ---------------- utils ----------------
function money(n) {
  return (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);
}
function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
function plusDays(iso, days) {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}
function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
function computeTotals(items, taxRate) {
  const subtotal = items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.price) || 0), 0);
  const tax = subtotal * ((Number(taxRate) || 0) / 100);
  return { subtotal, tax, total: subtotal + tax };
}
function nextNumber(company, type) {
  const n = type === "quote" ? company.quote_counter : company.invoice_counter;
  const prefix = type === "quote" ? "QUO" : "INV";
  return prefix + "-" + String(n || 1).padStart(4, "0");
}
// Company registration number, shown on quotes & invoices when switched on in Settings.
function regNumberLine(company) {
  return company && company.show_reg_number && (company.reg_number || "").trim() ? `Reg. No. ${company.reg_number.trim()}` : "";
}

// Company website, shown on quotes, invoices & job cards when switched on in Settings.
function websiteLine(company) {
  const w = (company && company.show_website && (company.website || "").trim()) || "";
  return w.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

function bankDetailsLines(company) {
  const rows = [
    ["Account Holder", company.bank_account_holder],
    ["Bank Name", company.bank_name],
    ["Account Type", company.bank_account_type],
    ["Branch Code", company.bank_branch_code],
    ["Account Number", company.bank_account_number]
  ].filter(([, v]) => v && v.trim());
  return rows.map(([label, v]) => `${label}: ${v}`);
}
function hasBankDetails(company) {
  return bankDetailsLines(company).length > 0;
}
function boltLogoPNG() {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 160;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#1B3A6B";
  ctx.beginPath();
  ctx.arc(80, 80, 80, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.save();
  ctx.translate(34, 32);
  ctx.scale(4, 4);
  const boltPath = new Path2D("M13 2 3 14h9l-1 8 10-12h-9l1-8z");
  ctx.fill(boltPath);
  ctx.restore();
  return canvas.toDataURL("image/png");
}

// ---------------- Branded PDF header & footer (quotes, invoices, job cards) ----------------
const BRAND_NAVY = [16, 41, 61];
const BRAND_GOLD = [240, 168, 54];
const BRAND_TEAL = [75, 175, 196];

// Gold ring with a blue water drop and a lightning bolt, drawn once and cached.
let ringLogoCache = null;
function ringLogoDataUrl() {
  if (ringLogoCache) return ringLogoCache;
  const c = document.createElement("canvas");
  c.width = c.height = 400;
  const x = c.getContext("2d");
  x.scale(4, 4);
  x.strokeStyle = "#F0A836";
  x.lineWidth = 3.2;
  x.beginPath();
  x.arc(50, 50, 45, 0, Math.PI * 2);
  x.stroke();
  x.fillStyle = "#4BAFC4";
  x.fill(new Path2D("M50 20 C50 20 30 44 30 57 a20 20 0 0 0 40 0 C70 44 50 20 50 20 Z"));
  x.fillStyle = "#10293D";
  x.fill(new Path2D("M53 38 L42 58 H50 L46 72 L58 51 H50 Z"));
  ringLogoCache = c.toDataURL("image/png");
  return ringLogoCache;
}

// Navy band across the top of the first page. Returns the y where content starts.
function drawBrandHeader(pdf, company, title, meta) {
  const pageW = pdf.internal.pageSize.getWidth();
  const mx = 48;
  const rightW = 190;
  const nameX = mx + 76;
  const nameMaxW = pageW - mx - rightW - nameX - 10;

  // Company name: shrink to fit, up to two lines.
  pdf.setFont("helvetica", "bold");
  let size = 26;
  let nameLines = [company.name || ""];
  while (size > 15) {
    pdf.setFontSize(size);
    nameLines = pdf.splitTextToSize(company.name || "", nameMaxW);
    if (nameLines.length <= 2) break;
    size -= 1;
  }
  if (nameLines.length > 2) nameLines = nameLines.slice(0, 2);
  const lineH = size * 1.08;
  const tagline = (company.tagline || "").trim();
  const contact = [
    company.address,
    company.phone,
    company.email,
    websiteLine(company),
    regNumberLine(company)
  ].filter(Boolean);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(9);
  const contactLines = pdf.splitTextToSize(contact.join("\n"), pageW - mx * 2 - rightW - 10);

  const nameTop = 58;
  const nameBottom = nameTop + (nameLines.length - 1) * lineH;
  const tagY = nameBottom + 18;
  const contactY = Math.max(118, (tagline ? tagY : nameBottom) + 26);
  const metaEnd = 96 + meta.length * 16;
  const bandH = Math.max(contactY + contactLines.length * 11.5 + 18, metaEnd + 22, 150);

  pdf.setFillColor(...BRAND_NAVY);
  pdf.rect(0, 0, pageW, bandH, "F");
  pdf.setFillColor(...BRAND_GOLD);
  pdf.rect(0, bandH, pageW, 4, "F");

  try {
    pdf.addImage(ringLogoDataUrl(), "PNG", mx, 30, 62, 62, undefined, "FAST");
  } catch (e) {}

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(size);
  pdf.setTextColor(255, 255, 255);
  pdf.text(nameLines, nameX, nameTop, { lineHeightFactor: 1.08 });
  if (tagline) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(11);
    pdf.setTextColor(190, 214, 226);
    pdf.text(tagline, nameX + 1, tagY);
  }
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(9);
  pdf.setTextColor(170, 190, 204);
  pdf.text(contactLines, mx, contactY);

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(30);
  pdf.setTextColor(...BRAND_GOLD);
  pdf.text(title.toUpperCase(), pageW - mx, 62, { align: "right" });
  pdf.setFontSize(10);
  meta.forEach(([label, value], i) => {
    const yy = 96 + i * 16;
    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(170, 190, 204);
    pdf.text(label, pageW - mx - 92, yy, { align: "right" });
    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(255, 255, 255);
    const v = pdf.splitTextToSize(String(value || "—"), 86)[0];
    pdf.text(v, pageW - mx, yy, { align: "right" });
  });
  return bandH + 40;
}

// Navy strip along the bottom of every page.
function drawBrandFooters(pdf, company, message) {
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const pages = pdf.internal.getNumberOfPages();
  const text = [message, company.name, regNumberLine(company)].filter(Boolean).join("  ·  ");
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.setFillColor(...BRAND_NAVY);
    pdf.rect(0, pageH - 30, pageW, 30, "F");
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8.5);
    pdf.setTextColor(190, 214, 226);
    pdf.text(pdf.splitTextToSize(text, pageW - 120)[0], pageW / 2, pageH - 12, { align: "center" });
    if (pages > 1) pdf.text(`${i}/${pages}`, pageW - 40, pageH - 12, { align: "right" });
  }
}

// ---------------- PDF export ----------------
function downloadPdf(doc, company) {
  const totals = computeTotals(doc.items, doc.tax_enabled ? doc.tax_rate : 0);
  const ACCENT = BRAND_NAVY;
  const GOLD = BRAND_GOLD;
  const INK = [20, 26, 36];
  const INK_SOFT = [91, 100, 114];
  const LINE = [219, 223, 217];
  const PAPER_ALT = [243, 246, 248];

  try {
    const pdf = new jsPDF({ unit: "pt", format: "a4" });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 48;

    let y = drawBrandHeader(pdf, company, doc.type === "quote" ? "Quote" : "Invoice", [
      ["Number", doc.number],
      ["Issued", fmtDate(doc.issue_date)],
      [doc.type === "quote" ? "Valid until" : "Due", fmtDate(doc.due_date)]
    ]);

    // Billed-to block gets a soft shaded background, like the in-app sheet.
    const billBoxH = 62;
    pdf.setFillColor(...PAPER_ALT);
    pdf.roundedRect(marginX, y - 16, pageW - marginX * 2, billBoxH, 4, 4, "F");
    pdf.setFillColor(...BRAND_TEAL);
    pdf.rect(marginX, y - 16, 4, billBoxH, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8.5);
    pdf.setTextColor(...INK_SOFT);
    pdf.text("BILLED TO", marginX + 14, y);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11.5);
    pdf.setTextColor(...INK);
    pdf.text(doc.client_name || "", marginX + 14, y + 16);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9.5);
    pdf.setTextColor(...INK_SOFT);
    const clientLines = pdf.splitTextToSize(
      [doc.client_address, doc.client_email].filter(Boolean).join("\n"),
      pageW - marginX * 2 - 28
    );
    pdf.text(clientLines, marginX + 14, y + 30);

    y += billBoxH + 22;
    const body = doc.items.map((it) => [
      it.desc,
      String(it.qty),
      "R" + money(it.price),
      "R" + money(it.qty * it.price)
    ]);

    pdf.autoTable({
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [["Description", "Qty", "Price", "Amount"]],
      body,
      theme: "plain",
      styles: { font: "helvetica", fontSize: 9.5, textColor: INK, cellPadding: { top: 8, bottom: 8, left: 10, right: 10 } },
      headStyles: { fontStyle: "bold", fontSize: 8.5, textColor: [255, 255, 255], fillColor: ACCENT, cellPadding: { top: 8, bottom: 8, left: 10, right: 10 } },
      alternateRowStyles: { fillColor: PAPER_ALT },
      columnStyles: { 1: { halign: "right", cellWidth: 50 }, 2: { halign: "right", cellWidth: 80 }, 3: { halign: "right", cellWidth: 80 } },
      didParseCell: (data) => {
        if (data.section === "body") {
          data.cell.styles.lineColor = LINE;
          data.cell.styles.lineWidth = { bottom: 0.5 };
        }
      }
    });

    let finalY = pdf.lastAutoTable.finalY + 18;
    const boxW = 210;
    const totalsX = pageW - marginX - boxW + 14;
    const totalsRight = pageW - marginX - 14;
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9.5);
    pdf.setTextColor(...INK_SOFT);
    pdf.text("Subtotal", totalsX, finalY);
    pdf.text("R" + money(totals.subtotal), totalsRight, finalY, { align: "right" });
    let afterLinesY = finalY + 16;
    if (doc.tax_enabled) {
      pdf.text(`Tax (${doc.tax_rate}%)`, totalsX, afterLinesY);
      pdf.text("R" + money(totals.tax), totalsRight, afterLinesY, { align: "right" });
      afterLinesY += 16;
    } else {
      afterLinesY += 4;
    }

    // Highlighted total box, echoing the app's filled totals-row.grand style.
    const totalBoxY = afterLinesY + 6;
    const totalBoxH = 32;
    pdf.setFillColor(...ACCENT);
    pdf.roundedRect(pageW - marginX - boxW, totalBoxY, boxW, totalBoxH, 5, 5, "F");
    pdf.setFillColor(...GOLD);
    pdf.rect(pageW - marginX - boxW, totalBoxY, 4, totalBoxH, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(12.5);
    pdf.setTextColor(255, 255, 255);
    pdf.text(doc.type === "quote" ? "Total" : "Total due", pageW - marginX - boxW + 14, totalBoxY + 21);
    pdf.setTextColor(...GOLD);
    pdf.text("R" + money(totals.total), totalsRight, totalBoxY + 21, { align: "right" });

    let noteY = totalBoxY + totalBoxH + 34;
    if (hasBankDetails(company)) {
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK);
      pdf.text("Banking details", marginX, noteY);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK_SOFT);
      const bankLines = bankDetailsLines(company);
      pdf.text(bankLines, marginX, noteY + 13);
      noteY += 13 + bankLines.length * 11 + 14;
    }
    if (doc.notes) {
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK);
      pdf.text("Notes", marginX, noteY);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK_SOFT);
      const lines = pdf.splitTextToSize(doc.notes, pageW - marginX * 2);
      pdf.text(lines, marginX, noteY + 13);
      noteY += 13 + lines.length * 11 + 14;
    }
    if (doc.terms) {
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK);
      pdf.text("Terms", marginX, noteY);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK_SOFT);
      const termLines = pdf.splitTextToSize(doc.terms, pageW - marginX * 2);
      pdf.text(termLines, marginX, noteY + 13);
      noteY += 13 + termLines.length * 11 + 14;
    }

    drawBrandFooters(pdf, company, doc.type === "quote" ? "Thank you for the opportunity" : "Thank you for your business");

    pdf.save(`${doc.number}.pdf`);
  } catch (err) {
    console.error(err);
    alert("Couldn't generate the PDF. Please try again.");
  }
}

// Loads a job photo and returns a downscaled JPEG data URL for jsPDF.
// Tries the Supabase storage API first (avoids browser cache / CORS problems
// with the public URL), then falls back to fetching the public URL.
async function getPhotoBlob(photo) {
  let firstError = null;
  if (photo.path) {
    try {
      const { data, error } = await supabase.storage.from("job-photos").download(photo.path);
      if (error) throw error;
      if (data && data.size > 0) return data;
    } catch (e) {
      firstError = e;
    }
  }
  if (photo.url) {
    const sep = photo.url.includes("?") ? "&" : "?";
    const res = await fetch(photo.url + sep + "pdf=" + Date.now(), { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.blob();
  }
  throw firstError || new Error("Photo has no path or URL");
}

async function decodeImage(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(blob);
      return { source: bmp, w: bmp.width, h: bmp.height };
    } catch (e) {
      // fall through to <img> decoding
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("This photo format can't be read by the browser (" + (blob.type || "unknown") + ")"));
      el.src = objectUrl;
    });
    return { source: img, w: img.naturalWidth, h: img.naturalHeight };
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  }
}

// ---------------- Photo helpers (HEIC conversion + shrinking) ----------------
// Many Android (Samsung) and iPhone cameras save photos as HEIC, which Chrome
// can't display. We convert HEIC to JPEG in the browser (heic-to library,
// only loaded when a HEIC photo actually appears) and shrink photos before
// upload so they display everywhere and use far less Supabase storage.
function looksHeic(blob, nameOrPath = "") {
  const t = (blob?.type || "").toLowerCase();
  return t.includes("heic") || t.includes("heif") || /\.(heic|heif)(\?|$)/i.test(nameOrPath);
}

async function heicToJpegBlob(blob) {
  const { heicTo } = await import("heic-to");
  return await heicTo({ blob, type: "image/jpeg", quality: 0.85 });
}

async function prepareImageForUpload(file, maxSide = 1600, quality = 0.8) {
  const isImage = (file.type || "").startsWith("image/") || looksHeic(file, file.name);
  if (!isImage) return file; // e.g. PDF receipts are uploaded as-is
  try {
    let blob = file;
    if (looksHeic(file, file.name)) blob = await heicToJpegBlob(file);
    const { source, w: srcW, h: srcH } = await decodeImage(blob);
    const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
    const w = Math.round(srcW * scale);
    const h = Math.round(srcH * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    if (source.close) source.close();
    const out = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!out) return file;
    const base = (file.name || "photo").replace(/\.[^.]+$/, "") || "photo";
    return new File([out], base + ".jpg", { type: "image/jpeg" });
  } catch (e) {
    console.warn("Couldn't convert/shrink image, uploading original:", e);
    return file;
  }
}

// Shows a stored photo/receipt; HEIC files are converted on the fly so they
// display in Chrome.
function StoredImage({ item, style, alt = "" }) {
  const heic = looksHeic({ type: item?.type }, item?.path || item?.url || item?.name || "");
  const [src, setSrc] = useState(heic ? null : item?.url);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!heic) {
      setSrc(item?.url);
      return;
    }
    let objectUrl = null;
    let cancelled = false;
    setSrc(null);
    setFailed(false);
    (async () => {
      try {
        const blob = await getPhotoBlob(item);
        const jpg = await heicToJpegBlob(blob);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(jpg);
        setSrc(objectUrl);
      } catch (e) {
        console.warn("Couldn't display HEIC photo:", e);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item?.url, item?.path]);
  if (!src) {
    return (
      <div style={{ ...style, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--paper-alt)", color: "var(--ink-soft)", fontSize: 11, textAlign: "center" }}>
        {failed ? "Can't show" : "Loading…"}
      </div>
    );
  }
  return <img src={src} alt={alt} style={style} />;
}

async function loadImageForPdf(photo, maxSide = 1400) {
  let blob = await getPhotoBlob(photo);
  if (looksHeic(blob, photo.path || photo.url || "")) blob = await heicToJpegBlob(blob);
  let decoded;
  try {
    decoded = await decodeImage(blob);
  } catch (e) {
    // Last try: the file may be HEIC without saying so.
    decoded = await decodeImage(await heicToJpegBlob(blob));
  }
  const { source, w: srcW, h: srcH } = decoded;
  if (!srcW || !srcH) throw new Error("Empty image");
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  if (source.close) source.close();
  return { data: canvas.toDataURL("image/jpeg", 0.8), w, h };
}

// ---------------- Job card PDF export (spares used, no prices) ----------------
async function downloadJobCardPdf(jobCard, company) {
  const ACCENT = BRAND_NAVY;
  const INK = [20, 26, 36];
  const INK_SOFT = [91, 100, 114];
  const LINE = [219, 223, 217];
  const PAPER_ALT = [243, 246, 248];

  try {
    const pdf = new jsPDF({ unit: "pt", format: "a4" });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 48;
    const contentW = pageW - marginX * 2;
    const loggedDate = jobCard.created_at ? jobCard.created_at.slice(0, 10) : "";
    const ref = "JC-" + String(jobCard.id || "").slice(0, 8).toUpperCase();

    let y = drawBrandHeader(pdf, company, "Job Card", [
      ["Ref", ref],
      ["Date", fmtDate(loggedDate)],
      ["Technician", jobCard.technician_name || "—"]
    ]);

    // Client / site block
    const siteLines = jobCard.site_address ? pdf.splitTextToSize(jobCard.site_address, contentW - 28) : [];
    const boxH = 40 + siteLines.length * 11;
    pdf.setFillColor(...PAPER_ALT);
    pdf.roundedRect(marginX, y - 16, contentW, boxH, 4, 4, "F");
    pdf.setFillColor(...BRAND_TEAL);
    pdf.rect(marginX, y - 16, 4, boxH, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8.5);
    pdf.setTextColor(...INK_SOFT);
    pdf.text("CLIENT / SITE", marginX + 14, y);
    pdf.setFontSize(11.5);
    pdf.setTextColor(...INK);
    pdf.text(jobCard.client_name || "", marginX + 14, y + 16);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9.5);
    pdf.setTextColor(...INK_SOFT);
    if (siteLines.length) pdf.text(siteLines, marginX + 14, y + 30);
    y += boxH + 14;

    function section(title, text) {
      if (!text) return;
      const lines = pdf.splitTextToSize(text, contentW);
      if (y + 30 + lines.length * 12 > pageH - 60) {
        pdf.addPage();
        y = 60;
      }
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK);
      pdf.text(title, marginX, y);
      pdf.setFont("helvetica", "normal");
      pdf.setTextColor(...INK_SOFT);
      pdf.text(lines, marginX, y + 14);
      y += 14 + lines.length * 11 + 16;
    }

    if (jobCard.arrived_at || jobCard.completed_at) {
      const fmt = (iso) =>
        iso ? new Date(iso).toLocaleString("en-ZA", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
      let times = `On site: ${fmt(jobCard.arrived_at)}     Completed: ${fmt(jobCard.completed_at)}`;
      if (jobCard.arrived_at && jobCard.completed_at) {
        const mins = Math.max(0, Math.round((new Date(jobCard.completed_at) - new Date(jobCard.arrived_at)) / 60000));
        times += `     Time on site: ${Math.floor(mins / 60) ? Math.floor(mins / 60) + " h " : ""}${mins % 60} min`;
      }
      if (jobCard.times_edited) times += `\n(Times adjusted by ${jobCard.times_edited_by || "the office"})`;
      section("Attendance", times);
    }
    section("Job description", jobCard.description);
    section("Work done", jobCard.work_done);

    // Spares used — description and quantity only, no prices
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    pdf.setTextColor(...INK);
    pdf.text("Spares used", marginX, y);
    y += 8;
    const used = jobCard.spares_used || [];
    pdf.autoTable({
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [["Description", "Qty"]],
      body: used.length ? used.map((it) => [it.desc, String(it.qty)]) : [["No spares recorded", ""]],
      theme: "plain",
      styles: { font: "helvetica", fontSize: 9.5, textColor: INK, cellPadding: { top: 8, bottom: 8, left: 10, right: 10 } },
      headStyles: { fontStyle: "bold", fontSize: 8.5, textColor: [255, 255, 255], fillColor: ACCENT },
      alternateRowStyles: { fillColor: PAPER_ALT },
      columnStyles: { 1: { halign: "right", cellWidth: 70 } },
      didParseCell: (data) => {
        if (data.section === "body") {
          data.cell.styles.lineColor = LINE;
          data.cell.styles.lineWidth = { bottom: 0.5 };
        }
      }
    });
    y = pdf.lastAutoTable.finalY + 26;

    section("Notes", jobCard.notes);
    if ((jobCard.photos || []).length) {
      section("Photos", `${jobCard.photos.length} photo(s) attached on the following page(s).`);
    }

    // Sign-off lines
    if (y + 70 > pageH - 40) {
      pdf.addPage();
      y = 60;
    }
    y = Math.max(y + 20, pageH - 120);
    const colW = (contentW - 40) / 2;
    pdf.setDrawColor(...LINE);
    pdf.setLineWidth(0.75);
    const signedDate = jobCard.completed_at
      ? new Date(jobCard.completed_at).toLocaleString("en-ZA", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
      : "";
    [
      ["Technician signature", marginX, jobCard.tech_signature, jobCard.signed_by || jobCard.technician_name],
      ["Client signature", marginX + colW + 40, jobCard.client_signature, jobCard.client_sign_name]
    ].forEach(([label, x, sig, who]) => {
      if (sig) {
        try {
          pdf.addImage(sig, "PNG", x, y - 46, 140, 44, undefined, "FAST");
        } catch (e) {}
      }
      pdf.line(x, y, x + colW, y);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(8.5);
      pdf.setTextColor(...INK_SOFT);
      pdf.text(who && sig ? `${label} · ${who}` : label, x, y + 13);
      pdf.text(sig && signedDate ? `Date: ${signedDate}` : "Date:", x, y + 27);
    });

    // Photos: two per row on their own page(s) after the sign-off section.
    const photos = jobCard.photos || [];
    let photosIncludedCount = 0;
    if (photos.length) {
      const loaded = [];
      let lastPhotoError = "";
      for (const p of photos) {
        try {
          loaded.push(await loadImageForPdf(p));
        } catch (e) {
          console.warn("Skipped photo in PDF:", p.url, e);
          lastPhotoError = e?.message || String(e);
        }
      }
      if (loaded.length) {
        const gap = 16;
        const cellW = (contentW - gap) / 2;
        const cellH = 225;
        const topY = 60;
        let col = 0;
        let rowY = topY + 24;
        pdf.addPage();
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(9);
        pdf.setTextColor(...INK);
        pdf.text(`Photos (${loaded.length})`, marginX, topY);
        loaded.forEach((img) => {
          if (rowY + cellH > pageH - 40) {
            pdf.addPage();
            rowY = topY;
            col = 0;
          }
          const ratio = Math.min(cellW / img.w, cellH / img.h);
          const w = img.w * ratio;
          const h = img.h * ratio;
          const x = marginX + col * (cellW + gap) + (cellW - w) / 2;
          const yy = rowY + (cellH - h) / 2;
          pdf.setFillColor(...PAPER_ALT);
          pdf.rect(marginX + col * (cellW + gap), rowY, cellW, cellH, "F");
          pdf.addImage(img.data, "JPEG", x, yy, w, h, undefined, "FAST");
          col++;
          if (col === 2) {
            col = 0;
            rowY += cellH + gap;
          }
        });
      }
      photosIncludedCount = loaded.length;
      if (loaded.length < photos.length) {
        alert(
          `${photos.length - loaded.length} of ${photos.length} photo(s) couldn't be loaded and were left out of the PDF.` +
            (lastPhotoError ? `\n\nReason: ${lastPhotoError}` : "")
        );
      }
    }

    drawBrandFooters(pdf, company, "Job card");

    const safeClient = (jobCard.client_name || "job").replace(/[^a-zA-Z0-9_-]+/g, "_");
    pdf.save(`JobCard_${safeClient}_${loggedDate || todayISO()}.pdf`);
    return { ok: true, photosTotal: photos.length, photosIncluded: photosIncludedCount };
  } catch (err) {
    console.error(err);
    alert("Couldn't generate the job card PDF. Please try again.");
    return { ok: false, photosTotal: 0, photosIncluded: 0 };
  }
}

// ---------------- Retainer agreement PDF ----------------
function downloadRetainerPdf(r, company, kind = "retainer") {
  const isProposal = kind === "proposal";
  const ACCENT = BRAND_NAVY;
  const INK = [20, 26, 36];
  const INK_SOFT = [91, 100, 114];
  const LINE = [219, 223, 217];
  const PAPER_ALT = [243, 246, 248];
  try {
    const pdf = new jsPDF({ unit: "pt", format: "a4" });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 54;
    const contentW = pageW - marginX * 2;
    const bottom = pageH - 50;

    let y = drawBrandHeader(
      pdf,
      company,
      isProposal ? "Proposal" : "Agreement",
      isProposal
        ? [["Date", r.start_date ? fmtDate(r.start_date) : fmtDate(todayISO())], ["Valid for", "30 days"]]
        : [["Start", r.start_date ? fmtDate(r.start_date) : "—"], ["Term", r.term_months ? `${r.term_months} months` : "—"]]
    );
    if (r.title) {
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(15);
      pdf.setTextColor(...INK);
      const tl = pdf.splitTextToSize(r.title, contentW);
      pdf.text(tl, marginX, y - 6);
      y += tl.length * 18 + 6;
    }

    // Key terms box
    const clientLines = pdf.splitTextToSize([r.client_name, r.client_address, r.client_email].filter(Boolean).join("\n") || "—", contentW / 2 - 24);
    const terms = isProposal
      ? [
          ["Suggested retainer", r.monthly_fee ? `R${money(Number(r.monthly_fee))} / month` : "On request"],
          ["Proposed term", r.term_months ? `${r.term_months} months` : "—"]
        ]
      : [
          ["Monthly fee", r.monthly_fee ? `R${money(Number(r.monthly_fee))}` : "—"],
          ["Start date", r.start_date ? fmtDate(r.start_date) : "—"],
          ["Term", r.term_months ? `${r.term_months} months` : "—"]
        ];
    const boxH = Math.max(28 + clientLines.length * 12, 28 + terms.length * 15) + 10;
    pdf.setFillColor(...PAPER_ALT);
    pdf.roundedRect(marginX, y - 16, contentW, boxH, 4, 4, "F");
    pdf.setFillColor(...BRAND_TEAL);
    pdf.rect(marginX, y - 16, 4, boxH, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8.5);
    pdf.setTextColor(...INK_SOFT);
    pdf.text(isProposal ? "PREPARED FOR" : "CLIENT", marginX + 14, y);
    pdf.text(isProposal ? "AT A GLANCE" : "KEY TERMS", marginX + contentW / 2 + 6, y);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    pdf.setTextColor(...INK);
    pdf.text(clientLines, marginX + 14, y + 16);
    terms.forEach(([k, v], i) => {
      pdf.setTextColor(...INK_SOFT);
      pdf.text(k, marginX + contentW / 2 + 6, y + 16 + i * 15);
      pdf.setTextColor(...INK);
      pdf.text(v, pageW - marginX - 14, y + 16 + i * 15, { align: "right" });
    });
    y += boxH + 14;

    function ensure(h) {
      if (y + h > bottom) {
        pdf.addPage();
        y = 60;
      }
    }

    // Agreement body
    const lines = (r.agreement_text || "").replace(/\r/g, "").split("\n");
    for (const raw of lines) {
      const line = raw.trimEnd();
      if (!line.trim()) {
        y += 6;
        continue;
      }
      if (/^#{1,3}\s+/.test(line)) {
        const text = line.replace(/^#{1,3}\s+/, "");
        ensure(40);
        y += 8;
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(10.5);
        pdf.setTextColor(...ACCENT);
        const hl = pdf.splitTextToSize(text, contentW);
        pdf.text(hl, marginX, y);
        y += hl.length * 13 + 4;
        continue;
      }
      const clause = line.match(/^(\s*(?:\d+(?:\.\d+)*\.?|[a-z]\)|\([a-z0-9]+\)|-|•))\s+(.*)$/i);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9.5);
      pdf.setTextColor(...INK);
      if (clause) {
        const label = clause[1].trim() === "-" ? "•" : clause[1].trim();
        const indent = label.length > 4 ? 34 : 26;
        const wrapped = pdf.splitTextToSize(clause[2], contentW - indent);
        for (let i = 0; i < wrapped.length; i++) {
          ensure(13);
          if (i === 0) pdf.text(label, marginX, y);
          pdf.text(wrapped[i], marginX + indent, y);
          y += 12.5;
        }
      } else {
        const wrapped = pdf.splitTextToSize(line.trim(), contentW);
        for (const w of wrapped) {
          ensure(13);
          pdf.text(w, marginX, y);
          y += 12.5;
        }
      }
      y += 2;
    }

    // Signatures (a proposal gets an acceptance block)
    ensure(170);
    y += 24;
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(10.5);
    pdf.setTextColor(...ACCENT);
    pdf.text(isProposal ? "Acceptance" : "Signatures", marginX, y);
    if (isProposal) {
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK_SOFT);
      pdf.text("Sign below to accept this proposal. We'll then send a retainer agreement for signature.", marginX, y + 14);
      y += 8;
    }
    y += 30;
    const colW = (contentW - 40) / 2;
    [
      ["For the Service Provider", company.name || "", marginX],
      ["For the Client", r.client_name || "", marginX + colW + 40]
    ].forEach(([heading, party, x]) => {
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(9);
      pdf.setTextColor(...INK);
      pdf.text(heading, x, y);
      pdf.setFont("helvetica", "normal");
      pdf.setTextColor(...INK_SOFT);
      pdf.text(pdf.splitTextToSize(party, colW)[0] || "", x, y + 13);
      pdf.setDrawColor(...LINE);
      pdf.setLineWidth(0.75);
      ["Signature", "Full name", "Date"].forEach((lbl, i) => {
        const ly = y + 50 + i * 34;
        pdf.line(x, ly, x + colW, ly);
        pdf.setFontSize(8.5);
        pdf.text(lbl, x, ly + 11);
      });
    });

    drawBrandFooters(pdf, company, isProposal ? "Thank you for considering us" : "Initials: ______  ______");

    const safeClient = (r.client_name || "client").replace(/[^a-zA-Z0-9_-]+/g, "_");
    pdf.save(`${isProposal ? "Proposal" : "Retainer"}_${safeClient}_${r.start_date || todayISO()}.pdf`);
  } catch (err) {
    console.error(err);
    alert("Couldn't generate the PDF. Please try again.");
  }
}

// ---------------- Topbar ----------------
// ---------------- Jobflow brand ----------------
// Logo: a spark (electrical) and a water drop (plumbing). The spark flickers
// now and then and the drop gently bobs. Motion stops if the phone asks for
// reduced motion.
function JobflowLogo({ size = 40 }) {
  return (
    <svg className="jf-logo" viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="Jobflow">
      <path
        className="jf-bolt"
        d="M22 6 L10 34 H22 L16 58 L38 26 H26 L32 6 Z"
        fill="#FFC300"
        stroke="#FF8A00"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <g className="jf-drop">
        <path d="M46 22 C46 22 56 34 56 42 a10 10 0 0 1 -20 0 C36 34 46 22 46 22 Z" fill="#3A86FF" />
        <circle cx="42" cy="42" r="2.5" fill="#fff" />
      </g>
    </svg>
  );
}

function JobflowWordmark({ big = false }) {
  return <span className={`jf-word${big ? " jf-word-big" : ""}`}>Jobflow</span>;
}

// ---------------- Light / dark theme ----------------
function getTheme() {
  try {
    const saved = localStorage.getItem("jf-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch (e) {}
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme(t) {
  document.documentElement.setAttribute("data-theme", t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t === "dark" ? "#0B1016" : "#1B2430");
}
if (typeof document !== "undefined") applyTheme(getTheme());

function ThemeToggle({ className = "tb-btn" }) {
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute("data-theme") || getTheme());
  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem("jf-theme", next);
    } catch (e) {}
    setTheme(next);
  }
  return (
    <button className={`${className} theme-btn`} onClick={toggle} aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} title={theme === "dark" ? "Light mode" : "Dark mode"}>
      <span className={`theme-ico ${theme}`} aria-hidden="true">
        {theme === "dark" ? "☀" : "☾"}
      </span>
    </button>
  );
}

// ---------------- Install the app (phone home screen / desktop) ----------------
let deferredInstall = null;
const installListeners = new Set();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstall = e;
    installListeners.forEach((fn) => fn());
  });
  window.addEventListener("appinstalled", () => {
    deferredInstall = null;
    installListeners.forEach((fn) => fn());
  });
}
function isStandalone() {
  return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
}
function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function InstallButton({ className = "tb-btn", label = "Install app" }) {
  const [, force] = useState(0);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const fn = () => force((x) => x + 1);
    installListeners.add(fn);
    return () => installListeners.delete(fn);
  }, []);
  if (isStandalone()) return null;
  const ios = isIOS();
  async function install() {
    if (deferredInstall) {
      deferredInstall.prompt();
      try {
        await deferredInstall.userChoice;
      } catch (e) {}
      deferredInstall = null;
      force((x) => x + 1);
    } else {
      setHelp(true);
    }
  }
  return (
    <>
      <button className={`${className} install-btn`} onClick={install} title="Install Jobflow on this device">
        <span aria-hidden="true">⬇</span> <span className="install-label">{label}</span>
      </button>
      {help && (
        <div className="install-help" role="dialog" aria-label="Install on iPhone" onClick={() => setHelp(false)}>
          <div className="install-card" onClick={(e) => e.stopPropagation()}>
            <JobflowLogo size={48} />
            <h3>Install Jobflow</h3>
            {ios ? (
              <ol>
                <li>Open this page in <b>Safari</b>.</li>
                <li>Tap the <b>Share</b> button (the square with an arrow).</li>
                <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
              </ol>
            ) : (
              <ol>
                <li>Open this page in <b>Chrome</b> (or Edge / Samsung Internet).</li>
                <li>Tap the browser menu <b>⋮</b> at the top right (on a computer, the install icon in the address bar).</li>
                <li>Tap <b>Install app</b> or <b>Add to Home screen</b>, then <b>Install</b>.</li>
              </ol>
            )}
            <button className="btn btn-primary" onClick={() => setHelp(false)}>
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// ---------------- Sign-in layout: brand panel with rotating messages ----------------
const AUTH_SLIDES = [
  ["Quote, job, invoice — done", "Send professional quotes and invoices in minutes, and turn an accepted quote into an invoice with one tap."],
  ["Job cards from site", "Technicians log the work, spares, photos and hardware receipts on their phones. Download a clean PDF job card."],
  ["Retainers made easy", "The AI assistant prices monthly maintenance contracts and writes the agreement for you."]
];

// Live background for the sign-in panel: a cable with current pulsing along
// it and sparks flying off, plus water droplets falling and splashing.
// Drawn on a canvas; pauses when hidden and switches off for reduced motion.
function AuthFx() {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, dpr = 1, raf = 0, last = performance.now();
    let drops = [], parts = [], ripples = [], flashes = [], arcs = [], motes = [];
    let nextDrop = 0, nextSpark = 500, nextArc = 1200;
    const pulses = [0, 0.6];

    function resize() {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // floating motes spread over the whole panel
      motes = Array.from({ length: Math.round((w * h) / 4200) }, () => newMote(true));
    }
    function newMote(anywhere) {
      const water = Math.random() < 0.5;
      return { x: Math.random() * w, y: anywhere ? Math.random() * h : h + 6, vy: 8 + Math.random() * 18, sway: Math.random() * 6.28, r: water ? 1 + Math.random() * 2.2 : 0.8 + Math.random() * 1.4, water, tw: Math.random() * 6.28 };
    }
    // Two cables: one hanging near the top, one near the bottom.
    function wire(i, t) {
      const c = i === 0
        ? { x0: -30, y0: 8, x2: w + 30, y2: 18, cx: w * 0.55, cy: 58 }
        : { x0: -30, y0: h - 34, x2: w + 30, y2: h - 52, cx: w * 0.45, cy: h + 6 };
      const u = 1 - t;
      return { x: u * u * c.x0 + 2 * u * t * c.cx + t * t * c.x2, y: u * u * c.y0 + 2 * u * t * c.cy + t * t * c.y2 };
    }
    function drawWires() {
      ctx.lineCap = "round";
      for (let i = 0; i < 2; i++) {
        ctx.beginPath();
        for (let k = 0; k <= 40; k++) { const p = wire(i, k / 40); k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
        ctx.strokeStyle = "rgba(8,12,18,0.9)"; ctx.lineWidth = 6; ctx.stroke();
        ctx.strokeStyle = "rgba(120,135,155,0.35)"; ctx.lineWidth = 1.5; ctx.stroke();
      }
    }
    function spark() {
      const i = Math.random() < 0.55 ? 1 : 0, t = 0.15 + Math.random() * 0.7, p = wire(i, t);
      flashes.push({ x: p.x, y: p.y, life: 0, max: 0.35 });
      const n = 24 + Math.floor(Math.random() * 22);
      for (let k = 0; k < n; k++) {
        const a = i === 1 ? -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3 : Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
        const v = 90 + Math.random() * 260;
        parts.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.4 + Math.random() * 0.7, kind: "spark" });
      }
    }
    // Lightning arc jumping between two points anywhere on the panel.
    function arc() {
      const x1 = Math.random() * w, y1 = Math.random() * h * 0.9;
      const ang = Math.random() * Math.PI * 2, len = 60 + Math.random() * Math.min(w, h) * 0.6;
      const x2 = Math.max(0, Math.min(w, x1 + Math.cos(ang) * len)), y2 = Math.max(0, Math.min(h, y1 + Math.sin(ang) * len));
      const pts = [];
      const steps = 10 + Math.floor(len / 18);
      for (let k = 0; k <= steps; k++) {
        const t = k / steps, j = k === 0 || k === steps ? 0 : (Math.random() - 0.5) * 22;
        pts.push({ x: x1 + (x2 - x1) * t + j * Math.sin(ang), y: y1 + (y2 - y1) * t - j * Math.cos(ang) });
      }
      arcs.push({ pts, life: 0, max: 0.32, hue: Math.random() < 0.6 ? "blue" : "gold" });
    }
    function addDrop() {
      drops.push({ x: 10 + Math.random() * (w - 20), y: -12, vy: 40 + Math.random() * 60, r: 2.8 + Math.random() * 2.6 });
    }
    function splash(x, y, r) {
      ripples.push({ x, y, life: 0, max: 0.7, r });
      for (let k = 0; k < 6; k++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2, v = 40 + Math.random() * 70;
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.45 + Math.random() * 0.3, kind: "water" });
      }
    }
    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      ctx.clearRect(0, 0, w, h);

      // motes: tiny bubbles and embers drifting up across the whole background
      for (const m of motes) {
        m.y -= m.vy * dt; m.sway += dt * 1.4; m.tw += dt * 3;
        if (m.y < -8) Object.assign(m, newMote(false));
        const x = m.x + Math.sin(m.sway) * 6, a = 0.25 + 0.25 * Math.sin(m.tw);
        if (m.water) {
          ctx.strokeStyle = `rgba(140,190,255,${a + 0.1})`; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(x, m.y, m.r, 0, Math.PI * 2); ctx.stroke();
        } else {
          ctx.fillStyle = `rgba(255,200,80,${a + 0.15})`;
          ctx.beginPath(); ctx.arc(x, m.y, m.r, 0, Math.PI * 2); ctx.fill();
        }
      }

      drawWires();
      // current pulses travelling along both cables
      ctx.save(); ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < 2; i++) {
        pulses[i] += dt * (i ? 0.45 : 0.38); if (pulses[i] > 1.4) pulses[i] = 0;
        const pt = pulses[i];
        if (pt > 1) continue;
        for (let k = 0; k < 10; k++) {
          const tt = pt - k * 0.012; if (tt < 0) break;
          const p = wire(i, tt);
          ctx.fillStyle = `rgba(255,${210 - k * 8},${80 - k * 6},${0.75 - k * 0.07})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, 3.2 - k * 0.22, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();

      nextDrop -= dt * 1000; if (nextDrop <= 0) { addDrop(); nextDrop = 220 + Math.random() * 360; }
      nextSpark -= dt * 1000; if (nextSpark <= 0) { spark(); nextSpark = 800 + Math.random() * 1400; }
      nextArc -= dt * 1000; if (nextArc <= 0) { arc(); nextArc = 1600 + Math.random() * 2600; }

      // falling drops
      for (let i = drops.length - 1; i >= 0; i--) {
        const d = drops[i];
        d.vy += 520 * dt; d.y += d.vy * dt;
        const tw = Math.max(0, Math.min(1, (d.x + 30) / (w + 60)));
        const wy = wire(1, tw).y;
        if (Math.abs(d.y - wy) < 4 && Math.random() < 0.35) { splash(d.x, wy, d.r); drops.splice(i, 1); continue; }
        if (d.y >= h - 4) { splash(d.x, h - 4, d.r); drops.splice(i, 1); continue; }
        ctx.fillStyle = "rgba(90,160,255,0.7)";
        ctx.beginPath();
        ctx.moveTo(d.x, d.y - d.r * 3);
        ctx.quadraticCurveTo(d.x + d.r * 1.4, d.y, d.x, d.y + d.r);
        ctx.quadraticCurveTo(d.x - d.r * 1.4, d.y, d.x, d.y - d.r * 3);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.55)";
        ctx.beginPath(); ctx.arc(d.x - d.r * 0.35, d.y - d.r * 0.2, d.r * 0.3, 0, Math.PI * 2); ctx.fill();
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i]; r.life += dt; const k = r.life / r.max;
        if (k >= 1) { ripples.splice(i, 1); continue; }
        ctx.strokeStyle = `rgba(120,180,255,${0.45 * (1 - k)})`; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.ellipse(r.x, r.y, 4 + k * 18 * (r.r / 3), 1.5 + k * 4, 0, 0, Math.PI * 2); ctx.stroke();
      }

      ctx.save(); ctx.globalCompositeOperation = "lighter";
      // lightning arcs
      for (let i = arcs.length - 1; i >= 0; i--) {
        const A = arcs[i]; A.life += dt; const k = A.life / A.max;
        if (k >= 1) { arcs.splice(i, 1); continue; }
        if (Math.random() < 0.3) continue; // flicker
        const col = A.hue === "blue" ? "150,205,255" : "255,215,120";
        ctx.lineJoin = "round";
        [[7, 0.12], [3, 0.35], [1.3, 0.95]].forEach(([lw, al]) => {
          ctx.strokeStyle = `rgba(${col},${al * (1 - k)})`; ctx.lineWidth = lw;
          ctx.beginPath(); A.pts.forEach((p, n) => (n ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
        });
      }
      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i]; f.life += dt; const k = f.life / f.max;
        if (k >= 1) { flashes.splice(i, 1); continue; }
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, 46);
        g.addColorStop(0, `rgba(255,240,180,${0.8 * (1 - k)})`); g.addColorStop(1, "rgba(255,160,0,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(f.x, f.y, 46, 0, Math.PI * 2); ctx.fill();
      }
      for (let i = parts.length - 1; i >= 0; i--) {
        const q = parts[i]; q.life += dt; const k = q.life / q.max;
        if (k >= 1) { parts.splice(i, 1); continue; }
        q.vy += (q.kind === "spark" ? 420 : 380) * dt; q.vx *= 0.99;
        const px = q.x, py = q.y; q.x += q.vx * dt; q.y += q.vy * dt;
        if (q.kind === "spark") {
          ctx.strokeStyle = `rgba(255,${Math.round(230 - 120 * k)},${Math.round(120 - 110 * k)},${1 - k})`;
          ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(q.x, q.y); ctx.stroke();
        } else {
          ctx.fillStyle = `rgba(140,190,255,${0.7 * (1 - k)})`;
          ctx.beginPath(); ctx.arc(q.x, q.y, 1.3, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();
      raf = requestAnimationFrame(frame);
    }
    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro && ro.observe(canvas);
    if (reduce) { drawWires(); } else { raf = requestAnimationFrame(frame); }
    return () => { cancelAnimationFrame(raf); ro && ro.disconnect(); };
  }, []);
  return <canvas ref={ref} className="auth-fx" aria-hidden="true" />;
}

function AuthLayout({ children }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % AUTH_SLIDES.length), 5500);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="auth">
      <aside className="auth-brand">
        <div className="auth-glow" aria-hidden="true" />
        <AuthFx />
        <div className="auth-brand-top">
          <JobflowLogo size={48} />
          <JobflowWordmark />
          <div className="auth-theme">
            <InstallButton />
            <ThemeToggle />
          </div>
        </div>
        <div className="auth-hero">
          <div className="auth-kicker">By Kabir Singh</div>
          <p className="auth-lead">Your complete job platform — quotes, job cards, invoices, retainers and everything in between.</p>
          <div className="auth-slides">
            {AUTH_SLIDES.map(([title, text], k) => (
              <div key={k} className={`auth-slide${k === i ? " on" : ""}`} aria-hidden={k !== i}>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
          <div className="auth-dots">
            {AUTH_SLIDES.map((_, k) => (
              <button key={k} className={k === i ? "on" : ""} onClick={() => setI(k)} aria-label={`Show message ${k + 1}`} />
            ))}
          </div>
        </div>
        <div className="auth-foot">© {new Date().getFullYear()} Jobflow</div>
      </aside>
      <main className="auth-main">{children}</main>
    </div>
  );
}

// ---------------- App shell: sidebar (computer) / bottom bar (phone) ----------------
const NAV_ICON_PATHS = {
  overview: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  documents: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
  jobcards: "M9 4h6v3H9zM7 5H5v16h14V5h-2M9 12l2 2 4-4",
  calls: "M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11 11 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11 11 0 0 0 .6 3.6 1 1 0 0 1-.25 1z",
  retainers: "M20 11a8 8 0 0 0-14.9-4M4 4v4h4M4 13a8 8 0 0 0 14.9 4M20 20v-4h-4",
  proposals: "M12 3l1.9 4.6L18.5 9l-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.4zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z",
  technicians: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"
};
function NavIcon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={NAV_ICON_PATHS[name] || NAV_ICON_PATHS.more} />
    </svg>
  );
}
const NAV_LABELS = {
  overview: "Dashboard",
  documents: "Quotes & Invoices",
  jobcards: "Job Cards",
  calls: "Calls",
  retainers: "Retainers",
  proposals: "Proposals",
  technicians: "Users",
  settings: "Settings"
};
const NAV_SHORT = { overview: "Home", documents: "Quotes", jobcards: "Jobs", calls: "Calls" };
const PAGE_SUB = {
  documents: "Create, send and track quotes and invoices",
  jobcards: "Every job from call-out to sign-off",
  calls: "Calls logged by your retainer clients",
  retainers: "Monthly maintenance agreements",
  proposals: "Win new clients with professional proposals",
  technicians: "Logins, roles and passwords"
};
// Set by <StaffApp> on every render.
let appShell = { show: false, active: "", go: () => {}, onLogout: null, company: null };

function navItems() {
  const items = ["overview", "documents", "jobcards", "calls", "retainers", "proposals"];
  if (currentUserIsSuperAdmin) items.push("technicians");
  items.push("settings");
  return items;
}

function SideNav() {
  const sh = appShell;
  return (
    <aside className="sidenav">
      <div className="sidenav-brand">
        <JobflowLogo size={34} />
        <div>
          <JobflowWordmark />
          <div className="sidenav-co">{sh.company?.name}</div>
        </div>
      </div>
      <nav className="sidenav-list">
        {navItems().map((k) => (
          <button key={k} className={`sidenav-item${sh.active === k ? " on" : ""}`} onClick={() => sh.go(k)}>
            <NavIcon name={k} />
            <span>{NAV_LABELS[k]}</span>
            {k === "calls" && openCallsCount > 0 && <em className="nav-badge">{openCallsCount}</em>}
          </button>
        ))}
      </nav>
      <div className="sidenav-foot">
        <ThemeToggle className="sidenav-item theme-row" />
        {sh.onLogout && (
          <button className="sidenav-item" onClick={sh.onLogout}>
            <NavIcon name="logout" />
            <span>Sign out</span>
          </button>
        )}
      </div>
    </aside>
  );
}

function BottomNav() {
  const sh = appShell;
  const [more, setMore] = useState(false);
  const primary = ["overview", "documents", "jobcards", "calls"];
  const rest = navItems().filter((k) => !primary.includes(k));
  const restActive = rest.includes(sh.active);
  return (
    <>
      <nav className="bottomnav">
        {primary.map((k) => (
          <button key={k} className={`bn-item${sh.active === k ? " on" : ""}`} onClick={() => sh.go(k)}>
            <span className="bn-ico">
              <NavIcon name={k} size={22} />
              {k === "calls" && openCallsCount > 0 && <em className="nav-badge">{openCallsCount}</em>}
            </span>
            <span>{NAV_SHORT[k]}</span>
          </button>
        ))}
        <button className={`bn-item${restActive || more ? " on" : ""}`} onClick={() => setMore(true)}>
          <span className="bn-ico">
            <NavIcon name="more" size={22} />
          </span>
          <span>More</span>
        </button>
      </nav>
      {more && (
        <div className="sheet-backdrop" onClick={() => setMore(false)}>
          <div className="sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grab" />
            {rest.map((k) => (
              <button
                key={k}
                className={`sheet-item${sh.active === k ? " on" : ""}`}
                onClick={() => {
                  setMore(false);
                  sh.go(k);
                }}
              >
                <NavIcon name={k} />
                <span>{NAV_LABELS[k]}</span>
              </button>
            ))}
            {sh.onLogout && (
              <button
                className="sheet-item danger"
                onClick={() => {
                  setMore(false);
                  sh.onLogout();
                }}
              >
                <NavIcon name="logout" />
                <span>Sign out</span>
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function AppNav() {
  useEffect(() => {
    document.body.classList.add("shell");
    return () => document.body.classList.remove("shell");
  }, []);
  return (
    <>
      <SideNav />
      <BottomNav />
    </>
  );
}

// Navigation set by <App> on every render (Back / Home buttons in the top bar).
let appNav = { onBack: null, onHome: null, atHome: true };

function Topbar({ company, onLogout, onEdit, subtitle }) {
  const nav = appNav;
  const showNav = !!company && !nav.atHome;
  return (
    <>
    {company && appShell.show && <AppNav />}
    <header className="topbar">
      <div className="topbar-row">
        <button
          className="topbar-co"
          onClick={() => company && nav.onHome && nav.onHome()}
          aria-label="Jobflow home"
          title={company ? "Home" : undefined}
        >
          <JobflowLogo size={40} />
          <div className="topbar-names">
            <JobflowWordmark />
            <div className="topbar-sub">{company ? company.name + (subtitle ? ` · ${subtitle}` : "") : "Quotes, job cards & invoices"}</div>
          </div>
        </button>
        <div className="topbar-actions">
          <InstallButton label="Install" />
          <ThemeToggle />
          {company && onEdit && (
              <button className="tb-btn" onClick={onEdit}>
                Settings
              </button>
            )}
          {company && (
            <button className="tb-btn" onClick={onLogout}>
              Sign out
            </button>
          )}
        </div>
      </div>
      {showNav && (
        <nav className="topbar-nav">
          <button className="nav-btn" onClick={() => nav.onBack && nav.onBack()}>
            <span aria-hidden="true">←</span> Back
          </button>
          <button className="nav-btn" onClick={() => nav.onHome && nav.onHome()}>
            <span aria-hidden="true">⌂</span> Home
          </button>
        </nav>
      )}
    </header>
    </>
  );
}

// ---------------- Logo picker (shared by setup + settings) ----------------
function LogoPicker({ value, onChange }) {
  const fileRef = useRef(null);
  function handleFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => onChange(reader.result);
    reader.readAsDataURL(file);
  }
  return (
    <div className="field">
      <label>Logo (optional)</label>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {value && (
          <img
            src={value}
            alt=""
            style={{ width: 44, height: 44, borderRadius: "50%", objectFit: "contain", border: "1px solid var(--line)" }}
          />
        )}
        <input ref={fileRef} type="file" accept="image/*" style={{ flex: 1 }} onChange={handleFile} />
      </div>
      <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => onChange(boltLogoPNG())}>
        ⚡ Use lightning bolt icon
      </button>
      {value && (
        <button
          type="button"
          className="btn btn-sm btn-quiet"
          style={{ marginTop: 8, marginLeft: 8 }}
          onClick={() => onChange(null)}
        >
          Remove logo
        </button>
      )}
    </div>
  );
}

// ---------------- Setup screen (creates a company row) ----------------
function Setup({ which, existingUsernames, onCreated }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [logo, setLogo] = useState(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleContinue() {
    if (!name.trim() || !username.trim() || !password) {
      setError("Company name, username and password are required.");
      return;
    }
    if (existingUsernames.some((u) => u.toLowerCase() === username.trim().toLowerCase())) {
      setError("That username is already used by the other company. Pick a different one.");
      return;
    }
    setSaving(true);
    const { error: insertError } = await supabase.from("companies").insert({
      name: name.trim(),
      address: address.trim(),
      email: email.trim(),
      phone: phone.trim(),
      logo,
      username: username.trim(),
      password,
      quote_counter: 1,
      invoice_counter: 1
    });
    setSaving(false);
    if (insertError) {
      setError("Couldn't save: " + insertError.message);
      return;
    }
    onCreated();
  }

  return (
    <>
      <Topbar company={null} />
      <div className="center-screen">
        <div className="panel" style={{ maxWidth: 440 }}>
          <h1>Set up your {which === "A" ? "first company" : "second company"}</h1>
          <p className="sub">
            {which === "A"
              ? "Let's get both companies set up. This takes a minute."
              : "Now the second company — its documents and login stay completely separate."}
          </p>
          <div className="field">
            <label>Company name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Alder & Co" />
          </div>
          <div className="field">
            <label>Address</label>
            <textarea rows={3} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, city, postcode, country" />
          </div>
          <div className="field-row">
            <div className="field">
              <label>Email</label>
              <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="billing@company.com" />
            </div>
            <div className="field">
              <label>Phone</label>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Optional" />
            </div>
          </div>
          <LogoPicker value={logo} onChange={setLogo} />
          <p className="hint" style={{ marginTop: -8, marginBottom: 16 }}>
            You can add banking details after setup, from "Edit logo" in the top bar.
          </p>
          <div className="field">
            <label>Login username</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. alder-admin" />
          </div>
          <div className="field">
            <label>Login password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Choose a password" />
          </div>
          <p className="hint">
            This keeps the two companies' data apart in the app — it isn't strong security (see the README), so don't reuse a sensitive password.
          </p>
          {error && <div className="error-msg">{error}</div>}
          <button className="btn btn-primary" style={{ width: "100%", marginTop: 10 }} disabled={saving} onClick={handleContinue}>
            {saving ? "Saving…" : which === "A" ? "Continue to second company" : "Finish setup"}
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------- Login ----------------
function Login({ companies, technicians, onLoggedIn }) {
  const [picked, setPicked] = useState(null);
  const [role, setRole] = useState("admin");
  const [showPw, setShowPw] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  if (!picked) {
    return (
      <AuthLayout>
          <div className="auth-card">
            <h1 className="pick-title">Choose a company to sign in</h1>
            <div className="company-tiles">
              {companies.map((c) => (
                <button key={c.id} className="company-tile" style={{ cursor: "pointer" }} onClick={() => setPicked(c)}>
                  {c.logo ? (
                    <img src={c.logo} alt="" />
                  ) : (
                    <div className="logo-fallback">{c.name.slice(0, 1).toUpperCase()}</div>
                  )}
                  <div className="tname">{c.name}</div>
                </button>
              ))}
            </div>
          </div>
      </AuthLayout>
    );
  }

  function submit() {
    // Usernames ignore capitals and spaces (phones often capitalise the first
    // letter). Passwords must match, but a stray space at the end is ignored.
    const u = username.trim().toLowerCase();
    const sameUser = (x) => (x || "").trim().toLowerCase() === u;
    const samePw = (x) => (x || "") === password || (x || "").trim() === password.trim();
    // A Super admin can sign in to every company; everyone else only to their own.
    const match =
      technicians.find((t) => t.company_id === picked.id && sameUser(t.username) && samePw(t.password)) ||
      technicians.find((t) => userRole(t) === "super_admin" && sameUser(t.username) && samePw(t.password));
    const matchRole = match ? userRole(match) : null;
    if (role === "admin") {
      // The company's main login is always the super admin.
      if (sameUser(picked.username) && samePw(picked.password)) {
        onLoggedIn({ role: "admin", superAdmin: true, company: picked, user: null });
        return;
      }
      if (match && (matchRole === "admin" || matchRole === "super_admin")) {
        onLoggedIn({ role: "admin", superAdmin: matchRole === "super_admin", company: picked, user: match });
        return;
      }
    } else if (match && matchRole === "technician") {
      onLoggedIn({ role: "technician", superAdmin: false, company: picked, technician: match, user: match });
      return;
    }
    setError("Incorrect username or password.");
  }

  return (
    <AuthLayout>
        <div className="panel auth-card">
          <h1>{picked.name}</h1>
          <p className="sub">Choose how you're signing in.</p>
          <div className="field">
            <label>Sign in as</label>
            <select
              value={role}
              onChange={(e) => {
                setRole(e.target.value);
                setError("");
              }}
            >
              <option value="admin">Admin</option>
              <option value="technician">Technician</option>
            </select>
          </div>
          <div className="field">
            <label>Username</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="username"
            />
          </div>
          <div className="field">
            <label>Password</label>
            <div className="pw-wrap">
              <input
                type={showPw ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submit()}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="current-password"
              />
              <button type="button" className="pw-eye" onClick={() => setShowPw((v) => !v)}>
                {showPw ? "Hide" : "Show"}
              </button>
            </div>
          </div>
          {error && <div className="error-msg">{error}</div>}
          <button className="btn btn-primary" style={{ width: "100%" }} onClick={submit}>
            Sign in
          </button>
          <button
            className="btn btn-quiet"
            style={{ width: "100%", marginTop: 8 }}
            onClick={() => {
              setPicked(null);
              setError("");
            }}
          >
            ← Choose a different company
          </button>
        </div>
    </AuthLayout>
  );
}

// ---------------- Settings (edit company / logo) ----------------
function Settings({ company, onSaved, onCancel, onLogout }) {
  const [name, setName] = useState(company.name);
  const [address, setAddress] = useState(company.address || "");
  const [email, setEmail] = useState(company.email || "");
  const [phone, setPhone] = useState(company.phone || "");
  const [logo, setLogo] = useState(company.logo || null);
  const [bankAccountHolder, setBankAccountHolder] = useState(company.bank_account_holder || "");
  const [bankName, setBankName] = useState(company.bank_name || "");
  const [bankAccountType, setBankAccountType] = useState(company.bank_account_type || "");
  const [bankBranchCode, setBankBranchCode] = useState(company.bank_branch_code || "");
  const [bankAccountNumber, setBankAccountNumber] = useState(company.bank_account_number || "");
  const [regNumber, setRegNumber] = useState(company.reg_number || "");
  const [tagline, setTagline] = useState(company.tagline || "");
  const [website, setWebsite] = useState(company.website || "");
  const [showWebsite, setShowWebsite] = useState(!!company.show_website);
  const [useProgress, setUseProgress] = useState(company.use_job_progress !== false);
  const [showReg, setShowReg] = useState(!!company.show_reg_number);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const { data, error } = await supabase
      .from("companies")
      .update({
        name: name.trim() || company.name,
        address: address.trim(),
        email: email.trim(),
        phone: phone.trim(),
        logo,
        bank_account_holder: bankAccountHolder.trim(),
        bank_name: bankName.trim(),
        bank_account_type: bankAccountType.trim(),
        bank_branch_code: bankBranchCode.trim(),
        bank_account_number: bankAccountNumber.trim(),
        reg_number: regNumber.trim(),
        show_reg_number: showReg,
        // Only sent once the tagline column exists (or a tagline is typed), so
        // Settings keeps saving before the SQL has been run.
        ...("tagline" in company || tagline.trim() ? { tagline: tagline.trim() } : {}),
        ...("website" in company || website.trim() || showWebsite ? { website: website.trim(), show_website: showWebsite } : {}),
        ...("use_job_progress" in company || !useProgress ? { use_job_progress: useProgress } : {})
      })
      .eq("id", company.id)
      .select()
      .single();
    setSaving(false);
    if (error) {
      alert(
        "Couldn't save: " +
          error.message +
          (/reg_number|tagline|website|use_job_progress/.test(error.message) ? "\n\nRun the latest SQL in Supabase first." : "")
      );
      return;
    }
    onSaved(data);
  }

  return (
    <>
      <Topbar company={company} onLogout={onLogout} />
      <div className="container" style={{ maxWidth: 520 }}>
        <h1 className="serif" style={{ fontSize: 21, margin: "0 0 20px" }}>
          Company details
        </h1>
        <LogoPicker value={logo} onChange={setLogo} />
        <div className="field">
          <label>Company name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label>Tagline (under the name on PDFs)</label>
          <input value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="e.g. Plumbing & Electrical Services" />
        </div>
        <div className="field">
          <label>Address</label>
          <textarea rows={3} value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        <div className="field-row">
          <div className="field">
            <label>Email</label>
            <input value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label>Phone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
        </div>
        <div className="form-section reg-box">
          <div className="switch-row">
            <div>
              <div className="switch-title">Company registration number</div>
              <div className="hint" style={{ margin: 0 }}>Show it on quotes and invoices</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showReg}
              aria-label="Show company registration number on quotes and invoices"
              className={`switch${showReg ? " on" : ""}`}
              onClick={() => setShowReg((v) => !v)}
            >
              <span />
            </button>
          </div>
          {showReg && (
            <div className="field" style={{ margin: "14px 0 0" }}>
              <label>Registration number</label>
              <input value={regNumber} onChange={(e) => setRegNumber(e.target.value)} placeholder="e.g. 2026/822006/07" />
            </div>
          )}
        </div>
        <div className="form-section reg-box">
          <div className="switch-row">
            <div>
              <div className="switch-title">Website</div>
              <div className="hint" style={{ margin: 0 }}>Show it on quotes, invoices and job cards</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showWebsite}
              aria-label="Show website on quotes, invoices and job cards"
              className={`switch${showWebsite ? " on" : ""}`}
              onClick={() => setShowWebsite((v) => !v)}
            >
              <span />
            </button>
          </div>
          {showWebsite && (
            <div className="field" style={{ margin: "14px 0 0" }}>
              <label>Website address</label>
              <input
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="e.g. hydroelectric.vercel.app"
                autoCapitalize="none"
                autoCorrect="off"
                inputMode="url"
              />
            </div>
          )}
        </div>
        <div className="form-section reg-box">
          <div className="switch-row">
            <div>
              <div className="switch-title">Job time stamps</div>
              <div className="hint" style={{ margin: 0 }}>Technicians tap “On site” and sign off jobs with the time recorded</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={useProgress}
              aria-label="Job time stamps"
              className={`switch${useProgress ? " on" : ""}`}
              onClick={() => setUseProgress((v) => !v)}
            >
              <span />
            </button>
          </div>
        </div>
        <h3 style={{ fontSize: "12.5px", textTransform: "uppercase", letterSpacing: "0.5px", color: "var(--ink-soft)", margin: "22px 0 12px", fontWeight: 600 }}>
          Banking details (shown on every quote &amp; invoice)
        </h3>
        <div className="field-row">
          <div className="field">
            <label>Account Holder</label>
            <input value={bankAccountHolder} onChange={(e) => setBankAccountHolder(e.target.value)} placeholder="e.g. Kabir Singh" />
          </div>
          <div className="field">
            <label>Bank Name</label>
            <input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Nedbank" />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>Account Type</label>
            <input value={bankAccountType} onChange={(e) => setBankAccountType(e.target.value)} placeholder="e.g. Current Account" />
          </div>
          <div className="field">
            <label>Branch Code</label>
            <input value={bankBranchCode} onChange={(e) => setBankBranchCode(e.target.value)} placeholder="e.g. 198765" />
          </div>
        </div>
        <div className="field">
          <label>Account Number</label>
          <input value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} placeholder="e.g. 1342914503" />
        </div>
        <div className="form-actions">
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={saving} onClick={save}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------- Admin section tabs (shared by document/job-card/technician screens) ----------------
// ---------------- Roles ----------------
// technician  = job cards only
// admin       = everything, except managing users
// super_admin = everything, including creating users and setting passwords
// The company's main login (from setup) is always a super admin.
const ROLE_LABELS = { technician: "Technician", admin: "Admin", super_admin: "Super admin" };
function userRole(u) {
  return u?.role && ROLE_LABELS[u.role] ? u.role : "technician";
}
// Set by <App> on every render so the tabs know whether to show "Users",
// and how many client calls are still open.
let currentUserIsSuperAdmin = false;
let openCallsCount = 0;

function AdminTabs({ active }) {
  // Navigation now lives in the sidebar / bottom bar; this shows the page title.
  if (active === "overview") return null;
  return (
    <header className="page-head">
      <h1>{NAV_LABELS[active] || ""}</h1>
      {PAGE_SUB[active] && <p>{PAGE_SUB[active]}</p>}
    </header>
  );
}

// ---------------- Dashboard ----------------
function Dashboard({ company, docs, onLogout, onEdit, onNew, onOpen, filter, setFilter, onSection }) {
  const filtered = docs.filter((d) => (filter === "all" ? true : d.type === filter));
  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        {onSection && <AdminTabs active="documents" onChange={onSection} />}
        <div className="toolbar">
          <div className="filters">
            {["all", "quote", "invoice"].map((f) => (
              <button key={f} className={`chip ${filter === f ? "active" : ""}`} onClick={() => setFilter(f)}>
                {f === "all" ? "All" : f === "quote" ? "Quotes" : "Invoices"}
              </button>
            ))}
          </div>
          <button className="btn btn-primary" onClick={onNew}>
            + New document
          </button>
        </div>
        {filtered.length === 0 ? (
          <div className="empty-state">
            <div className="big">Nothing here yet</div>
            <div>Create your first quote or invoice for {company.name}.</div>
          </div>
        ) : (
          <div className="doclist-wrap">
            <table className="doclist">
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Type</th>
                  <th>Client</th>
                  <th>Date</th>
                  <th>Status</th>
                  <th style={{ textAlign: "right" }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {filtered
                  .slice()
                  .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
                  .map((d) => {
                    const t = computeTotals(d.items, d.tax_enabled ? d.tax_rate : 0);
                    return (
                      <tr key={d.id} className="row" onClick={() => onOpen(d)}>
                        <td className="num-cell">{d.number}</td>
                        <td>
                          <span className={`type-pill ${d.type === "quote" ? "type-quote" : "type-invoice"}`}>
                            {d.type === "quote" ? "Quote" : "Invoice"}
                          </span>
                        </td>
                        <td>{d.client_name}</td>
                        <td>{fmtDate(d.issue_date)}</td>
                        <td>
                          <span className={`status-pill status-${d.status}`}>{d.status}</span>
                        </td>
                        <td className="amt-cell">R{money(t.total)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------- New / edit document form ----------------
function DocumentForm({ company, initial, onCancel, onSaved, onUpdated, onLogout, onEdit }) {
  const isEditing = !!initial.editingId;
  const [type, setType] = useState(initial.type);
  const [clientName, setClientName] = useState(initial.client.name);
  const [clientEmail, setClientEmail] = useState(initial.client.email);
  const [clientAddress, setClientAddress] = useState(initial.client.address);
  const [issueDate, setIssueDate] = useState(initial.issueDate);
  const [dueDate, setDueDate] = useState(initial.dueDate);
  const [items, setItems] = useState(initial.items);
  const [taxEnabled, setTaxEnabled] = useState(initial.taxEnabled !== undefined ? initial.taxEnabled : true);
  const [taxRate, setTaxRate] = useState(initial.taxRate);
  const [notes, setNotes] = useState(initial.notes);
  const [terms, setTerms] = useState(initial.terms);
  const [saving, setSaving] = useState(false);

  const totals = computeTotals(items, taxEnabled ? taxRate : 0);

  function updateItem(idx, field, value) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: value } : it)));
  }
  function addRow() {
    setItems((prev) => [...prev, { desc: "", qty: 1, price: 0 }]);
  }
  function removeRow(idx) {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  }

  async function save() {
    if (!clientName.trim()) {
      alert("Please add a client name before saving.");
      return;
    }
    let cleanItems = items.filter((it) => it.desc.trim() !== "" || Number(it.price) > 0);
    if (cleanItems.length === 0) cleanItems = [{ desc: "Item", qty: 1, price: 0 }];
    cleanItems = cleanItems.map((it) => ({ desc: it.desc, qty: Number(it.qty) || 0, price: Number(it.price) || 0 }));

    setSaving(true);

    if (isEditing) {
      const { data: updatedDoc, error: updateError } = await supabase
        .from("documents")
        .update({
          client_name: clientName.trim(),
          client_address: clientAddress.trim(),
          client_email: clientEmail.trim(),
          issue_date: issueDate,
          due_date: dueDate,
          items: cleanItems,
          tax_enabled: taxEnabled,
          tax_rate: taxEnabled ? Number(taxRate) || 0 : 0,
          notes: notes.trim(),
          terms: terms.trim()
        })
        .eq("id", initial.editingId)
        .select()
        .single();

      setSaving(false);
      if (updateError) {
        alert("Couldn't save: " + updateError.message);
        return;
      }
      onUpdated(updatedDoc);
      return;
    }

    const number = nextNumber(company, type);

    const { data: newDoc, error: insertError } = await supabase
      .from("documents")
      .insert({
        company_id: company.id,
        type,
        number,
        status: "draft",
        client_name: clientName.trim(),
        client_address: clientAddress.trim(),
        client_email: clientEmail.trim(),
        issue_date: issueDate,
        due_date: dueDate,
        items: cleanItems,
        tax_enabled: taxEnabled,
        tax_rate: taxEnabled ? Number(taxRate) || 0 : 0,
        notes: notes.trim(),
        terms: terms.trim(),
        converted_from_id: initial.convertedFromId || null,
        ...(initial.retainerId ? { retainer_id: initial.retainerId } : {})
      })
      .select()
      .single();

    if (insertError) {
      setSaving(false);
      alert("Couldn't save: " + insertError.message);
      return;
    }

    const counterField = type === "quote" ? "quote_counter" : "invoice_counter";
    const { data: updatedCompany } = await supabase
      .from("companies")
      .update({ [counterField]: (company[counterField] || 1) + 1 })
      .eq("id", company.id)
      .select()
      .single();

    if (initial.convertedFromId) {
      await supabase.from("documents").update({ status: "converted" }).eq("id", initial.convertedFromId);
    }

    setSaving(false);
    onSaved(newDoc, updatedCompany || company);
  }

  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        <div className="type-toggle">
          <button className={type === "quote" ? "active" : ""} disabled={isEditing} onClick={() => !isEditing && setType("quote")}>
            Quote
          </button>
          <button className={type === "invoice" ? "active" : ""} disabled={isEditing} onClick={() => !isEditing && setType("invoice")}>
            Invoice
          </button>
        </div>
        {isEditing && (
          <p className="hint" style={{ marginTop: -14, marginBottom: 18 }}>
            Editing {initial.number} — the type and number stay fixed once created.
          </p>
        )}

        <div className="form-section">
          <h3>Client</h3>
          <div className="field-row">
            <div className="field">
              <label>Client name</label>
              <input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="e.g. Northwind Traders" />
            </div>
            <div className="field">
              <label>Client email</label>
              <input value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} placeholder="Optional" />
            </div>
          </div>
          <div className="field">
            <label>Client address</label>
            <textarea rows={2} value={clientAddress} onChange={(e) => setClientAddress(e.target.value)} />
          </div>
        </div>

        <div className="form-section">
          <h3>Dates</h3>
          <div className="field-row">
            <div className="field">
              <label>Issue date</label>
              <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </div>
            <div className="field">
              <label>{type === "quote" ? "Valid until" : "Due date"}</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>
        </div>

        <div className="form-section">
          <h3>Line items</h3>
          <table className="items-table">
            <thead>
              <tr>
                <th>Description</th>
                <th>Qty</th>
                <th>Price</th>
                <th style={{ textAlign: "right" }}>Amount</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, idx) => (
                <tr key={idx}>
                  <td>
                    <input value={it.desc} placeholder="Description" onChange={(e) => updateItem(idx, "desc", e.target.value)} />
                  </td>
                  <td className="qty-col">
                    <input type="number" min="0" step="1" value={it.qty} onChange={(e) => updateItem(idx, "qty", e.target.value)} />
                  </td>
                  <td className="price-col">
                    <input type="number" min="0" step="0.01" value={it.price} onChange={(e) => updateItem(idx, "price", e.target.value)} />
                  </td>
                  <td className="amt-col">R{money((Number(it.qty) || 0) * (Number(it.price) || 0))}</td>
                  <td className="rm-col">
                    {items.length > 1 && (
                      <button className="rm-btn" onClick={() => removeRow(idx)}>
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="add-row-btn" onClick={addRow}>
            + Add line
          </button>

          <div className="totals-box">
            <div className="field" style={{ marginBottom: taxEnabled ? 10 : 0 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={taxEnabled}
                  onChange={(e) => setTaxEnabled(e.target.checked)}
                />
                Apply tax
              </label>
            </div>
            {taxEnabled && (
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Tax rate (%)</label>
                <input type="number" min="0" step="0.1" value={taxRate} style={{ width: 100 }} onChange={(e) => setTaxRate(e.target.value)} />
              </div>
            )}
            <div className="totals-row">
              <span>Subtotal</span>
              <span>R{money(totals.subtotal)}</span>
            </div>
            {taxEnabled && (
              <div className="totals-row">
                <span>Tax</span>
                <span>R{money(totals.tax)}</span>
              </div>
            )}
            <div className="totals-row grand">
              <span>Total</span>
              <span>R{money(totals.total)}</span>
            </div>
          </div>
        </div>

        <div className="form-section">
          <h3>Notes &amp; terms</h3>
          <div className="field">
            <label>Notes (shown on document)</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
          </div>
          <div className="field">
            <label>Terms</label>
            <textarea rows={2} value={terms} onChange={(e) => setTerms(e.target.value)} />
          </div>
        </div>

        <div className="form-actions">
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={saving} onClick={save}>
            {saving ? "Saving…" : isEditing ? "Save changes" : `Save ${type}`}
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------- View document ----------------
function DocumentView({ company, doc, onBack, onLogout, onEdit, onEditDoc, onChanged, onDeleted, onConvert, copyTargets = [], onCopied }) {
  const totals = computeTotals(doc.items, doc.tax_enabled ? doc.tax_rate : 0);
  const isQuote = doc.type === "quote";
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyTo, setCopyTo] = useState(copyTargets[0]?.id || "");
  const [copyType, setCopyType] = useState(doc.type);
  const [copying, setCopying] = useState(false);

  // Copy this quote/invoice into another company as a new draft with that
  // company's next number. The original stays exactly as it is.
  async function copyToCompany() {
    const target = copyTargets.find((c) => c.id === copyTo);
    if (!target) return;
    setCopying(true);
    try {
      // Read the target's counters fresh so two copies never get the same number.
      const { data: fresh, error: readErr } = await supabase.from("companies").select("*").eq("id", target.id).single();
      if (readErr) throw readErr;
      const number = nextNumber(fresh, copyType);
      const issue = todayISO();
      const { data: newDoc, error: insErr } = await supabase
        .from("documents")
        .insert({
          company_id: fresh.id,
          type: copyType,
          number,
          status: "draft",
          client_name: doc.client_name,
          client_address: doc.client_address || "",
          client_email: doc.client_email || "",
          issue_date: issue,
          due_date: plusDays(issue, 14),
          items: doc.items,
          tax_enabled: doc.tax_enabled,
          tax_rate: doc.tax_rate || 0,
          notes: doc.notes || "",
          terms: doc.terms || ""
        })
        .select()
        .single();
      if (insErr) throw insErr;
      const counterField = copyType === "quote" ? "quote_counter" : "invoice_counter";
      const { data: updatedTarget } = await supabase
        .from("companies")
        .update({ [counterField]: (fresh[counterField] || 1) + 1 })
        .eq("id", fresh.id)
        .select()
        .single();
      setCopyOpen(false);
      onCopied && onCopied(newDoc, updatedTarget || fresh);
    } catch (err) {
      alert("Couldn't copy: " + (err.message || String(err)));
    } finally {
      setCopying(false);
    }
  }
  const statusOptions = isQuote ? ["draft", "sent", "accepted", "declined"] : ["draft", "sent", "paid"];

  async function changeStatus(status) {
    const { data, error } = await supabase.from("documents").update({ status }).eq("id", doc.id).select().single();
    if (!error) onChanged(data);
  }

  async function del() {
    if (!confirm(`Delete ${doc.number}? This can't be undone.`)) return;
    const { error } = await supabase.from("documents").delete().eq("id", doc.id);
    if (!error) onDeleted(doc.id);
  }

  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        <div className="doc-actions">
          <div className="doc-actions-left">
            <button className="btn btn-quiet" onClick={onBack}>
              ← Back
            </button>
            <select className="btn btn-sm" style={{ padding: "7px 10px" }} value={doc.status} onChange={(e) => changeStatus(e.target.value)}>
              {statusOptions.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
            {isQuote && doc.status !== "converted" && (
              <button className="btn btn-sm" onClick={() => onConvert(doc)}>
                Convert to invoice
              </button>
            )}
            <button className="btn btn-sm" onClick={() => onEditDoc(doc)}>
              Edit
            </button>
            {copyTargets.length > 0 && (
              <button className="btn btn-sm" onClick={() => setCopyOpen((v) => !v)}>
                Copy to company
              </button>
            )}
          </div>
          <div className="doc-actions-left">
            <button className="btn btn-primary btn-sm" onClick={() => downloadPdf(doc, company)}>
              Download PDF
            </button>
            <button className="btn btn-sm btn-danger" onClick={del}>
              Delete
            </button>
          </div>
        </div>

        {copyOpen && (
          <div className="form-section copy-panel">
            <h3>Copy {doc.number} to another company</h3>
            <p className="hint" style={{ marginTop: 0 }}>
              Makes a new draft with the same client and items under the other company, with its own number, logo and
              details. This {isQuote ? "quote" : "invoice"} stays as it is.
            </p>
            <div className="field-row">
              <div className="field">
                <label>Copy to</label>
                <select value={copyTo} onChange={(e) => setCopyTo(e.target.value)}>
                  {copyTargets.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>As a</label>
                <select value={copyType} onChange={(e) => setCopyType(e.target.value)}>
                  <option value="quote">Quote</option>
                  <option value="invoice">Invoice</option>
                </select>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn btn-primary" disabled={copying || !copyTo} onClick={copyToCompany}>
                {copying ? "Copying…" : "Copy"}
              </button>
              <button className="btn btn-quiet" onClick={() => setCopyOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="sheet">
          <div className="sheet-head">
            <div>
              {company.logo && <img src={company.logo} alt="" />}
              <p className="sheet-co-name">{company.name}</p>
              <p className="sheet-co-addr">
                {company.address}
                {company.email ? "\n" + company.email : ""}
                {company.phone ? "\n" + company.phone : ""}
                {websiteLine(company) ? "\n" + websiteLine(company) : ""}
                {regNumberLine(company) ? "\n" + regNumberLine(company) : ""}
              </p>
            </div>
            <div>
              <p className="sheet-doc-title">{isQuote ? "Quote" : "Invoice"}</p>
              <div className="sheet-doc-meta">
                <div>
                  Number: <b>{doc.number}</b>
                </div>
                <div>
                  Issued: <b>{fmtDate(doc.issue_date)}</b>
                </div>
                <div>
                  {isQuote ? "Valid until" : "Due"}: <b>{fmtDate(doc.due_date)}</b>
                </div>
              </div>
            </div>
          </div>

          <div className="sheet-billto">
            <div className="label">Billed to</div>
            <div className="name">{doc.client_name}</div>
            <div className="addr">
              {doc.client_address}
              {doc.client_email ? "\n" + doc.client_email : ""}
            </div>
          </div>

          <table className="sheet-items">
            <thead>
              <tr>
                <th>Description</th>
                <th className="num">Qty</th>
                <th className="num">Price</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {doc.items.map((it, idx) => (
                <tr key={idx}>
                  <td>{it.desc}</td>
                  <td className="num">{it.qty}</td>
                  <td className="num">R{money(it.price)}</td>
                  <td className="num">R{money(it.qty * it.price)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="totals-box">
            <div className="totals-row">
              <span>Subtotal</span>
              <span>R{money(totals.subtotal)}</span>
            </div>
            {doc.tax_enabled && (
              <div className="totals-row">
                <span>Tax ({doc.tax_rate}%)</span>
                <span>R{money(totals.tax)}</span>
              </div>
            )}
            <div className="totals-row grand">
              <span>Total</span>
              <span>R{money(totals.total)}</span>
            </div>
          </div>

          {(hasBankDetails(company) || doc.notes || doc.terms) && (
            <div className="sheet-notes">
              {hasBankDetails(company) && (
                <div>
                  <b>Banking details:</b>
                  <div>
                    {bankDetailsLines(company).map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </div>
                </div>
              )}
              {doc.notes && (
                <div style={{ marginTop: 6 }}>
                  <b>Notes:</b> {doc.notes}
                </div>
              )}
              {doc.terms && (
                <div style={{ marginTop: 6 }}>
                  <b>Terms:</b> {doc.terms}
                </div>
              )}
            </div>
          )}
          <div className="sheet-footer">Thank you for the opportunity to work with you.</div>
        </div>
      </div>
    </>
  );
}

// ---------------- Reusable line-items editor (quote/invoice items, spares needed, spares used) ----------------
function LineItemsEditor({ items, onChange }) {
  function updateItem(idx, field, value) {
    onChange(items.map((it, i) => (i === idx ? { ...it, [field]: value } : it)));
  }
  function addRow() {
    onChange([...items, { desc: "", qty: 1, price: 0 }]);
  }
  function removeRow(idx) {
    onChange(items.filter((_, i) => i !== idx));
  }
  return (
    <>
      <table className="items-table">
        <thead>
          <tr>
            <th>Description</th>
            <th>Qty</th>
            <th>Price</th>
            <th style={{ textAlign: "right" }}>Amount</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, idx) => (
            <tr key={idx}>
              <td>
                <input value={it.desc} placeholder="Description" onChange={(e) => updateItem(idx, "desc", e.target.value)} />
              </td>
              <td className="qty-col">
                <input type="number" min="0" step="1" value={it.qty} onChange={(e) => updateItem(idx, "qty", e.target.value)} />
              </td>
              <td className="price-col">
                <input type="number" min="0" step="0.01" value={it.price} onChange={(e) => updateItem(idx, "price", e.target.value)} />
              </td>
              <td className="amt-col">R{money((Number(it.qty) || 0) * (Number(it.price) || 0))}</td>
              <td className="rm-col">
                {items.length > 1 && (
                  <button type="button" className="rm-btn" onClick={() => removeRow(idx)}>
                    ×
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="add-row-btn" onClick={addRow}>
        + Add line
      </button>
    </>
  );
}

// ---------------- Job card form (create/edit; used by technicians and admin) ----------------
function JobCardForm({ company, technician, initial, prefill, assignOptions, onCancel, onSaved, onLogout, subtitle }) {
  const isEditing = !!initial;
  const start = initial || prefill || null;
  const [id] = useState(() => initial?.id || crypto.randomUUID());
  const [clientName, setClientName] = useState(start?.client_name || "");
  const [siteAddress, setSiteAddress] = useState(start?.site_address || "");
  const [description, setDescription] = useState(start?.description || "");
  const [assignedId, setAssignedId] = useState(technician ? technician.id : "");
  const [sparesNeeded, setSparesNeeded] = useState(initial?.spares_needed?.length ? initial.spares_needed : [{ desc: "", qty: 1, price: 0 }]);
  const [sparesUsed, setSparesUsed] = useState(initial?.spares_used?.length ? initial.spares_used : [{ desc: "", qty: 1, price: 0 }]);
  const [notes, setNotes] = useState(initial?.notes || "");
  const [photos, setPhotos] = useState(initial?.photos || []);
  const [receipts, setReceipts] = useState(initial?.receipts || []);
  const [removedReceiptPaths, setRemovedReceiptPaths] = useState([]);
  const receiptCameraRef = useRef(null);
  const receiptFileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleFiles(e) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploading(true);
    const uploaded = [];
    for (const rawFile of files) {
      const file = await prepareImageForUpload(rawFile);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${company.id}/${id}/${Date.now()}-${safeName}`;
      const { error } = await supabase.storage.from("job-photos").upload(path, file, { contentType: file.type || undefined });
      if (!error) {
        const { data } = supabase.storage.from("job-photos").getPublicUrl(path);
        uploaded.push({ path, url: data.publicUrl, type: file.type });
      } else {
        alert("Upload failed for " + rawFile.name + ": " + error.message);
      }
    }
    setPhotos((prev) => [...prev, ...uploaded]);
    setUploading(false);
    e.target.value = "";
  }

  async function removePhoto(idx) {
    const photo = photos[idx];
    setPhotos((prev) => prev.filter((_, i) => i !== idx));
    if (photo?.path) {
      try {
        await supabase.storage.from("job-photos").remove([photo.path]);
      } catch (e) {}
    }
  }

  async function handleReceiptFiles(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;
    setUploading(true);
    const uploaded = [];
    for (const rawFile of files) {
      const file = await prepareImageForUpload(rawFile);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "receipt.jpg";
      const path = `${company.id}/${id}/receipts/${Date.now()}-${safeName}`;
      const { error } = await supabase.storage.from("job-photos").upload(path, file, { contentType: file.type || undefined });
      if (error) {
        alert("Upload failed for " + file.name + ": " + error.message);
        continue;
      }
      const { data } = supabase.storage.from("job-photos").getPublicUrl(path);
      uploaded.push({
        path,
        url: data.publicUrl,
        name: file.name,
        type: file.type,
        uploaded_at: new Date().toISOString(),
        uploaded_by: technician ? technician.name : "Admin"
      });
    }
    setReceipts((prev) => [...prev, ...uploaded]);
    setUploading(false);
  }

  function removeReceipt(idx) {
    const r = receipts[idx];
    setReceipts((prev) => prev.filter((_, i) => i !== idx));
    // The file itself is only deleted once the job card is saved, so
    // pressing Cancel doesn't leave the saved card pointing at a missing file.
    if (r?.path) setRemovedReceiptPaths((prev) => [...prev, r.path]);
  }

  function cleanSpares(list) {
    return list
      .filter((it) => it.desc.trim() !== "" || Number(it.price) > 0)
      .map((it) => ({ desc: it.desc, qty: Number(it.qty) || 0, price: Number(it.price) || 0 }));
  }

  async function save() {
    if (!clientName.trim()) {
      alert("Please add a client / site name before saving.");
      return;
    }
    setSaving(true);
    const payload = {
      client_name: clientName.trim(),
      site_address: siteAddress.trim(),
      description: description.trim(),
      spares_needed: cleanSpares(sparesNeeded),
      spares_used: cleanSpares(sparesUsed),
      photos,
      receipts,
      notes: notes.trim()
    };

    let result;
    if (isEditing) {
      result = await supabase.from("job_cards").update(payload).eq("id", initial.id).select().single();
    } else {
      result = await supabase
        .from("job_cards")
        .insert({
          id,
          company_id: company.id,
          ...(() => {
            const who = (assignOptions || []).find((t) => t.id === assignedId) || technician;
            return { technician_id: who ? who.id : null, technician_name: who ? who.name : "" };
          })(),
          status: "open",
          ...(prefill && prefill.retainer_id ? { retainer_id: prefill.retainer_id } : {}),
          ...(prefill && prefill.service_call_id ? { service_call_id: prefill.service_call_id } : {}),
          ...payload
        })
        .select()
        .single();
    }
    setSaving(false);
    if (result.error) {
      alert("Couldn't save: " + result.error.message);
      return;
    }
    if (removedReceiptPaths.length) {
      try {
        await supabase.storage.from("job-photos").remove(removedReceiptPaths);
      } catch (e) {}
    }
    onSaved(result.data);
  }

  return (
    <>
      <Topbar company={company} onLogout={onLogout} subtitle={subtitle} />
      <div className="container">
        <div className="form-section">
          <h3>Job details</h3>
          {prefill && prefill.service_call_id && (
            <div className="banner" style={{ marginBottom: 14 }}>
              From client call {callRef(prefill.service_call_id)}. Saving this links the call to the job card.
            </div>
          )}
          {!isEditing && assignOptions && assignOptions.length > 0 && (
            <div className="field">
              <label>Assign to</label>
              <select value={assignedId} onChange={(e) => setAssignedId(e.target.value)}>
                {!assignOptions.some((t) => t.id === assignedId) && <option value={assignedId}>{technician ? technician.name : "Unassigned"}</option>}
                {assignOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {userRole(t) !== "technician" ? ` (${ROLE_LABELS[userRole(t)].toLowerCase()})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label>Client / site name</label>
            <input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="e.g. Sonata Complex" />
          </div>
          <div className="field">
            <label>Site address</label>
            <textarea rows={2} value={siteAddress} onChange={(e) => setSiteAddress(e.target.value)} placeholder="Where the job is" />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Job description</label>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What needs to be done" />
          </div>
        </div>

        <div className="form-section">
          <h3>Photos</h3>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
            {photos.map((p, idx) => (
              <div key={idx} style={{ position: "relative", width: 84, height: 84 }}>
                <StoredImage
                  item={p}
                  style={{ width: 84, height: 84, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }}
                />
                <button
                  type="button"
                  onClick={() => removePhoto(idx)}
                  style={{
                    position: "absolute",
                    top: -8,
                    right: -8,
                    width: 22,
                    height: 22,
                    borderRadius: "50%",
                    border: "1px solid var(--line)",
                    background: "#fff",
                    color: "var(--warn)",
                    fontSize: 14,
                    lineHeight: 1,
                    cursor: "pointer"
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <input type="file" accept="image/*" multiple onChange={handleFiles} disabled={uploading} />
          {uploading && <p className="hint">Uploading…</p>}
        </div>

        <div className="form-section">
          <h3>Spares needed (for the quote)</h3>
          <LineItemsEditor items={sparesNeeded} onChange={setSparesNeeded} />
        </div>

        <div className="form-section">
          <h3>Spares used (for the invoice)</h3>
          <LineItemsEditor items={sparesUsed} onChange={setSparesUsed} />
        </div>

        <div className="form-section">
          <h3>Receipts for spares bought</h3>
          <p className="hint" style={{ marginTop: 0, marginBottom: 12 }}>
            Scan the slip from the hardware store for any spares you bought for this job.
          </p>
          {receipts.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
              {receipts.map((r, idx) => {
                const isPdf = r.type === "application/pdf" || /\.pdf$/i.test(r.name || r.path || "");
                return (
                  <div key={r.path || idx} style={{ position: "relative", width: 84, height: 84 }}>
                    <a href={r.url} target="_blank" rel="noreferrer">
                      {isPdf ? (
                        <div style={{ width: 84, height: 84, borderRadius: 6, border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, color: "var(--ink-soft)", background: "var(--paper-alt)" }}>
                          PDF
                        </div>
                      ) : (
                        <StoredImage item={r} alt="Receipt" style={{ width: 84, height: 84, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }} />
                      )}
                    </a>
                    <button
                      type="button"
                      onClick={() => removeReceipt(idx)}
                      style={{ position: "absolute", top: -8, right: -8, width: 22, height: 22, borderRadius: "50%", border: "1px solid var(--line)", background: "#fff", color: "var(--warn)", fontSize: 14, lineHeight: 1, cursor: "pointer" }}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm btn-primary" disabled={uploading} onClick={() => receiptCameraRef.current?.click()}>
              Scan receipt
            </button>
            <button type="button" className="btn btn-sm" disabled={uploading} onClick={() => receiptFileRef.current?.click()}>
              Upload file
            </button>
          </div>
          <input ref={receiptCameraRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={handleReceiptFiles} />
          <input ref={receiptFileRef} type="file" accept="image/*,application/pdf" multiple style={{ display: "none" }} onChange={handleReceiptFiles} />
          {uploading && <p className="hint">Uploading…</p>}
        </div>

        <div className="form-section">
          <h3>Notes</h3>
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--line-strong)", borderRadius: 5, background: "var(--paper)" }} />
        </div>

        <div className="form-actions">
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={saving || uploading} onClick={save}>
            {saving ? "Saving…" : "Save job card"}
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------- Job card list ----------------
function JobCardList({ company, jobCards, isAdmin, me, onLogout, onEdit, onNew, onOpen, onSection }) {
  const [mine, setMine] = useState(!isAdmin && !!me);
  const shown = mine && me ? jobCards.filter((jc) => jc.technician_id === me.id) : jobCards;
  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={isAdmin ? onEdit : undefined} />
      <div className="container">
        {isAdmin && <AdminTabs active="jobcards" onChange={onSection} />}
        <div className="toolbar">
          {me ? (
            <div className="filters">
              <button className={`chip${mine ? " active" : ""}`} onClick={() => setMine(true)}>
                My jobs
              </button>
              <button className={`chip${!mine ? " active" : ""}`} onClick={() => setMine(false)}>
                All
              </button>
            </div>
          ) : (
            <div />
          )}
          <button className="btn btn-primary" onClick={onNew}>
            + New job card
          </button>
        </div>
        {shown.length === 0 ? (
          <div className="empty-state">
            <div className="big">{mine ? "No jobs assigned to you" : "No job cards yet"}</div>
            <div>{mine ? "Jobs the office assigns to you will show here." : `Create the first one for ${company.name}.`}</div>
          </div>
        ) : (
          <div className="doclist-wrap">
            <table className="doclist">
              <thead>
                <tr>
                  <th>Client / site</th>
                  <th>Technician</th>
                  <th>Date</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {shown
                  .slice()
                  .sort((a, b) => {
                    // Unfinished jobs first, newest first within each group.
                    const done = (x) => (x.completed_at ? 1 : 0);
                    return done(a) - done(b) || new Date(b.created_at) - new Date(a.created_at);
                  })
                  .map((jc) => (
                    <tr key={jc.id} className="row" onClick={() => onOpen(jc)}>
                      <td>{jc.client_name}</td>
                      <td>{jc.technician_name || "—"}</td>
                      <td>{fmtDate(jc.created_at ? jc.created_at.slice(0, 10) : "")}</td>
                      <td>
                        <span className={`status-pill status-${jc.status === "open" ? "draft" : jc.status === "quoted" ? "sent" : jc.status === "invoiced" ? "paid" : "draft"}`}>
                          {jc.status}
                        </span>
                      </td>
                      <td>
                        {company.use_job_progress !== false && (
                          <span className={`status-pill ${STAGE_PILL[jobStage(jc)]}`}>{STAGE_LABEL[jobStage(jc)]}</span>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------- Receipts for spares bought (admin only) ----------------
function ReceiptsPanel({ company, jobCard, onChanged }) {
  const [busy, setBusy] = useState(false);
  const receipts = jobCard.receipts || [];
  const cameraRef = useRef(null);
  const fileRef = useRef(null);

  async function saveList(list) {
    const { data, error } = await supabase.from("job_cards").update({ receipts: list }).eq("id", jobCard.id).select().single();
    if (error) {
      alert("Couldn't save receipts: " + error.message);
      return false;
    }
    onChanged(data);
    return true;
  }

  async function handleFiles(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setBusy(true);
    const added = [];
    for (const rawFile of files) {
      const file = await prepareImageForUpload(rawFile);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "receipt.jpg";
      const path = `${company.id}/${jobCard.id}/receipts/${Date.now()}-${safeName}`;
      const { error } = await supabase.storage.from("job-photos").upload(path, file, { contentType: file.type || undefined });
      if (error) {
        alert("Upload failed for " + file.name + ": " + error.message);
        continue;
      }
      const { data } = supabase.storage.from("job-photos").getPublicUrl(path);
      added.push({ path, url: data.publicUrl, name: file.name, type: file.type, uploaded_at: new Date().toISOString(), uploaded_by: "Admin" });
    }
    if (added.length) await saveList([...receipts, ...added]);
    setBusy(false);
  }

  async function remove(idx) {
    if (!confirm("Remove this receipt?")) return;
    const r = receipts[idx];
    setBusy(true);
    const ok = await saveList(receipts.filter((_, i) => i !== idx));
    if (ok && r?.path) {
      try {
        await supabase.storage.from("job-photos").remove([r.path]);
      } catch (e) {}
    }
    setBusy(false);
  }

  return (
    <div className="sheet" style={{ marginTop: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <div>
          <h3 style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--ink-soft)", margin: 0 }}>Receipts for spares bought</h3>
          <p className="hint" style={{ margin: "4px 0 0" }}>Added by technicians or admin. Not included on the job card PDF.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => cameraRef.current?.click()}>
            Scan receipt
          </button>
          <button className="btn btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            Upload file
          </button>
        </div>
      </div>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={handleFiles} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple style={{ display: "none" }} onChange={handleFiles} />
      {busy && <p className="hint">Working…</p>}
      {receipts.length === 0 ? (
        <p className="hint">No receipts yet.</p>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {receipts.map((r, idx) => {
            const isPdf = r.type === "application/pdf" || /\.pdf$/i.test(r.name || r.path);
            return (
              <div key={r.path || idx} style={{ position: "relative", width: 100 }}>
                <a href={r.url} target="_blank" rel="noreferrer">
                  {isPdf ? (
                    <div style={{ width: 100, height: 100, borderRadius: 6, border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, color: "var(--ink-soft)", background: "var(--paper-alt)" }}>
                      PDF
                    </div>
                  ) : (
                    <StoredImage item={r} alt="Receipt" style={{ width: 100, height: 100, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }} />
                  )}
                </a>
                <div className="hint" style={{ fontSize: 11 }}>
                  {r.uploaded_at ? fmtDate(r.uploaded_at.slice(0, 10)) : ""}
                  {r.uploaded_by ? ` · ${r.uploaded_by}` : ""}
                </div>
                <button
                  type="button"
                  onClick={() => remove(idx)}
                  disabled={busy}
                  style={{ position: "absolute", top: -8, right: -8, width: 22, height: 22, borderRadius: "50%", border: "1px solid var(--line)", background: "#fff", color: "var(--warn)", fontSize: 14, lineHeight: 1, cursor: "pointer" }}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------- Job card detail view ----------------
// ---------------- Job progress: on site → complete & sign off ----------------
function fmtTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-ZA", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function fmtDuration(fromIso, toIso) {
  if (!fromIso || !toIso) return "";
  const mins = Math.max(0, Math.round((new Date(toIso) - new Date(fromIso)) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
}
function jobStage(jc) {
  if (jc.completed_at) return "completed";
  if (jc.arrived_at) return "on_site";
  return "assigned";
}
const STAGE_LABEL = { assigned: "Assigned", on_site: "On site", completed: "Completed" };
const STAGE_PILL = { assigned: "status-draft", on_site: "status-converted", completed: "status-paid" };

// Finger/mouse signature box. Gives back a PNG data URL, or "" when cleared.
function SignaturePad({ value, onChange, label }) {
  const ref = useRef(null);
  const drawing = useRef(false);
  const last = useRef(null);
  const [hasInk, setHasInk] = useState(!!value);

  useEffect(() => {
    const c = ref.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    if (value) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, w, h);
      img.src = value;
    }
  }, []);

  function pos(e) {
    const r = ref.current.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function down(e) {
    e.preventDefault();
    ref.current.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = pos(e);
  }
  function move(e) {
    if (!drawing.current) return;
    e.preventDefault();
    const p = pos(e);
    const ctx = ref.current.getContext("2d");
    ctx.strokeStyle = "#10293D";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    if (!hasInk) setHasInk(true);
  }
  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    onChange(ref.current.toDataURL("image/png"));
  }
  function clear() {
    const c = ref.current;
    const ctx = c.getContext("2d");
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.restore();
    setHasInk(false);
    onChange("");
  }
  return (
    <div className="sig">
      <div className="sig-head">
        <label>{label}</label>
        <button type="button" className="btn btn-sm btn-quiet" onClick={clear}>
          Clear
        </button>
      </div>
      <canvas
        ref={ref}
        className="sig-pad"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
      />
      {!hasInk && <div className="sig-hint">Sign here with your finger</div>}
    </div>
  );
}

function getPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });
}

async function syncCallStatus(jobCard, status) {
  if (!jobCard.service_call_id) return;
  try {
    await supabase.from("service_calls").update({ status, updated_at: new Date().toISOString() }).eq("id", jobCard.service_call_id);
  } catch (e) {}
}

function JobProgress({ jobCard, canAct, isAdmin, me, onChanged }) {
  const stage = jobStage(jobCard);
  const [busy, setBusy] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [workDone, setWorkDone] = useState(jobCard.work_done || "");
  const [spares, setSpares] = useState(jobCard.spares_used?.length ? jobCard.spares_used : [{ desc: "", qty: 1, price: 0 }]);
  const [techSig, setTechSig] = useState("");
  const [clientName, setClientName] = useState(jobCard.client_sign_name || "");
  const [clientSig, setClientSig] = useState("");
  const [err, setErr] = useState("");
  const [, tick] = useState(0);
  const [editingTimes, setEditingTimes] = useState(false);
  const toLocal = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const [arrivedEdit, setArrivedEdit] = useState(toLocal(jobCard.arrived_at));
  const [completedEdit, setCompletedEdit] = useState(toLocal(jobCard.completed_at));

  async function saveTimes() {
    const a = arrivedEdit ? new Date(arrivedEdit).toISOString() : null;
    const c = completedEdit ? new Date(completedEdit).toISOString() : null;
    if (a && c && new Date(c) < new Date(a)) {
      alert("The completed time can't be before the on-site time.");
      return;
    }
    if (c && !jobCard.tech_signature && !confirm("This job hasn't been signed off by the technician. Mark it completed anyway?")) return;
    setBusy(true);
    const data = await update({
      arrived_at: a,
      completed_at: c,
      times_edited: true,
      times_edited_by: me ? me.name : "Admin"
    });
    setBusy(false);
    if (data) {
      setEditingTimes(false);
      await syncCallStatus(data, c ? "done" : a ? "in_progress" : "assigned");
    }
  }

  const editedNote = jobCard.times_edited ? (
    <p className="hint edited-note">Times adjusted by {jobCard.times_edited_by || "the office"}.</p>
  ) : null;

  const timeEditor =
    isAdmin && editingTimes ? (
      <div className="time-editor">
        <div className="field-row">
          <div className="field">
            <label>On site</label>
            <input type="datetime-local" value={arrivedEdit} onChange={(e) => setArrivedEdit(e.target.value)} />
          </div>
          <div className="field">
            <label>Completed</label>
            <input type="datetime-local" value={completedEdit} onChange={(e) => setCompletedEdit(e.target.value)} />
          </div>
        </div>
        <p className="hint" style={{ marginTop: 0 }}>Leave a box empty to clear that time. Changes are marked as adjusted by you.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={saveTimes}>
            {busy ? "Saving…" : "Save times"}
          </button>
          <button className="btn btn-sm btn-quiet" onClick={() => setEditingTimes(false)}>
            Cancel
          </button>
        </div>
      </div>
    ) : null;

  const editTimesBtn =
    isAdmin && !editingTimes ? (
      <button className="btn btn-sm btn-quiet" onClick={() => setEditingTimes(true)}>
        Edit times
      </button>
    ) : null;

  useEffect(() => {
    if (stage !== "on_site") return;
    const t = setInterval(() => tick((x) => x + 1), 60000);
    return () => clearInterval(t);
  }, [stage]);

  async function update(fields) {
    const { data, error } = await supabase.from("job_cards").update(fields).eq("id", jobCard.id).select().single();
    if (error) {
      alert(
        "Couldn't save: " +
          error.message +
          (/arrived_at|completed_at|work_done|signature/.test(error.message) ? "\n\nRun the latest job-progress SQL in Supabase first." : "")
      );
      return null;
    }
    onChanged(data);
    return data;
  }

  async function onSite() {
    setBusy(true);
    const where = await getPosition();
    const data = await update({
      arrived_at: new Date().toISOString(),
      arrived_lat: where ? where.lat : null,
      arrived_lng: where ? where.lng : null
    });
    if (data) await syncCallStatus(data, "in_progress");
    setBusy(false);
  }

  async function signOff() {
    setErr("");
    if (!workDone.trim()) return setErr("Please describe the work done.");
    if (!techSig) return setErr("Please sign as the technician.");
    setBusy(true);
    const used = spares
      .filter((it) => (it.desc || "").trim() !== "")
      .map((it) => ({ desc: it.desc.trim(), qty: Number(it.qty) || 0, price: Number(it.price) || 0 }));
    const data = await update({
      work_done: workDone.trim(),
      spares_used: used,
      tech_signature: techSig,
      signed_by: me ? me.name : jobCard.technician_name || "",
      client_sign_name: clientName.trim(),
      client_signature: clientSig || null,
      completed_at: new Date().toISOString()
    });
    if (data) {
      await syncCallStatus(data, "done");
      setCompleting(false);
    }
    setBusy(false);
  }

  async function reopen() {
    if (!confirm("Reopen this job? The sign-off and completion time will be cleared.")) return;
    const data = await update({ completed_at: null, tech_signature: null, client_signature: null });
    if (data) await syncCallStatus(data, "in_progress");
  }

  if (stage === "completed") {
    return (
      <div className="form-section progress-box done">
        <div className="progress-top">
          <span className={`status-pill ${STAGE_PILL.completed}`}>Completed</span>
          {isAdmin && (
            <div style={{ display: "flex", gap: 4 }}>
              {editTimesBtn}
              <button className="btn btn-sm btn-quiet" onClick={reopen}>
                Reopen
              </button>
            </div>
          )}
        </div>
        {timeEditor}
        <div className="progress-grid">
          <div>
            <span>On site</span>
            <b>{fmtTime(jobCard.arrived_at)}</b>
          </div>
          <div>
            <span>Completed</span>
            <b>{fmtTime(jobCard.completed_at)}</b>
          </div>
          {jobCard.arrived_at && (
            <div>
              <span>Time on site</span>
              <b>{fmtDuration(jobCard.arrived_at, jobCard.completed_at)}</b>
            </div>
          )}
        </div>
        {editedNote}
        <div className="sig-row">
          {jobCard.tech_signature && (
            <div>
              <img src={jobCard.tech_signature} alt="Technician signature" />
              <span>{jobCard.signed_by || jobCard.technician_name || "Technician"}</span>
            </div>
          )}
          {jobCard.client_signature && (
            <div>
              <img src={jobCard.client_signature} alt="Client signature" />
              <span>{jobCard.client_sign_name || "Client"}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (stage === "assigned") {
    return (
      <div className="form-section progress-box">
        <div className="progress-top">
          <span className={`status-pill ${STAGE_PILL.assigned}`}>Assigned{jobCard.technician_name ? ` to ${jobCard.technician_name}` : ""}</span>
          {editTimesBtn}
        </div>
        {timeEditor}
        {canAct ? (
          <>
            <button className="btn btn-primary progress-big" disabled={busy} onClick={onSite}>
              {busy ? "Saving…" : "I'm on site"}
            </button>
            <p className="hint" style={{ marginBottom: 0 }}>Tap when you arrive. It records the time (and your location if your phone allows).</p>
          </>
        ) : (
          <p className="hint" style={{ margin: "8px 0 0" }}>Waiting for the technician to arrive on site.</p>
        )}
      </div>
    );
  }

  // on site
  return (
    <div className="form-section progress-box live">
      <div className="progress-top">
        <span className={`status-pill ${STAGE_PILL.on_site}`}>On site</span>
        <span className="hint" style={{ margin: 0 }}>
          since {fmtTime(jobCard.arrived_at)} · {fmtDuration(jobCard.arrived_at, new Date().toISOString())}
        </span>
        {editTimesBtn}
      </div>
      {timeEditor}
      {editedNote}
      {!canAct ? (
        <p className="hint" style={{ margin: "8px 0 0" }}>The technician is working on this job.</p>
      ) : !completing ? (
        <button className="btn btn-primary progress-big" onClick={() => setCompleting(true)}>
          Complete job
        </button>
      ) : (
        <div className="complete-form">
          <div className="field">
            <label>Work done</label>
            <textarea rows={4} value={workDone} onChange={(e) => setWorkDone(e.target.value)} placeholder="What you found and what you did" />
          </div>
          <div className="field">
            <label>Spares used</label>
            {spares.map((it, i) => (
              <div key={i} className="spare-row">
                <input
                  value={it.desc}
                  placeholder="e.g. 15mm drain valve"
                  onChange={(e) => setSpares(spares.map((x, j) => (j === i ? { ...x, desc: e.target.value } : x)))}
                />
                <input
                  type="number"
                  min="0"
                  inputMode="decimal"
                  value={it.qty}
                  aria-label="Quantity"
                  onChange={(e) => setSpares(spares.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))}
                />
                <button type="button" className="rm-btn" aria-label="Remove" onClick={() => setSpares(spares.length > 1 ? spares.filter((_, j) => j !== i) : [{ desc: "", qty: 1, price: 0 }])}>
                  ×
                </button>
              </div>
            ))}
            <button type="button" className="add-row-btn" onClick={() => setSpares([...spares, { desc: "", qty: 1, price: 0 }])}>
              + Add spare
            </button>
          </div>
          <SignaturePad label={`Technician signature${me ? ` (${me.name})` : ""}`} value="" onChange={setTechSig} />
          <div className="field" style={{ marginTop: 14 }}>
            <label>Client name (optional)</label>
            <input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Person on site who checked the work" />
          </div>
          <SignaturePad label="Client signature (optional)" value="" onChange={setClientSig} />
          {err && <div className="error-msg" style={{ marginTop: 12 }}>{err}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
            <button className="btn btn-primary" disabled={busy} onClick={signOff}>
              {busy ? "Saving…" : "Sign off job"}
            </button>
            <button className="btn btn-quiet" onClick={() => setCompleting(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function JobCardView({ company, jobCard, isAdmin, me, onBack, onLogout, onEdit, onEditCard, onDeleted, onConvert, onChanged, subtitle }) {
  const [pdfBusy, setPdfBusy] = useState(false);
  async function downloadPdfClick() {
    setPdfBusy(true);
    const result = await downloadJobCardPdf(jobCard, company);
    setPdfBusy(false);
    if (!isAdmin || !result.ok || result.photosTotal === 0) return;
    if (result.photosIncluded < result.photosTotal) {
      alert("Not every photo made it into the PDF, so the photos have been kept on the server. Try downloading again when your connection is better.");
      return;
    }
    const n = result.photosTotal;
    const ok = confirm(
      `The PDF was downloaded with all ${n} photo${n > 1 ? "s" : ""}.\n\n` +
        "First check the PDF saved to your phone and the photos look right.\n\n" +
        "Delete these photos from Supabase to free up space? This can't be undone, and later PDF downloads won't include them. Receipts are kept."
    );
    if (!ok) return;
    await deletePhotosFromServer();
  }

  async function deletePhotosFromServer() {
    const list = jobCard.photos || [];
    setPdfBusy(true);
    // Update the job card first: if that fails, no files get deleted.
    const { data, error } = await supabase
      .from("job_cards")
      .update({
        photos: [],
        photos_removed_at: new Date().toISOString(),
        photos_removed_count: (jobCard.photos_removed_count || 0) + list.length
      })
      .eq("id", jobCard.id)
      .select()
      .single();
    if (error) {
      setPdfBusy(false);
      alert("Couldn't remove the photos: " + error.message + "\n\nIf this mentions photos_removed_at, run the latest SQL migration in Supabase first.");
      return;
    }
    const paths = list.map((p) => p.path).filter(Boolean);
    if (paths.length) {
      const { error: storageError } = await supabase.storage.from("job-photos").remove(paths);
      if (storageError) console.warn("Some photo files may not have been deleted:", storageError);
    }
    setPdfBusy(false);
    onChanged(data);
  }
  async function del() {
    if (!confirm("Delete this job card? This can't be undone.")) return;
    const filePaths = [...(jobCard.photos || []), ...(jobCard.receipts || [])].map((p) => p.path).filter(Boolean);
    if (filePaths.length) {
      try {
        await supabase.storage.from("job-photos").remove(filePaths);
      } catch (e) {}
    }
    const { error } = await supabase.from("job_cards").delete().eq("id", jobCard.id);
    if (!error) onDeleted(jobCard.id);
  }

  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={isAdmin ? onEdit : undefined} subtitle={subtitle} />
      <div className="container">
        <div className="doc-actions">
          <div className="doc-actions-left">
            <button className="btn btn-quiet" onClick={onBack}>
              ← Back
            </button>
            <button className="btn btn-sm" onClick={() => onEditCard(jobCard)}>
              Edit
            </button>
            <button className="btn btn-sm" disabled={pdfBusy} onClick={downloadPdfClick}>
              {pdfBusy ? "Preparing PDF…" : "Download PDF"}
            </button>
            {isAdmin && jobCard.spares_needed?.length > 0 && (
              <button className="btn btn-sm" onClick={() => onConvert(jobCard, "quote")}>
                Create quote from spares needed
              </button>
            )}
            {isAdmin && jobCard.spares_used?.length > 0 && (
              <button className="btn btn-sm" onClick={() => onConvert(jobCard, "invoice")}>
                Create invoice from spares used
              </button>
            )}
          </div>
          <div className="doc-actions-left">
            <button className="btn btn-sm btn-danger" onClick={del}>
              Delete
            </button>
          </div>
        </div>

        {company.use_job_progress !== false && (
        <JobProgress
          key={jobCard.id + (jobCard.completed_at || "") + (jobCard.arrived_at || "")}
          jobCard={jobCard}
          isAdmin={isAdmin}
          me={me}
          canAct={isAdmin || (me && jobCard.technician_id === me.id)}
          onChanged={onChanged}
        />
        )}

        <div className="sheet">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 22 }}>
            <div>
              <p className="sheet-co-name">{jobCard.client_name}</p>
              <p className="sheet-co-addr">{jobCard.site_address}</p>
            </div>
            <span className={`status-pill status-${jobCard.status === "open" ? "draft" : jobCard.status === "quoted" ? "sent" : jobCard.status === "invoiced" ? "paid" : "draft"}`}>
              {jobCard.status}
            </span>
          </div>

          {jobCard.description && (
            <div className="sheet-billto" style={{ marginBottom: 20 }}>
              <div className="label">Description</div>
              <div className="addr">{jobCard.description}</div>
            </div>
          )}

          {jobCard.work_done && (
            <div className="sheet-billto" style={{ marginBottom: 20 }}>
              <div className="label">Work done</div>
              <div className="addr">{jobCard.work_done}</div>
            </div>
          )}

          <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginBottom: 22 }}>
            Technician: <b style={{ color: "var(--ink)" }}>{jobCard.technician_name || "—"}</b> · Logged: {fmtDate(jobCard.created_at ? jobCard.created_at.slice(0, 10) : "")}
            {jobCard.quote_id && <> · Quote created</>}
            {jobCard.invoice_id && <> · Invoice created</>}
          </div>

          {jobCard.photos_removed_at && (
            <div className="hint" style={{ marginBottom: 16 }}>
              {jobCard.photos_removed_count || ""} photo{jobCard.photos_removed_count === 1 ? "" : "s"} deleted from the server on{" "}
              {fmtDate(jobCard.photos_removed_at.slice(0, 10))} after the PDF was downloaded. They're only in that downloaded PDF now.
            </div>
          )}

          {jobCard.photos?.length > 0 && (
            <div style={{ marginBottom: 24 }}>
              <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--ink-soft)", fontWeight: 600, marginBottom: 8 }}>
                Photos
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {jobCard.photos.map((p, idx) => (
                  <a key={idx} href={p.url} target="_blank" rel="noreferrer">
                    <StoredImage item={p} style={{ width: 100, height: 100, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }} />
                  </a>
                ))}
              </div>
            </div>
          )}

          {jobCard.spares_needed?.length > 0 && (
            <div style={{ marginBottom: 22 }}>
              <h3 style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--ink-soft)", marginBottom: 10 }}>Spares needed</h3>
              <table className="sheet-items">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th className="num">Qty</th>
                    <th className="num">Price</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {jobCard.spares_needed.map((it, idx) => (
                    <tr key={idx}>
                      <td>{it.desc}</td>
                      <td className="num">{it.qty}</td>
                      <td className="num">R{money(it.price)}</td>
                      <td className="num">R{money(it.qty * it.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {jobCard.spares_used?.length > 0 && (
            <div style={{ marginBottom: 22 }}>
              <h3 style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--ink-soft)", marginBottom: 10 }}>Spares used</h3>
              <table className="sheet-items">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th className="num">Qty</th>
                    <th className="num">Price</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {jobCard.spares_used.map((it, idx) => (
                    <tr key={idx}>
                      <td>{it.desc}</td>
                      <td className="num">{it.qty}</td>
                      <td className="num">R{money(it.price)}</td>
                      <td className="num">R{money(it.qty * it.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {jobCard.notes && (
            <div className="sheet-notes">
              <b>Notes:</b> {jobCard.notes}
            </div>
          )}
        </div>

        {isAdmin && <ReceiptsPanel company={company} jobCard={jobCard} onChanged={onChanged} />}
      </div>
    </>
  );
}

// ---------------- Technician management (admin only) ----------------
function TechnicianManager({ company, technicians, currentUser, onLogout, onEdit, onSection, onChanged }) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newRole, setNewRole] = useState("technician");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const companyUsers = technicians
    // Super admins work in every company, so they're listed under each one.
    .filter((t) => t.company_id === company.id || userRole(t) === "super_admin")
    .sort((a, b) => a.name.localeCompare(b.name));

  function isSelf(u) {
    return currentUser && currentUser.id === u.id;
  }

  async function addUser() {
    if (!name.trim() || !username.trim() || !password) {
      setError("Name, username and password are required.");
      return;
    }
    if (username.trim() === company.username) {
      setError("That username is the company's main login. Pick a different one.");
      return;
    }
    setError("");
    setSaving(true);
    const { error: insertError } = await supabase.from("technicians").insert({
      company_id: company.id,
      name: name.trim(),
      username: username.trim(),
      password,
      role: newRole
    });
    setSaving(false);
    if (insertError) {
      if (insertError.message.includes("duplicate")) setError("That username is already taken.");
      else if (insertError.message.includes("role")) setError("Run the latest SQL migration in Supabase first (adds the role column).");
      else setError("Couldn't save: " + insertError.message);
      return;
    }
    setName("");
    setUsername("");
    setPassword("");
    setNewRole("technician");
    onChanged();
  }

  async function changeRole(u, role) {
    if (isSelf(u)) return;
    const { error } = await supabase.from("technicians").update({ role }).eq("id", u.id);
    if (error) alert("Couldn't change role: " + error.message);
    onChanged();
  }

  async function resetPassword(u) {
    const pw = prompt(`New password for ${u.name}:`);
    if (pw === null) return;
    if (!pw.trim()) {
      alert("Password can't be empty.");
      return;
    }
    const { error } = await supabase.from("technicians").update({ password: pw }).eq("id", u.id);
    if (error) alert("Couldn't change password: " + error.message);
    else alert(`Password updated for ${u.name}.`);
    onChanged();
  }

  async function removeUser(u) {
    if (isSelf(u)) return;
    if (!confirm(`Remove ${u.name}'s login?`)) return;
    const { error } = await supabase.from("technicians").delete().eq("id", u.id);
    if (error) alert("Couldn't remove: " + error.message);
    onChanged();
  }

  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        <AdminTabs active="technicians" onChange={onSection} />

        <div className="form-section" style={{ maxWidth: 440 }}>
          <h3>Add a user</h3>
          <div className="field">
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sipho Dlamini" />
          </div>
          <div className="field">
            <label>Username</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. sipho" autoCapitalize="none" />
          </div>
          <div className="field">
            <label>Password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Role</label>
            <select value={newRole} onChange={(e) => setNewRole(e.target.value)}>
              <option value="technician">Technician — job cards only</option>
              <option value="admin">Admin — full access, can't manage users</option>
              <option value="super_admin">Super admin — every company, manage users</option>
            </select>
          </div>
          {error && <div className="error-msg" style={{ marginTop: 12 }}>{error}</div>}
          <button className="btn btn-primary" style={{ marginTop: 16 }} disabled={saving} onClick={addUser}>
            {saving ? "Adding…" : "Add user"}
          </button>
        </div>

        <p className="hint" style={{ margin: "0 0 12px" }}>
          The company's main login ({company.username}) is always a super admin.
        </p>

        {companyUsers.length === 0 ? (
          <div className="empty-state">
            <div className="big">No users yet</div>
            <div>Add one above.</div>
          </div>
        ) : (
          <div className="doclist-wrap">
            <table className="doclist">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Role</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {companyUsers.map((u) => (
                  <tr key={u.id}>
                    <td>
                      {u.name}
                      {isSelf(u) ? " (you)" : ""}
                    </td>
                    <td className="num-cell">{u.username}</td>
                    <td>
                      <select value={userRole(u)} disabled={isSelf(u)} onChange={(e) => changeRole(u, e.target.value)}>
                        {Object.entries(ROLE_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button className="btn btn-sm" onClick={() => resetPassword(u)}>
                        Password
                      </button>{" "}
                      {!isSelf(u) && (
                        <button className="btn btn-sm btn-danger" onClick={() => removeUser(u)}>
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------- Retainers (admin only) ----------------
const RETAINER_STATUS = { draft: "Draft", active: "Active", ended: "Ended" };
const RETAINER_PILL = { draft: "status-draft", active: "status-paid", ended: "status-declined" };
const PROPOSAL_STATUS = { draft: "Draft", sent: "Sent", accepted: "Accepted", declined: "Declined" };
const PROPOSAL_PILL = { draft: "status-draft", sent: "status-sent", accepted: "status-accepted", declined: "status-declined" };

// Retainers and proposals share the same screens; these are the differences.
const DOC_KINDS = {
  retainer: {
    table: "retainers",
    tab: "retainers",
    listView: "retainers",
    one: "retainer",
    One: "Retainer",
    many: "Retainers",
    doc: "agreement",
    Doc: "Agreement",
    pdfTitle: "Retainer Agreement",
    status: RETAINER_STATUS,
    pill: RETAINER_PILL,
    feeLabel: "Monthly fee (R)",
    dateLabel: "Start date",
    termLabel: "Term (months)",
    dateCol: "Start",
    intro: "Tell the assistant about the client and the work. It asks what it needs, works out the monthly fee, and writes the agreement.",
    placeholder: "e.g. Body corporate in Midrand, 40 units, 1 maintenance visit a month and up to 2 emergency call-outs",
    changePlaceholder: "e.g. Add a clause that call-outs after 6pm are charged at R850",
    starters: [
      "Work out a monthly retainer for a body corporate with 3 blocks",
      "Help me price maintenance for a small business",
      "Write the agreement using the details I've filled in"
    ],
    emptyText: "Tap “New retainer” and let the AI assistant help you price it and write the agreement.",
    legal: "Have your main template checked by a lawyer once before using it with clients."
  },
  proposal: {
    table: "proposals",
    tab: "proposals",
    listView: "proposals",
    one: "proposal",
    One: "Proposal",
    many: "Proposals",
    doc: "proposal",
    Doc: "Proposal",
    pdfTitle: "Business Proposal",
    status: PROPOSAL_STATUS,
    pill: PROPOSAL_PILL,
    feeLabel: "Suggested monthly retainer (R)",
    dateLabel: "Proposal date",
    termLabel: "Proposed term (months)",
    dateCol: "Date",
    intro: "Tell the assistant who the client is and what they need. It asks about your rates, then writes a proposal covering what you do, how you charge, the retainer option and how it helps the client.",
    placeholder: "e.g. Proposal for Sunset Gardens body corporate, 4 blocks, 71 units — they keep having geyser and DB board call-outs",
    changePlaceholder: "e.g. Make it shorter and add a section on our response times",
    starters: [
      "Write a proposal for a body corporate in Midrand",
      "Write a proposal for a small business or office",
      "Write a general company proposal I can send to anyone"
    ],
    emptyText: "Tap “New proposal” and let the AI assistant write a professional proposal for a client.",
    legal: "Read it through before sending: check every price and promise is one you're happy to stand by."
  }
};

function newRetainer(companyId) {
  const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
  return {
    id,
    company_id: companyId,
    isNew: true,
    title: "",
    client_name: "",
    client_address: "",
    client_email: "",
    status: "draft",
    monthly_fee: 0,
    start_date: todayISO(),
    term_months: 12,
    agreement_text: "",
    chat: []
  };
}

function RetainerList({ company, retainers, onLogout, onEdit, onSection, onNew, onOpen, kind = "retainer" }) {
  const K = DOC_KINDS[kind];
  const list = retainers.slice().sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at));
  const activeTotal = retainers.filter((r) => r.status === "active").reduce((sum, r) => sum + Number(r.monthly_fee || 0), 0);
  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        <AdminTabs active={K.tab} onChange={onSection} />
        <div className="toolbar">
          <div className="hint" style={{ margin: 0 }}>
            {kind === "retainer" ? (
              <>
                Active retainers: <b>R{money(activeTotal)}</b> per month
              </>
            ) : (
              <>
                {retainers.length} proposal{retainers.length === 1 ? "" : "s"} ·{" "}
                {retainers.filter((r) => r.status === "accepted").length} accepted
              </>
            )}
          </div>
          <button className="btn btn-primary" onClick={onNew}>
            + New {K.one}
          </button>
        </div>
        {list.length === 0 ? (
          <div className="empty-state">
            <div className="big">No {K.many.toLowerCase()} yet</div>
            <div>{K.emptyText}</div>
          </div>
        ) : (
          <div className="doclist-wrap">
            <table className="doclist">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>{K.dateCol}</th>
                  <th>Status</th>
                  <th style={{ textAlign: "right" }}>Per month</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="row" onClick={() => onOpen(r)}>
                    <td>
                      {r.client_name || "(no client yet)"}
                      {r.title && <div className="hint" style={{ margin: 0, fontSize: 12 }}>{r.title}</div>}
                    </td>
                    <td>{r.start_date ? fmtDate(r.start_date) : "—"}</td>
                    <td>
                      <span className={`status-pill ${K.pill[r.status] || "status-draft"}`}>{K.status[r.status] || r.status}</span>
                    </td>
                    <td className="amt-cell">R{money(Number(r.monthly_fee || 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function AgreementPreview({ text }) {
  const blocks = [];
  (text || "")
    .replace(/\r/g, "")
    .split("\n")
    .forEach((raw, i) => {
      const line = raw.trimEnd();
      if (!line.trim()) return;
      if (/^#{1,3}\s+/.test(line)) {
        blocks.push(
          <h4 key={i} className="agr-h">
            {line.replace(/^#{1,3}\s+/, "")}
          </h4>
        );
        return;
      }
      const m = line.match(/^\s*((?:\d+(?:\.\d+)*\.?)|[a-z]\)|\([a-z0-9]+\)|-|•)\s+(.*)$/i);
      if (m) {
        blocks.push(
          <div key={i} className="agr-clause">
            <span className="agr-num">{m[1] === "-" ? "•" : m[1]}</span>
            <span>{m[2]}</span>
          </div>
        );
      } else {
        blocks.push(
          <p key={i} className="agr-p">
            {line.trim()}
          </p>
        );
      }
    });
  return <div className="agr-body">{blocks}</div>;
}

function RetainerEditor({ company, initial, aiAuth, onLogout, onEdit, onBack, onSaved, onDeleted, onCreateInvoice, onStartRetainer, kind = "retainer" }) {
  const K = DOC_KINDS[kind];
  const [r, setR] = useState(initial);
  const [dirty, setDirty] = useState(!!initial.isNew);
  const [saving, setSaving] = useState(false);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [writing, setWriting] = useState(false);
  const [aiError, setAiError] = useState("");
  const [tab, setTab] = useState(initial.agreement_text && !(initial.chat || []).length ? "agreement" : "assistant");
  const [editingAgreement, setEditingAgreement] = useState(false);
  const [changeRequest, setChangeRequest] = useState("");
  const chatEndRef = useRef(null);
  const latest = useRef(r);
  latest.current = r;
  const chat = r.chat || [];
  const busy = thinking || writing;

  useEffect(() => {
    if (tab === "assistant") chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chat.length, busy, tab]);

  function update(fields) {
    setR((prev) => ({ ...prev, ...fields }));
    setDirty(true);
  }

  async function save(record = latest.current, quiet = false) {
    setSaving(true);
    const payload = {
      id: record.id,
      company_id: company.id,
      title: record.title || "",
      client_name: record.client_name || "",
      client_address: record.client_address || "",
      client_email: record.client_email || "",
      status: record.status || "draft",
      monthly_fee: Number(record.monthly_fee) || 0,
      start_date: record.start_date || null,
      term_months: record.term_months ? parseInt(record.term_months, 10) : null,
      agreement_text: record.agreement_text || "",
      chat: record.chat || [],
      updated_at: new Date().toISOString(),
      // Client portal fields (retainers only; sent once the SQL has added them)
      ...("client_phone" in record ? { client_phone: record.client_phone || "" } : {}),
      ...("portal_token" in record ? { portal_token: record.portal_token || null, portal_enabled: !!record.portal_enabled } : {})
    };
    const { data, error } = await supabase.from(K.table).upsert(payload).select().single();
    setSaving(false);
    if (error) {
      alert("Couldn't save: " + error.message + (error.message.includes(K.table) ? `\n\nRun the ${K.many.toLowerCase()} SQL in Supabase first.` : ""));
      return null;
    }
    setR((prev) => ({ ...prev, ...data, isNew: false }));
    setDirty(false);
    onSaved(data, quiet);
    return data;
  }

  async function callAi(payload, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch("/api/retainer-ai", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auth: aiAuth,
          kind,
          company: {
            name: company.name,
            tagline: company.tagline,
            address: company.address,
            email: company.email,
            phone: company.phone,
            website: company.website
          },
          ...payload
        })
      });
      let data = null;
      try {
        data = await res.json();
      } catch (e) {
        throw new Error(res.status === 404 ? "The AI function isn't deployed (api/retainer-ai.js missing on Vercel)." : "Unexpected reply from the server (" + res.status + ").");
      }
      if (!res.ok) throw new Error(data?.error || "AI request failed (" + res.status + ")");
      return data;
    } catch (err) {
      if (err.name === "AbortError") throw new Error("The AI took too long to answer. Please try again.");
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function writeAgreement(instructions, base) {
    const current = base || latest.current;
    setWriting(true);
    setAiError("");
    try {
      const data = await callAi(
        {
          mode: "agreement",
          instructions,
          retainer: current,
          messages: (current.chat || []).map((m) => ({ role: m.role, content: m.content }))
        },
        180000
      );
      const hadOne = !!current.agreement_text;
      const note = {
        role: "assistant",
        content: hadOne ? `I've updated the ${K.doc}.` : `Your ${K.doc} is ready.`,
        note: "agreement",
        at: new Date().toISOString()
      };
      const updated = { ...latest.current, agreement_text: data.agreement_text, chat: [...(latest.current.chat || []), note] };
      setR(updated);
      latest.current = updated;
      await save(updated, true);
      return true;
    } catch (err) {
      setAiError((err.message || String(err)) + ` You can try again with “Write with AI” on the ${K.Doc} tab.`);
      return false;
    } finally {
      setWriting(false);
    }
  }

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setAiError("");
    const userMsg = { role: "user", content: text, at: new Date().toISOString() };
    const nextChat = [...chat, userMsg];
    const current = { ...latest.current, chat: nextChat };
    setR(current);
    latest.current = current;
    setInput("");
    setThinking(true);
    let follow = null;
    try {
      const data = await callAi({ retainer: current, messages: nextChat.map((m) => ({ role: m.role, content: m.content })) }, 120000);
      const changes = {};
      const f = data.fields || {};
      ["title", "client_name", "client_address", "client_email", "start_date"].forEach((k) => {
        if (typeof f[k] === "string" && f[k].trim()) changes[k] = f[k].trim();
      });
      if (typeof f.monthly_fee === "number" && f.monthly_fee >= 0) changes.monthly_fee = f.monthly_fee;
      if (Number.isInteger(f.term_months) && f.term_months > 0) changes.term_months = f.term_months;
      const aiMsg = {
        role: "assistant",
        content: data.reply || "(no reply)",
        note: Object.keys(changes).length ? "details" : "",
        at: new Date().toISOString()
      };
      const updated = { ...latest.current, ...changes, chat: [...nextChat, aiMsg] };
      setR(updated);
      latest.current = updated;
      await save(updated, true);
      if (data.write_agreement) follow = data.agreement_instructions || text;
    } catch (err) {
      setAiError(err.message || String(err));
      setDirty(true);
    } finally {
      setThinking(false);
    }
    if (follow) await writeAgreement(follow);
  }

  async function rewriteWithAi() {
    const req = changeRequest.trim();
    const ok = await writeAgreement(
      req ? `Update the current ${K.doc}: ${req}` : `Write the complete ${K.doc} based on the details and the conversation.`
    );
    if (ok) setChangeRequest("");
  }

  async function handleDelete() {
    if (r.isNew) {
      onBack();
      return;
    }
    if (!confirm(`Delete this ${K.one}?`)) return;
    const { error } = await supabase.from(K.table).delete().eq("id", r.id);
    if (error) {
      alert("Couldn't delete: " + error.message);
      return;
    }
    onDeleted(r.id);
  }

  function back() {
    if (dirty && !confirm("You have unsaved changes. Leave without saving?")) return;
    onBack();
  }

  const starters = K.starters;

  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        <div className="editor-head">
          <button className="btn btn-quiet btn-sm" onClick={back}>
            ← {K.many}
          </button>
          <button className="btn btn-sm btn-primary" disabled={saving || !dirty} onClick={() => save()}>
            {saving ? "Saving…" : dirty ? "Save" : "Saved"}
          </button>
        </div>
        <div className="editor-title">
          <h2>{r.client_name || `New ${K.one}`}</h2>
          <div className="editor-sub">
            <span className={`status-pill ${K.pill[r.status] || "status-draft"}`}>{K.status[r.status] || r.status}</span>
            {Number(r.monthly_fee) > 0 && <span className="editor-fee">R{money(Number(r.monthly_fee))} per month</span>}
          </div>
        </div>

        {kind === "retainer" && (
          <SignedToggle
            r={r}
            company={company}
            saving={saving}
            onChange={async (fields) => {
              const next = { ...latest.current, ...fields };
              setR(next);
              latest.current = next;
              await save(next, true);
            }}
          />
        )}

        <div className="seg" role="tablist">
          {[
            ["assistant", "Assistant"],
            ["agreement", r.agreement_text ? `${K.Doc} ✓` : K.Doc],
            ["details", "Details"]
          ].map(([k, label]) => (
            <button key={k} role="tab" className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>

        {aiError && <div className="banner banner-warn">{aiError}</div>}
        {writing && <div className="banner">Writing the {K.doc}… this can take up to a minute.</div>}

        {tab === "assistant" && (
          <div className="form-section">
            <p className="hint" style={{ marginTop: 0 }}>
              {K.intro}
            </p>
            <div className="chat">
              {chat.map((m, i) => (
                <div key={i} className={`bubble ${m.role === "user" ? "bubble-me" : "bubble-ai"}`}>
                  {m.content}
                  {m.note === "details" && <div className="bubble-note">Details updated</div>}
                  {m.note === "agreement" && (
                    <button className="btn btn-sm btn-primary bubble-btn" onClick={() => setTab("agreement")}>
                      View {K.doc}
                    </button>
                  )}
                  {m.note && m.note.startsWith("✓") && <div className="bubble-note">{m.note.replace("✓ ", "")}</div>}
                </div>
              ))}
              {thinking && <div className="bubble bubble-ai bubble-wait">Thinking…</div>}
              <div ref={chatEndRef} />
            </div>
            {chat.length === 0 && (
              <div className="starter-row">
                {starters.map((s) => (
                  <button key={s} className="chip" onClick={() => setInput(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
            <div className="composer">
              <textarea
                rows={3}
                value={input}
                placeholder={K.placeholder}
                onChange={(e) => setInput(e.target.value)}
              />
              <button className="btn btn-primary" disabled={busy || !input.trim()} onClick={send}>
                {thinking ? "Thinking…" : "Send"}
              </button>
            </div>
          </div>
        )}

        {tab === "agreement" && (
          <>
            {!r.agreement_text && !editingAgreement ? (
              <div className="empty-state">
                <div className="big">No {K.doc} yet</div>
                <div style={{ marginBottom: 18 }}>Let the assistant write it from the details and your conversation, or type your own.</div>
                <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                  <button className="btn btn-primary" disabled={busy} onClick={rewriteWithAi}>
                    {writing ? "Writing…" : "Write with AI"}
                  </button>
                  <button className="btn" onClick={() => setEditingAgreement(true)}>
                    Type it myself
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="agr-toolbar">
                  <button className="btn btn-sm" onClick={() => setEditingAgreement((v) => !v)}>
                    {editingAgreement ? "Done editing" : "Edit"}
                  </button>
                  <button className="btn btn-sm" disabled={!r.agreement_text} onClick={() => downloadRetainerPdf(r, company, kind)}>
                    Download PDF
                  </button>
                  <button className="btn btn-sm btn-primary" disabled={saving || !dirty} onClick={() => save()}>
                    {saving ? "Saving…" : dirty ? "Save" : "Saved"}
                  </button>
                </div>
                {editingAgreement ? (
                  <div className="form-section">
                    <p className="hint" style={{ marginTop: 0 }}>
                      Headings start with “## ”. Numbered points like “3.1”, bullet points with “- ”. Tap Done editing to see how it looks.
                    </p>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <textarea
                        className="agr-edit"
                        rows={22}
                        value={r.agreement_text || ""}
                        onChange={(e) => update({ agreement_text: e.target.value })}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="sheet agr-sheet">
                    <div className="agr-top">
                      <div>
                        <div className="sheet-co-name">{company.name}</div>
                        <div className="sheet-co-addr">
                          {[company.address, company.phone, company.email, websiteLine(company), regNumberLine(company)].filter(Boolean).join("\n")}
                        </div>
                      </div>
                      <div className="sheet-doc-title">{K.pdfTitle}</div>
                    </div>
                    <div className="sheet-billto">
                      <div className="label">{kind === "proposal" ? "Prepared for" : "Client"}</div>
                      <div className="name">{r.client_name || "—"}</div>
                      <div className="addr">{r.client_address}</div>
                      <div className="agr-terms">
                        {kind === "proposal" ? (
                          <>
                            <span>Date: <b>{r.start_date ? fmtDate(r.start_date) : "—"}</b></span>
                            {Number(r.monthly_fee) > 0 && <span>Suggested retainer: <b>R{money(Number(r.monthly_fee))} / month</b></span>}
                          </>
                        ) : (
                          <>
                            <span>Monthly fee: <b>{Number(r.monthly_fee) ? `R${money(Number(r.monthly_fee))}` : "—"}</b></span>
                            <span>Start: <b>{r.start_date ? fmtDate(r.start_date) : "—"}</b></span>
                            <span>Term: <b>{r.term_months ? `${r.term_months} months` : "—"}</b></span>
                          </>
                        )}
                      </div>
                    </div>
                    <AgreementPreview text={r.agreement_text} />
                  </div>
                )}
                <div className="form-section" style={{ marginTop: 18 }}>
                  <h3>Change it with AI</h3>
                  <div className="composer">
                    <textarea
                      rows={2}
                      value={changeRequest}
                      placeholder={K.changePlaceholder}
                      onChange={(e) => setChangeRequest(e.target.value)}
                    />
                    <button className="btn btn-primary" disabled={busy || !changeRequest.trim()} onClick={rewriteWithAi}>
                      {writing ? "Updating…" : "Update"}
                    </button>
                  </div>
                  <p className="hint">{K.legal}</p>
                </div>
              </>
            )}
          </>
        )}

        {tab === "details" && (
          <>
            <div className="form-section">
              <div className="field">
                <label>Title</label>
                <input
                  value={r.title || ""}
                  onChange={(e) => update({ title: e.target.value })}
                  placeholder={kind === "proposal" ? "e.g. Maintenance proposal for Sunset Gardens" : "e.g. Monthly electrical maintenance"}
                />
              </div>
              <div className="field">
                <label>Client name</label>
                <input value={r.client_name || ""} onChange={(e) => update({ client_name: e.target.value })} />
              </div>
              <div className="field">
                <label>Client address</label>
                <textarea rows={2} value={r.client_address || ""} onChange={(e) => update({ client_address: e.target.value })} />
              </div>
              <div className="field">
                <label>Client email</label>
                <input type="email" value={r.client_email || ""} onChange={(e) => update({ client_email: e.target.value })} />
              </div>
              {kind === "retainer" && (
                <div className="field">
                  <label>Client cellphone (for WhatsApp)</label>
                  <input type="tel" inputMode="tel" value={r.client_phone || ""} onChange={(e) => update({ client_phone: e.target.value })} placeholder="e.g. 082 123 4567" />
                </div>
              )}
              <div className="field-row">
                <div className="field">
                  <label>{K.feeLabel}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={r.monthly_fee ?? ""}
                    onChange={(e) => update({ monthly_fee: e.target.value === "" ? "" : Number(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label>{K.termLabel}</label>
                  <input
                    type="number"
                    min="1"
                    value={r.term_months ?? ""}
                    onChange={(e) => update({ term_months: e.target.value === "" ? "" : parseInt(e.target.value, 10) })}
                  />
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <label>{K.dateLabel}</label>
                  <input type="date" value={r.start_date || ""} onChange={(e) => update({ start_date: e.target.value })} />
                </div>
                <div className="field">
                  <label>Status</label>
                  <select value={r.status || "draft"} onChange={(e) => update({ status: e.target.value })}>
                    {Object.entries(K.status).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
            {kind === "retainer" && (
              <PortalSettings
                r={r}
                company={company}
                saving={saving}
                onChange={async (fields) => {
                  const next = { ...latest.current, ...fields };
                  setR(next);
                  latest.current = next;
                  await save(next, true);
                }}
              />
            )}
            <div className="danger-row">
              {kind === "proposal" ? (
                <button className="btn" disabled={!r.client_name} onClick={() => onStartRetainer && onStartRetainer(r)}>
                  Start a retainer from this
                </button>
              ) : (
                <button className="btn" disabled={!r.client_name || !Number(r.monthly_fee)} onClick={() => onCreateInvoice(r)}>
                  Create this month's invoice
                </button>
              )}
              <button className="btn btn-danger" onClick={handleDelete}>
                Delete {K.one}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

// ---------------- Client portal & service calls ----------------
const CALL_STATUS = { logged: "Logged", assigned: "Assigned", in_progress: "In progress", done: "Done", cancelled: "Cancelled" };
const CALL_PILL = { logged: "status-sent", assigned: "status-converted", in_progress: "status-converted", done: "status-paid", cancelled: "status-declined" };
const URGENCY = { normal: "Normal", urgent: "Urgent", emergency: "Emergency" };

function callRef(id) {
  return "CALL-" + String(id || "").replace(/-/g, "").slice(0, 6).toUpperCase();
}
// South African number → WhatsApp format (e.g. 068 815 9837 → 27688159837).
function waNumber(phone) {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.startsWith("0")) d = "27" + d.slice(1);
  return d;
}
function waLink(phone, text) {
  const n = waNumber(phone);
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
}
function portalUrl(token) {
  return `${window.location.origin}/?portal=${token}`;
}
function newToken() {
  const a = crypto.randomUUID().replace(/-/g, "");
  const b = crypto.randomUUID().replace(/-/g, "");
  return (a + b).slice(0, 40);
}

// "Client signed" switch at the top of a retainer: on = Active + portal link
// created; off = back to Draft and the link stops working.
function SignedToggle({ r, company, saving, onChange }) {
  const [copied, setCopied] = useState(false);
  const on = r.status === "active";
  const link = on && r.portal_enabled && r.portal_token ? portalUrl(r.portal_token) : "";
  async function toggle() {
    if (on) {
      if (!confirm("Switch this retainer off? It goes back to Draft and the client's call-logging link stops working.")) return;
      await onChange({ status: "draft", portal_enabled: false, portal_token: r.portal_token || null });
    } else {
      if (!r.client_name) {
        alert("Add the client's name on the Details tab first.");
        return;
      }
      await onChange({ status: "active", portal_enabled: true, portal_token: r.portal_token || newToken() });
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      prompt("Copy this link:", link);
    }
  }
  const msg =
    `Hi ${r.client_name || ""}, thank you for signing your retainer with ${company.name}. ` +
    `Here is your private link to log call-outs, follow up on your calls and download your job cards and invoices:\n${link}`;
  return (
    <div className={`form-section signed-box${on ? " on" : ""}`}>
      <div className="switch-row">
        <div>
          <div className="switch-title">{on ? "Signed · Active" : "Client signed?"}</div>
          <div className="hint" style={{ margin: 0 }}>
            {on ? "The client can log calls with their link." : "Switch on when the client signs. This makes the retainer Active and creates their call-logging link."}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Client signed, retainer active"
          className={`switch${on ? " on" : ""}`}
          disabled={saving}
          onClick={toggle}
        >
          <span />
        </button>
      </div>
      {link && (
        <>
          <div className="portal-link">{link}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a
              className="btn btn-sm btn-primary portal-wa-sm"
              href={r.client_phone ? waLink(r.client_phone, msg) : `https://wa.me/?text=${encodeURIComponent(msg)}`}
              target="_blank"
              rel="noreferrer"
            >
              Send link on WhatsApp
            </a>
            <button className="btn btn-sm" onClick={copy}>
              {copied ? "Copied ✓" : "Copy link"}
            </button>
          </div>
          {!r.client_phone && <p className="hint">Tip: add the client's cellphone on the Details tab to send it straight to them.</p>}
        </>
      )}
    </div>
  );
}

function PortalSettings({ r, company, saving, onChange }) {
  const [copied, setCopied] = useState(false);
  if (r.isNew) {
    return (
      <div className="form-section">
        <h3>Client portal</h3>
        <p className="hint" style={{ margin: 0 }}>Save this retainer first, then you can switch on the client portal.</p>
      </div>
    );
  }
  if (!("portal_token" in r)) {
    return (
      <div className="form-section">
        <h3>Client portal</h3>
        <p className="hint" style={{ margin: 0 }}>Run the latest client-portal SQL in Supabase to switch this on.</p>
      </div>
    );
  }
  const on = !!r.portal_enabled && !!r.portal_token;
  const link = on ? portalUrl(r.portal_token) : "";
  async function toggle() {
    if (on) {
      await onChange({ portal_enabled: false });
    } else {
      await onChange({ portal_enabled: true, portal_token: r.portal_token || newToken() });
    }
  }
  async function regenerate() {
    if (!confirm("Make a new link? The old link will stop working straight away.")) return;
    await onChange({ portal_enabled: true, portal_token: newToken() });
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      prompt("Copy this link:", link);
    }
  }
  const msg =
    `Hi ${r.client_name || ""}, here is your private ${company.name} client portal. ` +
    `Use it to log call-outs, follow up on your calls and download your job cards and invoices:\n${link}`;
  return (
    <div className="form-section">
      <div className="switch-row">
        <div>
          <div className="switch-title">Client portal</div>
          <div className="hint" style={{ margin: 0 }}>Private link for this client to log calls and see their jobs and invoices</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Client portal"
          className={`switch${on ? " on" : ""}`}
          disabled={saving}
          onClick={toggle}
        >
          <span />
        </button>
      </div>
      {on && (
        <>
          <div className="portal-link">{link}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-sm btn-primary" onClick={copy}>
              {copied ? "Copied ✓" : "Copy link"}
            </button>
            {r.client_phone ? (
              <a className="btn btn-sm" href={waLink(r.client_phone, msg)} target="_blank" rel="noreferrer">
                Send on WhatsApp
              </a>
            ) : (
              <a className="btn btn-sm" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer">
                Share on WhatsApp
              </a>
            )}
            <button className="btn btn-sm btn-quiet" onClick={regenerate}>
              Make a new link
            </button>
          </div>
          <p className="hint">
            Anyone with this link can log calls for {r.client_name || "this client"}, so only send it to them. If it's ever
            shared by mistake, tap “Make a new link”.
          </p>
        </>
      )}
    </div>
  );
}

function CallList({ company, calls, onLogout, onEdit, onSection, onOpen }) {
  const [filter, setFilter] = useState("open");
  const sorted = calls.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const shown = sorted.filter((c) => (filter === "open" ? !["done", "cancelled"].includes(c.status) : filter === "all" ? true : c.status === filter));
  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        <AdminTabs active="calls" onChange={onSection} />
        <div className="toolbar">
          <div className="filters">
            {[
              ["open", "Open"],
              ["done", "Done"],
              ["all", "All"]
            ].map(([k, label]) => (
              <button key={k} className={`chip${filter === k ? " active" : ""}`} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {shown.length === 0 ? (
          <div className="empty-state">
            <div className="big">{filter === "open" ? "No open calls" : "No calls"}</div>
            <div>Calls that retainer clients log through their portal link show up here.</div>
          </div>
        ) : (
          <div className="doclist-wrap">
            <table className="doclist">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Logged</th>
                  <th>Status</th>
                  <th style={{ textAlign: "right" }}>Urgency</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id} className="row" onClick={() => onOpen(c)}>
                    <td>
                      {c.client_name}
                      <div className="hint" style={{ margin: 0, fontSize: 12 }}>
                        {[c.location, (c.description || "").slice(0, 60)].filter(Boolean).join(" · ")}
                      </div>
                    </td>
                    <td>{fmtDate((c.created_at || "").slice(0, 10))}</td>
                    <td>
                      <span className={`status-pill ${CALL_PILL[c.status] || "status-draft"}`}>{CALL_STATUS[c.status] || c.status}</span>
                    </td>
                    <td className="amt-cell">
                      <span className={`urg urg-${c.urgency || "normal"}`}>{URGENCY[c.urgency] || "Normal"}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function CallView({ company, call, jobCard, onLogout, onEdit, onBack, onChanged, onDeleted, onCreateJobCard, onOpenJobCard }) {
  async function setStatus(status) {
    const { data, error } = await supabase
      .from("service_calls")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", call.id)
      .select()
      .single();
    if (error) alert("Couldn't update: " + error.message);
    else onChanged(data);
  }
  async function del() {
    if (!confirm(`Delete ${callRef(call.id)}?`)) return;
    const { error } = await supabase.from("service_calls").delete().eq("id", call.id);
    if (error) alert("Couldn't delete: " + error.message);
    else onDeleted(call.id);
  }
  const photos = call.photos || [];
  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        <div className="editor-head">
          <button className="btn btn-quiet btn-sm" onClick={onBack}>
            ← Calls
          </button>
          <select className="btn btn-sm" style={{ padding: "7px 10px" }} value={call.status} onChange={(e) => setStatus(e.target.value)}>
            {Object.entries(CALL_STATUS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="editor-title">
          <h2>{call.client_name}</h2>
          <div className="editor-sub">
            <span className={`status-pill ${CALL_PILL[call.status] || "status-draft"}`}>{CALL_STATUS[call.status]}</span>
            <span className={`urg urg-${call.urgency || "normal"}`}>{URGENCY[call.urgency] || "Normal"}</span>
            <span className="hint" style={{ margin: 0 }}>
              {callRef(call.id)} · {new Date(call.created_at).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}
            </span>
          </div>
        </div>

        <div className="form-section">
          {call.location && (
            <p style={{ margin: "0 0 8px" }}>
              <b>Where:</b> {call.location}
            </p>
          )}
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{call.description}</p>
          {photos.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
              {photos.map((p, i) => (
                <a key={p.path || i} href={p.url} target="_blank" rel="noreferrer">
                  <StoredImage item={p} style={{ width: 96, height: 96, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }} />
                </a>
              ))}
            </div>
          )}
        </div>

        <div className="form-section">
          <h3>Contact</h3>
          <p style={{ margin: "0 0 10px" }}>
            {call.contact_name || "—"}
            {call.contact_phone ? ` · ${call.contact_phone}` : ""}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {call.contact_phone && (
              <>
                <a className="btn btn-sm" href={`tel:${call.contact_phone}`}>
                  Call
                </a>
                <a
                  className="btn btn-sm"
                  href={waLink(call.contact_phone, `Hi ${call.contact_name || ""}, this is ${company.name} about your call ${callRef(call.id)}.`)}
                  target="_blank"
                  rel="noreferrer"
                >
                  WhatsApp
                </a>
              </>
            )}
          </div>
        </div>

        <div className="danger-row">
          {jobCard ? (
            <button className="btn btn-primary" onClick={() => onOpenJobCard(jobCard)}>
              Open job card
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => onCreateJobCard(call)}>
              Create job card
            </button>
          )}
          <button className="btn btn-danger" onClick={del}>
            Delete call
          </button>
        </div>
      </div>
    </>
  );
}

function ClientPortal({ token }) {
  const [state, setState] = useState({ loading: true });
  const [tab, setTab] = useState("log");
  const [form, setForm] = useState({ location: "", description: "", urgency: "normal", contact_name: "", contact_phone: "" });
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(null);
  const camRef = useRef(null);
  const fileRef = useRef(null);

  async function load() {
    try {
      const { data: r, error: e1 } = await supabase.from("retainers").select("*").eq("portal_token", token).eq("portal_enabled", true).maybeSingle();
      if (e1) throw e1;
      if (!r) {
        setState({ loading: false, missing: true });
        return;
      }
      const [{ data: company }, { data: calls }, { data: jobs }, { data: invs }] = await Promise.all([
        supabase.from("companies").select("*").eq("id", r.company_id).single(),
        supabase.from("service_calls").select("*").eq("retainer_id", r.id),
        supabase.from("job_cards").select("*").eq("retainer_id", r.id),
        supabase.from("documents").select("*").eq("retainer_id", r.id).eq("type", "invoice")
      ]);
      setState({
        loading: false,
        r,
        company,
        calls: (calls || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
        jobs: (jobs || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
        invoices: (invs || []).filter((d) => d.status !== "draft").sort((a, b) => (b.issue_date || "").localeCompare(a.issue_date || ""))
      });
      setForm((f) => ({ ...f, contact_name: f.contact_name || "", contact_phone: f.contact_phone || "" }));
    } catch (err) {
      setState({ loading: false, failed: err.message || String(err) });
    }
  }
  useEffect(() => {
    load();
  }, [token]);

  async function addPhotos(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length || !state.r) return;
    setBusy(true);
    const added = [];
    for (const raw of files) {
      const file = await prepareImageForUpload(raw);
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "photo.jpg";
      const path = `${state.r.company_id}/calls/${state.r.id}/${Date.now()}-${safe}`;
      const { error: upErr } = await supabase.storage.from("job-photos").upload(path, file, { contentType: file.type || undefined });
      if (upErr) {
        alert("Photo upload failed: " + upErr.message);
        continue;
      }
      const { data } = supabase.storage.from("job-photos").getPublicUrl(path);
      added.push({ path, url: data.publicUrl, type: file.type, name: file.name });
    }
    setPhotos((p) => [...p, ...added]);
    setBusy(false);
  }

  async function submit() {
    setError("");
    if (!form.description.trim()) {
      setError("Please describe the problem.");
      return;
    }
    if (!form.contact_phone.trim()) {
      setError("Please add a phone number we can reach you on.");
      return;
    }
    setBusy(true);
    const { r } = state;
    const { data, error: insErr } = await supabase
      .from("service_calls")
      .insert({
        company_id: r.company_id,
        retainer_id: r.id,
        client_name: r.client_name || "",
        location: form.location.trim(),
        description: form.description.trim(),
        urgency: form.urgency,
        contact_name: form.contact_name.trim(),
        contact_phone: form.contact_phone.trim(),
        photos,
        status: "logged"
      })
      .select()
      .single();
    setBusy(false);
    if (insErr) {
      setError("Couldn't log the call: " + insErr.message + ". Please call us instead.");
      return;
    }
    setDone(data);
    setPhotos([]);
    setForm((f) => ({ ...f, location: "", description: "", urgency: "normal" }));
    setState((st) => ({ ...st, calls: [data, ...(st.calls || [])] }));
  }

  if (state.loading) {
    return (
      <div className="center-screen">
        <p className="hint">Loading…</p>
      </div>
    );
  }
  if (state.missing || state.failed) {
    return (
      <div className="center-screen">
        <div className="panel">
          <h1>Link not active</h1>
          <p className="sub">
            {state.failed ? "We couldn't load your portal right now. Please try again in a moment." : "This client portal link is no longer active. Please contact us for a new one."}
          </p>
        </div>
      </div>
    );
  }

  const { r, company, calls, jobs, invoices } = state;
  const waText = done
    ? `New call ${callRef(done.id)} from ${r.client_name}\n` +
      `Urgency: ${URGENCY[done.urgency]}\n` +
      (done.location ? `Where: ${done.location}\n` : "") +
      `Problem: ${done.description}\n` +
      `Contact: ${done.contact_name || ""} ${done.contact_phone || ""}`
    : "";

  return (
    <div className="portal">
      <header className="portal-head">
        <div className="portal-brand">
          <img src={company.logo || ringLogoDataUrl()} alt="" className="portal-logo" />
          <div>
            <div className="portal-co">{company.name}</div>
            {company.tagline && <div className="portal-tag">{company.tagline}</div>}
          </div>
          <div style={{ marginLeft: "auto" }}>
            <ThemeToggle />
          </div>
        </div>
        <div className="portal-hello">
          Client portal · <b>{r.client_name}</b>
        </div>
      </header>

      <div className="container">
        <div className="seg" role="tablist">
          {[
            ["log", "Log a call"],
            ["calls", `My calls${calls.length ? ` (${calls.length})` : ""}`],
            ["jobs", "Job cards"],
            ["invoices", "Invoices"]
          ].map(([k, label]) => (
            <button key={k} role="tab" className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>

        {tab === "log" &&
          (done ? (
            <div className="form-section portal-done">
              <div className="portal-tick">✓</div>
              <h3>Call logged</h3>
              <p>
                Your reference is <b>{callRef(done.id)}</b>. We've received it and will be in touch.
              </p>
              {company.phone && (
                <a className="btn btn-primary portal-wa" href={waLink(company.phone, waText)} target="_blank" rel="noreferrer">
                  Also send it to us on WhatsApp
                </a>
              )}
              <p className="hint">
                For emergencies please also phone us{company.phone ? ` on ${company.phone}` : ""}.
              </p>
              <button className="btn btn-quiet" onClick={() => setDone(null)}>
                Log another call
              </button>
            </div>
          ) : (
            <div className="form-section">
              <h3>Log a call</h3>
              <div className="field">
                <label>Where is the problem?</label>
                <input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="e.g. Block C, Unit 14 — kitchen" />
              </div>
              <div className="field">
                <label>What's the problem?</label>
                <textarea
                  rows={4}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="e.g. Geyser leaking from the bottom, water dripping through the ceiling"
                />
              </div>
              <div className="field">
                <label>How urgent?</label>
                <div className="urg-pick">
                  {[
                    ["normal", "Normal", "Within a few days"],
                    ["urgent", "Urgent", "Today if possible"],
                    ["emergency", "Emergency", "No power, no water or flooding"]
                  ].map(([k, label, sub]) => (
                    <button key={k} type="button" className={`urg-opt urg-opt-${k}${form.urgency === k ? " on" : ""}`} onClick={() => setForm({ ...form, urgency: k })}>
                      <b>{label}</b>
                      <span>{sub}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <label>Your name</label>
                  <input value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} />
                </div>
                <div className="field">
                  <label>Your phone</label>
                  <input type="tel" inputMode="tel" value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} />
                </div>
              </div>
              <div className="field">
                <label>Photos (optional)</label>
                {photos.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                    {photos.map((p, i) => (
                      <div key={p.path} style={{ position: "relative" }}>
                        <StoredImage item={p} style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }} />
                        <button type="button" className="photo-x" onClick={() => setPhotos((list) => list.filter((_, j) => j !== i))} aria-label="Remove photo">
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => camRef.current?.click()}>
                    Take photo
                  </button>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
                    Choose photos
                  </button>
                </div>
                <input ref={camRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={addPhotos} />
                <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={addPhotos} />
              </div>
              {error && <div className="error-msg">{error}</div>}
              <button className="btn btn-primary" style={{ width: "100%" }} disabled={busy} onClick={submit}>
                {busy ? "Please wait…" : "Log call"}
              </button>
            </div>
          ))}

        {tab === "calls" &&
          (calls.length === 0 ? (
            <div className="empty-state">
              <div className="big">No calls yet</div>
              <div>Calls you log appear here so you can follow them up.</div>
            </div>
          ) : (
            <div className="portal-list">
              {calls.map((c) => (
                <div key={c.id} className="portal-item">
                  <div className="portal-item-top">
                    <b>{callRef(c.id)}</b>
                    <span className={`status-pill ${CALL_PILL[c.status] || "status-draft"}`}>{CALL_STATUS[c.status] || c.status}</span>
                  </div>
                  <div className="hint" style={{ margin: "2px 0 6px" }}>
                    {new Date(c.created_at).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}
                    {c.location ? ` · ${c.location}` : ""} · <span className={`urg urg-${c.urgency}`}>{URGENCY[c.urgency]}</span>
                  </div>
                  <div style={{ whiteSpace: "pre-wrap" }}>{c.description}</div>
                </div>
              ))}
            </div>
          ))}

        {tab === "jobs" &&
          (jobs.length === 0 ? (
            <div className="empty-state">
              <div className="big">No job cards yet</div>
              <div>Job cards for work we've done for you will appear here.</div>
            </div>
          ) : (
            <div className="portal-list">
              {jobs.map((j) => (
                <div key={j.id} className="portal-item">
                  <div className="portal-item-top">
                    <b>{fmtDate((j.created_at || "").slice(0, 10))}</b>
                    <button className="btn btn-sm" onClick={() => downloadJobCardPdf(j, company)}>
                      Download PDF
                    </button>
                  </div>
                  <div className="hint" style={{ margin: "2px 0 6px" }}>
                    {j.site_address || j.client_name}
                    {j.technician_name ? ` · ${j.technician_name}` : ""}
                  </div>
                  <div>{j.description || "—"}</div>
                </div>
              ))}
            </div>
          ))}

        {tab === "invoices" &&
          (invoices.length === 0 ? (
            <div className="empty-state">
              <div className="big">No invoices yet</div>
              <div>Your invoices will appear here once they've been sent.</div>
            </div>
          ) : (
            <div className="portal-list">
              {invoices.map((d) => {
                const t = computeTotals(d.items || [], d.tax_enabled ? d.tax_rate : 0);
                return (
                  <div key={d.id} className="portal-item">
                    <div className="portal-item-top">
                      <b>{d.number}</b>
                      <span className={`status-pill status-${d.status}`}>{d.status}</span>
                    </div>
                    <div className="portal-item-top" style={{ marginTop: 6 }}>
                      <span className="hint" style={{ margin: 0 }}>
                        {fmtDate(d.issue_date)} · <b style={{ color: "var(--ink)" }}>R{money(t.total)}</b>
                      </span>
                      <button className="btn btn-sm" onClick={() => downloadPdf(d, company)}>
                        Download PDF
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}

        <p className="hint" style={{ textAlign: "center", marginTop: 28 }}>
          {company.name}
          {company.phone ? ` · ${company.phone}` : ""}
          {company.email ? ` · ${company.email}` : ""}
        </p>
      </div>
    </div>
  );
}

// ---------------- Home dashboard (admins) ----------------
const CHART_COLORS = ["#3A86FF", "#F0A836", "#2EC4B6", "#8338EC", "#FF3D7F", "#FF8A00", "#7FB2FF", "#9BA7B5"];
const isoDay = (iso) => (iso ? String(iso).slice(0, 10) : "");
const daysAgo = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 86400000 : 0);
const jcRef = (jc) => "JC-" + String(jc.id || "").slice(0, 8).toUpperCase();
function localISO(d = new Date()) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
}
function localDayOf(iso) {
  return iso ? localISO(new Date(iso)) : "";
}

function Donut({ data, size = 120 }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const r = 40;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className="donut" aria-hidden="true">
      <circle cx="50" cy="50" r={r} fill="none" stroke="var(--line)" strokeWidth="18" />
      {data.map((d, i) => {
        const len = (d.value / total) * c;
        const el = (
          <circle
            key={i}
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={d.color}
            strokeWidth="18"
            strokeDasharray={`${Math.max(len - 1.2, 0.01)} ${c}`}
            strokeDashoffset={-offset}
            transform="rotate(-90 50 50)"
          />
        );
        offset += len;
        return el;
      })}
    </svg>
  );
}

function groupTop(items, keyFn, max = 6) {
  const m = new Map();
  items.forEach((it) => {
    const k = keyFn(it) || "—";
    m.set(k, (m.get(k) || 0) + 1);
  });
  const all = [...m.entries()].sort((a, b) => b[1] - a[1]);
  const top = all.slice(0, max).map(([label, value]) => ({ label, value }));
  const rest = all.slice(max);
  if (rest.length) top.push({ label: `Other (${rest.length})`, value: rest.reduce((s, [, v]) => s + v, 0), others: rest.map(([l]) => l) });
  return top.map((d, i) => ({ ...d, color: CHART_COLORS[i % CHART_COLORS.length] }));
}

function Overview({ company, me, docs, jobCards, calls, retainers, proposals, onLogout, onEdit, onSection, onRefresh, onOpenJob, onOpenDoc, onOpenCall, onNewDoc, onNewJob }) {
  const [day, setDay] = useState(localISO());
  const [refreshing, setRefreshing] = useState(false);
  const name = me ? me.name : company.name;

  // Completed job cards that haven't been invoiced yet.
  const pending = jobCards.filter((j) => j.completed_at && !j.invoice_id);
  const overdue = pending.filter((j) => daysAgo(j.completed_at) >= 7);
  const onSiteNow = jobCards.filter((j) => j.arrived_at && !j.completed_at);
  const openCalls = calls.filter((c) => !["done", "cancelled"].includes(c.status));
  const unpaid = docs.filter((d) => d.type === "invoice" && d.status === "sent");
  const unpaidTotal = unpaid.reduce((s, d) => s + computeTotals(d.items || [], d.tax_enabled ? d.tax_rate : 0).total, 0);
  const quotesWaiting = docs.filter((d) => d.type === "quote" && d.status === "sent");
  // Quotes: active = draft/sent and still valid; expired = draft/sent past "valid until";
  // invoiced = turned into an invoice.
  const today = localISO();
  const quotes = docs.filter((d) => d.type === "quote");
  const openQuote = (q) => q.status === "draft" || q.status === "sent";
  const qActive = quotes.filter((q) => openQuote(q) && (!q.due_date || q.due_date >= today));
  const qExpired = quotes.filter((q) => openQuote(q) && q.due_date && q.due_date < today);
  const qAccepted = quotes.filter((q) => q.status === "accepted");
  const qInvoiced = quotes.filter((q) => q.status === "converted");
  const qDeclined = quotes.filter((q) => q.status === "declined");
  const qValue = (list) => list.reduce((sum, q) => sum + computeTotals(q.items || [], q.tax_enabled ? q.tax_rate : 0).total, 0);
  const quoteSlices = [
    { label: "Active", value: qActive.length, color: "#3A86FF" },
    { label: "Expired", value: qExpired.length, color: "#FF7A6E" },
    { label: "Accepted", value: qAccepted.length, color: "#F0A836" },
    { label: "Invoiced", value: qInvoiced.length, color: "#4CC38A" },
    { label: "Declined", value: qDeclined.length, color: "#9BA7B5" }
  ].filter((d) => d.value > 0);
  const activeRet = retainers.filter((r) => r.status === "active");
  const retIncome = activeRet.reduce((s, r) => s + Number(r.monthly_fee || 0), 0);

  const byTech = groupTop(pending, (j) => j.technician_name, 4);
  const byClient = groupTop(pending, (j) => j.client_name, 7);
  const maxClient = Math.max(1, ...byClient.map((d) => d.value));

  const logged = jobCards.filter((j) => localDayOf(j.created_at) === day);
  const completed = jobCards.filter((j) => localDayOf(j.completed_at) === day);
  const invoicedDay = docs.filter((d) => d.type === "invoice" && isoDay(d.issue_date) === day);
  const callsDay = calls.filter((c) => localDayOf(c.created_at) === day);

  // Invoices raised per day, last 14 days.
  const bars = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const k = localISO(d);
    const dayDocs = docs.filter((x) => x.type === "invoice" && isoDay(x.issue_date) === k);
    bars.push({
      k,
      label: d.toLocaleDateString("en-ZA", { day: "2-digit", month: "short" }),
      count: dayDocs.length,
      total: dayDocs.reduce((s, x) => s + computeTotals(x.items || [], x.tax_enabled ? x.tax_rate : 0).total, 0)
    });
  }
  const maxBar = Math.max(1, ...bars.map((b) => b.total));

  async function refresh() {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  }

  const dayLabel = new Date(day + "T12:00:00").toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long" });

  return (
    <>
      <Topbar company={company} onLogout={onLogout} onEdit={onEdit} />
      <div className="container">
        <AdminTabs active="overview" onChange={onSection} />

        <div className="ov-head">
          <div>
            <h1>Dashboard</h1>
            <p>
              {new Date().toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · Welcome back, {name}
            </p>
          </div>
          <button className="btn btn-sm" disabled={refreshing} onClick={refresh}>
            <span className={refreshing ? "spin" : ""}>⟳</span> {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        <div className="ov-quick">
          <button className="btn btn-sm btn-primary" onClick={() => onNewDoc("quote")}>
            + Quote
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => onNewDoc("invoice")}>
            + Invoice
          </button>
          <button className="btn btn-sm btn-primary" onClick={onNewJob}>
            + Job card
          </button>
        </div>

        <div className="ov-stats">
          <button className="ov-stat" onClick={() => onSection("calls")}>
            <span className="ov-ico" style={{ background: "rgba(46,196,182,0.16)", color: "#2EC4B6" }}>☎</span>
            <b>{openCalls.length}</b>
            <span>Open calls</span>
          </button>
          <button className="ov-stat" onClick={() => onSection("jobcards")}>
            <span className="ov-ico" style={{ background: "rgba(240,168,54,0.16)", color: "#F0A836" }}>⚑</span>
            <b>{onSiteNow.length}</b>
            <span>On site now</span>
          </button>
          <button className="ov-stat" onClick={() => onSection("documents")}>
            <span className="ov-ico" style={{ background: "rgba(255,122,110,0.16)", color: "#FF7A6E" }}>R</span>
            <b>R{money(unpaidTotal)}</b>
            <span>Unpaid ({unpaid.length})</span>
          </button>
          <button className="ov-stat" onClick={() => onSection("retainers")}>
            <span className="ov-ico" style={{ background: "rgba(127,178,255,0.16)", color: "#7FB2FF" }}>↻</span>
            <b>R{money(retIncome)}</b>
            <span>Retainers / month ({activeRet.length})</span>
          </button>
        </div>

        <section className="ov-card">
          <div className="ov-card-head">
            <h2>Quotes</h2>
            <p>
              {quotes.length} quote{quotes.length === 1 ? "" : "s"} in total
            </p>
          </div>
          <div className="ov-qgrid">
            <button className="ov-q" onClick={() => onSection("documents")}>
              <span className="ov-q-dot" style={{ background: "#3A86FF" }} />
              <b>{qActive.length}</b>
              <span>Active</span>
              <small>R{money(qValue(qActive))}</small>
            </button>
            <button className="ov-q" onClick={() => onSection("documents")}>
              <span className="ov-q-dot" style={{ background: "#FF7A6E" }} />
              <b>{qExpired.length}</b>
              <span>Expired</span>
              <small>R{money(qValue(qExpired))}</small>
            </button>
            <button className="ov-q" onClick={() => onSection("documents")}>
              <span className="ov-q-dot" style={{ background: "#4CC38A" }} />
              <b>{qInvoiced.length}</b>
              <span>Invoiced</span>
              <small>R{money(qValue(qInvoiced))}</small>
            </button>
          </div>
          {quoteSlices.length > 0 && (
            <div className="ov-panel ov-donut-row">
              <Donut data={quoteSlices} />
              <div>
                <div className="ov-label">Quotes by status</div>
                {quoteSlices.map((d) => (
                  <div key={d.label} className="ov-legend">
                    <i style={{ background: d.color }} /> {d.label} <b>{d.value}</b>
                  </div>
                ))}
                {quotes.length > 0 && (
                  <div className="hint" style={{ margin: "8px 0 0" }}>
                    Win rate: <b style={{ color: "var(--ink)" }}>{Math.round(((qAccepted.length + qInvoiced.length) / quotes.length) * 100)}%</b>
                  </div>
                )}
              </div>
            </div>
          )}
          {qExpired.length > 0 && (
            <>
              <div className="ov-label" style={{ padding: "4px 18px 0" }}>
                Expired — follow up
              </div>
              <div className="ov-list">
                {qExpired
                  .slice()
                  .sort((a, b) => (b.due_date || "").localeCompare(a.due_date || ""))
                  .slice(0, 6)
                  .map((q) => (
                    <button key={q.id} className="ov-row" onClick={() => onOpenDoc(q)}>
                      <span>{q.client_name}</span>
                      <span className="mono">{q.number}</span>
                      <span className="ov-late">{fmtDate(q.due_date)}</span>
                    </button>
                  ))}
              </div>
            </>
          )}
        </section>

        <section className="ov-card">
          <div className="ov-card-head">
            <h2>Pending invoice</h2>
            <p>Completed job cards not invoiced yet</p>
          </div>
          <div className="ov-big">
            <span className="ov-ico lg" style={{ background: "rgba(240,168,54,0.16)", color: "#F0A836" }}>▤</span>
            <div>
              <b>{pending.length}</b>
              <span>Pending invoice</span>
            </div>
          </div>
          {pending.length > 0 && (
            <div className="ov-panel ov-donut-row">
              <Donut data={byTech} />
              <div>
                <div className="ov-label">Pending by technician</div>
                {byTech.map((d) => (
                  <div key={d.label} className="ov-legend">
                    <i style={{ background: d.color }} /> {d.label} <b>{d.value}</b>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="ov-mini">
            <div>
              <span className="ov-ico" style={{ background: "rgba(255,122,110,0.16)", color: "#FF7A6E" }}>!</span>
              <b>{overdue.length}</b>
              <span>Overdue (7d+)</span>
            </div>
            <div>
              <span className="ov-ico" style={{ background: "rgba(155,167,181,0.16)", color: "#9BA7B5" }}>?</span>
              <b>{qAccepted.length}</b>
              <span>Quotes accepted, not invoiced</span>
            </div>
            <div>
              <span className="ov-ico" style={{ background: "rgba(185,140,255,0.16)", color: "#B98CFF" }}>✎</span>
              <b>{proposals.filter((p) => p.status === "sent").length}</b>
              <span>Proposals sent</span>
            </div>
          </div>
          {pending.length > 0 && (
            <div className="ov-panel">
              <div className="ov-label">Pending by client</div>
              {byClient.map((d) => (
                <div key={d.label} className="ov-bar" title={d.others ? d.others.join(", ") : d.label}>
                  <span className="ov-bar-label">{d.label}</span>
                  <span className="ov-bar-track">
                    <span className="ov-bar-fill" style={{ width: `${(d.value / maxClient) * 100}%` }} />
                  </span>
                  <span className="ov-bar-val">{d.value}</span>
                </div>
              ))}
            </div>
          )}
          {pending.length > 0 && (
            <div className="ov-list">
              {pending
                .slice()
                .sort((a, b) => new Date(a.completed_at) - new Date(b.completed_at))
                .slice(0, 8)
                .map((j) => (
                  <button key={j.id} className="ov-row" onClick={() => onOpenJob(j)}>
                    <span>{j.client_name}</span>
                    <span className="mono">{jcRef(j)}</span>
                    <span className={daysAgo(j.completed_at) >= 7 ? "ov-late" : "ov-dim"}>{Math.floor(daysAgo(j.completed_at))}d</span>
                  </button>
                ))}
            </div>
          )}
        </section>

        <section className="ov-card">
          <div className="ov-card-head ov-card-head-row">
            <div>
              <h2>Job card activity</h2>
              <p>{dayLabel}</p>
            </div>
            <input type="date" className="ov-date" value={day} max={localISO()} onChange={(e) => setDay(e.target.value || localISO())} />
          </div>

          {[
            {
              key: "calls",
              icon: "☎",
              color: ["rgba(46,196,182,0.16)", "#2EC4B6"],
              n: callsDay.length,
              label: "Client calls logged",
              rows: callsDay.map((c) => ({ id: c.id, a: c.client_name, b: callRef(c.id), c: URGENCY[c.urgency] || "", open: () => onOpenCall(c) }))
            },
            {
              key: "logged",
              icon: "▦",
              color: ["rgba(127,178,255,0.16)", "#7FB2FF"],
              n: logged.length,
              label: "Job cards logged",
              rows: logged.map((j) => ({ id: j.id, a: j.client_name, b: jcRef(j), c: j.technician_name || "", open: () => onOpenJob(j) }))
            },
            {
              key: "done",
              icon: "✓",
              color: ["rgba(76,195,138,0.16)", "#4CC38A"],
              n: completed.length,
              label: "Jobs completed",
              rows: completed.map((j) => ({ id: j.id, a: j.client_name, b: jcRef(j), c: j.signed_by || j.technician_name || "", open: () => onOpenJob(j) }))
            },
            {
              key: "inv",
              icon: "R",
              color: ["rgba(58,134,255,0.16)", "#3A86FF"],
              n: invoicedDay.length,
              label: "Invoices raised",
              rows: invoicedDay.map((d) => ({
                id: d.id,
                a: d.client_name,
                b: d.number,
                c: "R" + money(computeTotals(d.items || [], d.tax_enabled ? d.tax_rate : 0).total),
                open: () => onOpenDoc(d)
              }))
            }
          ].map((blk) => (
            <div key={blk.key} className="ov-block">
              <div className="ov-big">
                <span className="ov-ico lg" style={{ background: blk.color[0], color: blk.color[1] }}>
                  {blk.icon}
                </span>
                <div>
                  <b>{blk.n}</b>
                  <span>{blk.label}</span>
                </div>
              </div>
              {blk.rows.length > 0 && (
                <div className="ov-list">
                  {blk.rows.map((r) => (
                    <button key={r.id} className="ov-row" onClick={r.open}>
                      <span>{r.a}</span>
                      <span className="mono">{r.b}</span>
                      <span className="ov-dim">{r.c}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          <div className="ov-block">
            <div className="ov-label">Invoices — last 14 days</div>
            <div className="ov-chart">
              {bars.map((b) => (
                <div key={b.k} className="ov-col" title={`${b.label}: ${b.count} invoice${b.count === 1 ? "" : "s"} · R${money(b.total)}`}>
                  <span className="ov-col-bar" style={{ height: `${b.total ? Math.max(4, (b.total / maxBar) * 100) : 0}%` }} />
                </div>
              ))}
            </div>
            <div className="ov-axis">
              {bars
                .filter((_, i) => i % 2 === 0)
                .map((b) => (
                  <span key={b.k}>{b.label}</span>
                ))}
            </div>
          </div>
        </section>
      </div>
    </>
  );
}

// ---------------- App ----------------
// A ?portal=<token> link opens the client portal instead of the staff app.
export default function App() {
  const token = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("portal") : null;
  return token ? <ClientPortal token={token} /> : <StaffApp />;
}

function StaffApp() {
  const [loading, setLoading] = useState(true);
  const [companies, setCompanies] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [session, setSession] = useState(null); // { role: 'admin'|'technician', company, technician? }
  const [docs, setDocs] = useState([]);
  const [jobCards, setJobCards] = useState([]);
  const [retainers, setRetainers] = useState([]);
  const [currentRetainer, setCurrentRetainer] = useState(null);
  const [proposals, setProposals] = useState([]);
  const [serviceCalls, setServiceCalls] = useState([]);
  const [currentCall, setCurrentCall] = useState(null);
  const [jobCardPrefill, setJobCardPrefill] = useState(null);
  const [currentProposal, setCurrentProposal] = useState(null);
  const [view, setViewState] = useState("login");
  // Remember where the user has been so the Back button works everywhere.
  const viewRef = useRef("login");
  const historyRef = useRef([]);
  function setView(next) {
    const prev = viewRef.current;
    if (prev !== next) {
      historyRef.current.push(prev);
      if (historyRef.current.length > 40) historyRef.current.shift();
    }
    viewRef.current = next;
    setViewState(next);
  }
  function resetView(next) {
    historyRef.current = [];
    viewRef.current = next;
    setViewState(next);
  }
  const [currentDoc, setCurrentDoc] = useState(null);
  const [formInitial, setFormInitial] = useState(null);
  const [currentJobCard, setCurrentJobCard] = useState(null);
  const [jobCardFormInitial, setJobCardFormInitial] = useState(null);
  const [filter, setFilter] = useState("all");
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    refreshCompanies();
    refreshTechnicians();
  }, []);

  async function refreshCompanies() {
    setLoading(true);
    const { data, error } = await supabase.from("companies").select("*").order("created_at", { ascending: true });
    if (error) {
      setLoadError(error.message);
      setLoading(false);
      return;
    }
    setCompanies(data || []);
    setLoading(false);
  }

  async function refreshTechnicians() {
    const { data } = await supabase.from("technicians").select("*");
    setTechnicians(data || []);
    // If the signed-in user's own record changed, keep the session up to date.
    setSession((prev) => {
      if (!prev?.user) return prev;
      const fresh = (data || []).find((t) => t.id === prev.user.id);
      return fresh ? { ...prev, user: fresh, technician: prev.technician ? fresh : prev.technician } : prev;
    });
  }

  async function loadDocs(companyId) {
    const { data, error } = await supabase.from("documents").select("*").eq("company_id", companyId);
    if (!error) setDocs(data || []);
  }

  async function loadCalls(companyId) {
    const { data, error } = await supabase.from("service_calls").select("*").eq("company_id", companyId);
    if (!error) setServiceCalls(data || []);
  }

  async function loadProposals(companyId) {
    const { data, error } = await supabase.from("proposals").select("*").eq("company_id", companyId);
    if (!error) setProposals(data || []);
  }

  async function loadRetainers(companyId) {
    const { data, error } = await supabase.from("retainers").select("*").eq("company_id", companyId);
    if (!error) setRetainers(data || []);
  }

  async function loadJobCards(companyId) {
    const { data, error } = await supabase.from("job_cards").select("*").eq("company_id", companyId);
    if (!error) setJobCards(data || []);
  }

  async function handleLoggedIn(sessionObj) {
    setSession(sessionObj);
    await loadJobCards(sessionObj.company.id);
    if (sessionObj.role === "admin") {
      await loadDocs(sessionObj.company.id);
      loadRetainers(sessionObj.company.id);
      loadProposals(sessionObj.company.id);
      loadCalls(sessionObj.company.id);
      setFilter("all");
      resetView("overview");
    } else {
      resetView("jobcards");
    }
  }

  function handleLogout() {
    setSession(null);
    setRetainers([]);
    setProposals([]);
    setCurrentProposal(null);
    setServiceCalls([]);
    setCurrentCall(null);
    setJobCardPrefill(null);
    setCurrentRetainer(null);
    setDocs([]);
    setJobCards([]);
    resetView("login");
  }

  const company = session?.company;
  const isAdmin = session?.role === "admin";
  const isSuperAdmin = isAdmin && !!session?.superAdmin;
  currentUserIsSuperAdmin = isSuperAdmin;
  openCallsCount = serviceCalls.filter((c) => !["done", "cancelled"].includes(c.status)).length;
  const roleSubtitle = session?.user
    ? `${session.user.name} (${ROLE_LABELS[userRole(session.user)].toLowerCase()})`
    : null;

  function goSection(key) {
    if (key === "documents") setView("dashboard");
    else setView(key);
  }

  function docToFormInitial(d) {
    return {
      type: d.type,
      number: d.number,
      editingId: d.id,
      client: { name: d.client_name, address: d.client_address, email: d.client_email },
      issueDate: d.issue_date,
      dueDate: d.due_date,
      items: d.items.map((it) => ({ desc: it.desc, qty: it.qty, price: it.price })),
      taxEnabled: d.tax_enabled,
      taxRate: d.tax_rate,
      notes: d.notes,
      terms: d.terms
    };
  }

  function openNewDoc(type, prefill) {
    setFormInitial(
      prefill || {
        type,
        client: { name: "", address: "", email: "" },
        issueDate: todayISO(),
        dueDate: plusDays(todayISO(), 14),
        items: [{ desc: "", qty: 1, price: 0 }],
        taxRate: 0,
        notes: "",
        terms: type === "quote" ? "This quote is valid for 30 days." : "Payment due within 14 days."
      }
    );
    setView("newdoc");
  }

  function openJobCardForm(prefill) {
    setJobCardPrefill(null);
    setJobCardFormInitial(prefill || null);
    setView("jobcard-new");
  }

  if (loading) {
    return (
      <div className="center-screen">
        <div className="brand-hero">
          <JobflowLogo size={72} />
          <JobflowWordmark big />
          <p className="hint">Loading…</p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="center-screen">
        <div className="panel">
          <h1>Couldn't connect</h1>
          <p className="sub">{loadError}</p>
          <p className="hint">Check that VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set correctly.</p>
        </div>
      </div>
    );
  }

  if (companies.length < 2) {
    const which = companies.length === 0 ? "A" : "B";
    return (
      <Setup
        which={which}
        existingUsernames={companies.map((c) => c.username)}
        onCreated={refreshCompanies}
      />
    );
  }

  if (!session) {
    return <Login companies={companies} technicians={technicians} onLoggedIn={handleLoggedIn} />;
  }

  // Technicians can only ever reach job-card screens, regardless of what
  // view state may have been left over from before.
  const effectiveView = isAdmin ? view : view.startsWith("jobcard") ? view : "jobcards";
  const homeView = isAdmin ? "overview" : "jobcards";
  const FORM_VIEWS = ["newdoc", "jobcard-new"];
  function confirmLeave() {
    return !FORM_VIEWS.includes(viewRef.current) || confirm("Leave this page? Anything you haven't saved will be lost.");
  }
  const SECTION_OF = {
    overview: "overview",
    dashboard: "documents",
    viewdoc: "documents",
    newdoc: "documents",
    jobcards: "jobcards",
    "jobcard-view": "jobcards",
    "jobcard-new": "jobcards",
    calls: "calls",
    "call-view": "calls",
    retainers: "retainers",
    "retainer-edit": "retainers",
    proposals: "proposals",
    "proposal-edit": "proposals",
    technicians: "technicians",
    settings: "settings"
  };
  appShell = {
    show: isAdmin,
    active: SECTION_OF[effectiveView] || "",
    company,
    onLogout: handleLogout,
    go: (k) => {
      if (!confirmLeave()) return;
      if (k === "overview") resetView("overview");
      else goSection(k);
    }
  };
  appNav = {
    atHome: effectiveView === homeView,
    onHome: () => {
      if (!confirmLeave()) return;
      resetView(homeView);
    },
    onBack: () => {
      if (!confirmLeave()) return;
      const h = historyRef.current;
      while (h.length) {
        const prev = h.pop();
        // Skip the login screen, half-filled forms and the page we're already on.
        if (prev === "login" || FORM_VIEWS.includes(prev) || prev === viewRef.current) continue;
        if (!isAdmin && !prev.startsWith("jobcard")) continue;
        viewRef.current = prev;
        setViewState(prev);
        return;
      }
      resetView(homeView);
    }
  };

  if (effectiveView === "retainers" && isAdmin) {
    return (
      <RetainerList
        company={company}
        retainers={retainers}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onSection={goSection}
        onNew={() => {
          setCurrentRetainer(newRetainer(company.id));
          setView("retainer-edit");
        }}
        onOpen={(r) => {
          setCurrentRetainer(r);
          setView("retainer-edit");
        }}
      />
    );
  }

  if (effectiveView === "retainer-edit" && currentRetainer && isAdmin) {
    const aiAuth = session.user
      ? { companyId: company.id, username: session.user.username, password: session.user.password }
      : { companyId: company.id, username: company.username, password: company.password };
    return (
      <RetainerEditor
        key={currentRetainer.id}
        company={company}
        initial={currentRetainer}
        aiAuth={aiAuth}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onBack={() => setView("retainers")}
        onSaved={(saved) => {
          setRetainers((prev) => (prev.some((x) => x.id === saved.id) ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved]));
          setCurrentRetainer(saved);
        }}
        onDeleted={(id) => {
          setRetainers((prev) => prev.filter((x) => x.id !== id));
          setCurrentRetainer(null);
          setView("retainers");
        }}
        onCreateInvoice={(r) => {
          const month = new Date().toLocaleDateString("en-ZA", { month: "long", year: "numeric" });
          openNewDoc("invoice", {
            type: "invoice",
            client: { name: r.client_name || "", address: r.client_address || "", email: r.client_email || "" },
            issueDate: todayISO(),
            dueDate: plusDays(todayISO(), 14),
            items: [{ desc: `${r.title || "Monthly retainer"} – ${month}`, qty: 1, price: Number(r.monthly_fee) || 0 }],
            retainerId: r.id,
            taxRate: 0,
            notes: "",
            terms: "Payment due within 14 days."
          });
        }}
      />
    );
  }

  if (effectiveView === "overview" && isAdmin) {
    return (
      <Overview
        company={company}
        me={session.user || null}
        docs={docs}
        jobCards={jobCards}
        calls={serviceCalls}
        retainers={retainers}
        proposals={proposals}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onSection={goSection}
        onRefresh={async () => {
          const id = company.id;
          await Promise.all([loadDocs(id), loadJobCards(id), loadCalls(id), loadRetainers(id), loadProposals(id)]);
        }}
        onOpenJob={(j) => {
          setCurrentJobCard(j);
          setView("jobcard-view");
        }}
        onOpenDoc={(d) => {
          setCurrentDoc(d);
          setView("viewdoc");
        }}
        onOpenCall={(c) => {
          setCurrentCall(c);
          setView("call-view");
        }}
        onNewDoc={(type) => openNewDoc(type)}
        onNewJob={() => openJobCardForm(null)}
      />
    );
  }

  if (effectiveView === "calls" && isAdmin) {
    return (
      <CallList
        company={company}
        calls={serviceCalls}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onSection={(k) => {
          if (k === "calls") loadCalls(company.id);
          goSection(k);
        }}
        onOpen={(c) => {
          setCurrentCall(c);
          setView("call-view");
        }}
      />
    );
  }

  if (effectiveView === "call-view" && currentCall && isAdmin) {
    const linked = currentCall.job_card_id ? jobCards.find((j) => j.id === currentCall.job_card_id) : null;
    return (
      <CallView
        company={company}
        call={currentCall}
        jobCard={linked}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onBack={() => setView("calls")}
        onChanged={(c) => {
          setServiceCalls((prev) => prev.map((x) => (x.id === c.id ? c : x)));
          setCurrentCall(c);
        }}
        onDeleted={(id) => {
          setServiceCalls((prev) => prev.filter((x) => x.id !== id));
          setCurrentCall(null);
          setView("calls");
        }}
        onCreateJobCard={(c) => {
          const ret = retainers.find((x) => x.id === c.retainer_id);
          setJobCardFormInitial(null);
          setJobCardPrefill({
            service_call_id: c.id,
            retainer_id: c.retainer_id,
            client_name: c.client_name,
            site_address: [c.location, ret && ret.client_address].filter(Boolean).join("\n"),
            description:
              c.description +
              `\n\nLogged by ${c.contact_name || "client"}${c.contact_phone ? " (" + c.contact_phone + ")" : ""} · ${callRef(c.id)} · ${URGENCY[c.urgency] || "Normal"}`
          });
          setView("jobcard-new");
        }}
        onOpenJobCard={(j) => {
          setCurrentJobCard(j);
          setView("jobcard-view");
        }}
      />
    );
  }

  if (effectiveView === "proposals" && isAdmin) {
    return (
      <RetainerList
        kind="proposal"
        company={company}
        retainers={proposals}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onSection={goSection}
        onNew={() => {
          setCurrentProposal({ ...newRetainer(company.id), term_months: 12 });
          setView("proposal-edit");
        }}
        onOpen={(r) => {
          setCurrentProposal(r);
          setView("proposal-edit");
        }}
      />
    );
  }

  if (effectiveView === "proposal-edit" && currentProposal && isAdmin) {
    const aiAuth = session.user
      ? { companyId: company.id, username: session.user.username, password: session.user.password }
      : { companyId: company.id, username: company.username, password: company.password };
    return (
      <RetainerEditor
        kind="proposal"
        key={currentProposal.id}
        company={company}
        initial={currentProposal}
        aiAuth={aiAuth}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onBack={() => setView("proposals")}
        onSaved={(saved) => {
          setProposals((prev) => (prev.some((x) => x.id === saved.id) ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved]));
          setCurrentProposal(saved);
        }}
        onDeleted={(id) => {
          setProposals((prev) => prev.filter((x) => x.id !== id));
          setCurrentProposal(null);
          setView("proposals");
        }}
        onStartRetainer={(p) => {
          // New retainer pre-filled from the proposal; the assistant already knows the background.
          setCurrentRetainer({
            ...newRetainer(company.id),
            title: p.title || "",
            client_name: p.client_name || "",
            client_address: p.client_address || "",
            client_email: p.client_email || "",
            monthly_fee: Number(p.monthly_fee) || 0,
            term_months: p.term_months || 12,
            chat: [
              {
                role: "user",
                content:
                  "This retainer follows the proposal below, which the client has seen. Use it for the scope, rates and fee.\n\n" +
                  (p.agreement_text || "").slice(0, 7000),
                at: new Date().toISOString()
              },
              {
                role: "assistant",
                content: "Got it. I've filled in the client details and suggested fee from the proposal. Tell me if anything changed, or ask me to write the agreement.",
                at: new Date().toISOString()
              }
            ]
          });
          setView("retainer-edit");
        }}
      />
    );
  }

  if (effectiveView === "settings" && isAdmin) {
    return (
      <Settings
        company={company}
        onLogout={handleLogout}
        onCancel={() => setView("dashboard")}
        onSaved={(updated) => {
          setSession({ ...session, company: updated });
          setCompanies((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
          setView("dashboard");
        }}
      />
    );
  }

  if (effectiveView === "technicians" && isSuperAdmin) {
    return (
      <TechnicianManager
        company={company}
        technicians={technicians}
        currentUser={session.user}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onSection={goSection}
        onChanged={refreshTechnicians}
      />
    );
  }

  if (effectiveView === "newdoc" && isAdmin) {
    return (
      <DocumentForm
        company={company}
        initial={formInitial}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onCancel={() => setView(formInitial.editingId ? "viewdoc" : "dashboard")}
        onSaved={async (newDoc, updatedCompany) => {
          setDocs((prev) => {
            const updated = prev.map((d) => (d.id === formInitial.convertedFromId ? { ...d, status: "converted" } : d));
            return [...updated, newDoc];
          });
          setSession({ ...session, company: updatedCompany });
          setCompanies((prev) => prev.map((c) => (c.id === updatedCompany.id ? updatedCompany : c)));

          if (formInitial.linkedJobCardId) {
            const statusField = formInitial.linkedJobCardField === "quote_id" ? "quoted" : "invoiced";
            const { data: updatedCard } = await supabase
              .from("job_cards")
              .update({ [formInitial.linkedJobCardField]: newDoc.id, status: statusField })
              .eq("id", formInitial.linkedJobCardId)
              .select()
              .single();
            if (updatedCard) setJobCards((prev) => prev.map((jc) => (jc.id === updatedCard.id ? updatedCard : jc)));
          }

          setCurrentDoc(newDoc);
          setFilter("all");
          setView("viewdoc");
        }}
        onUpdated={(updated) => {
          setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
          setCurrentDoc(updated);
          setView("viewdoc");
        }}
      />
    );
  }

  if (effectiveView === "viewdoc" && currentDoc && isAdmin) {
    return (
      <DocumentView
        company={company}
        doc={currentDoc}
        copyTargets={isSuperAdmin ? companies.filter((c) => c.id !== company.id) : []}
        onCopied={async (newDoc, target) => {
          setCompanies((prev) => prev.map((c) => (c.id === target.id ? target : c)));
          const canSwitch = session.user && userRole(session.user) === "super_admin";
          if (
            canSwitch &&
            confirm(`Copied to ${target.name} as ${newDoc.number}.\n\nOpen it now? (You'll switch to ${target.name}.)`)
          ) {
            await handleLoggedIn({ ...session, company: target });
            setCurrentDoc(newDoc);
            setView("viewdoc");
          } else if (!canSwitch) {
            alert(`Copied to ${target.name} as ${newDoc.number}. Sign in to ${target.name} to see it.`);
          }
        }}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onEditDoc={(d) => {
          setFormInitial(docToFormInitial(d));
          setView("newdoc");
        }}
        onBack={() => setView("dashboard")}
        onChanged={(updated) => {
          setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
          setCurrentDoc(updated);
        }}
        onDeleted={(id) => {
          setDocs((prev) => prev.filter((d) => d.id !== id));
          setView("dashboard");
        }}
        onConvert={(quote) =>
          openNewDoc("invoice", {
            type: "invoice",
            client: { name: quote.client_name, address: quote.client_address, email: quote.client_email },
            issueDate: todayISO(),
            dueDate: plusDays(todayISO(), 14),
            items: quote.items.map((it) => ({ desc: it.desc, qty: it.qty, price: it.price })),
            taxEnabled: quote.tax_enabled,
            taxRate: quote.tax_rate,
            notes: quote.notes,
            terms: "Payment due within 14 days.",
            convertedFromId: quote.id
          })
        }
      />
    );
  }

  if (effectiveView === "jobcard-new") {
    return (
      <JobCardForm
        key={jobCardPrefill ? "call-" + jobCardPrefill.service_call_id : jobCardFormInitial ? jobCardFormInitial.id : "new"}
        company={company}
        technician={session.user || null}
        initial={jobCardFormInitial}
        prefill={jobCardPrefill}
        assignOptions={
          isAdmin
            ? technicians.filter((t) => t.company_id === company.id || userRole(t) === "super_admin").sort((a, b) => a.name.localeCompare(b.name))
            : null
        }
        subtitle={roleSubtitle}
        onLogout={handleLogout}
        onCancel={() => {
          const fromCall = jobCardPrefill;
          setJobCardPrefill(null);
          setView(fromCall ? "call-view" : jobCardFormInitial ? "jobcard-view" : "jobcards");
        }}
        onSaved={async (saved) => {
          if (jobCardPrefill && jobCardPrefill.service_call_id) {
            const { data: updatedCall } = await supabase
              .from("service_calls")
              .update({ job_card_id: saved.id, status: "assigned", updated_at: new Date().toISOString() })
              .eq("id", jobCardPrefill.service_call_id)
              .select()
              .single();
            if (updatedCall) {
              setServiceCalls((prev) => prev.map((c) => (c.id === updatedCall.id ? updatedCall : c)));
              setCurrentCall(updatedCall);
            }
            setJobCardPrefill(null);
          }
          setJobCards((prev) => {
            const exists = prev.some((jc) => jc.id === saved.id);
            return exists ? prev.map((jc) => (jc.id === saved.id ? saved : jc)) : [...prev, saved];
          });
          setCurrentJobCard(saved);
          setView("jobcard-view");
        }}
      />
    );
  }

  if (effectiveView === "jobcard-view" && currentJobCard) {
    return (
      <JobCardView
        company={company}
        jobCard={currentJobCard}
        isAdmin={isAdmin}
        me={session.user || null}
        subtitle={roleSubtitle}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onBack={() => setView("jobcards")}
        onEditCard={(jc) => openJobCardForm(jc)}
        onChanged={(updated) => {
          setCurrentJobCard(updated);
          setJobCards((prev) => prev.map((jc) => (jc.id === updated.id ? updated : jc)));
        }}
        onDeleted={(id) => {
          setJobCards((prev) => prev.filter((jc) => jc.id !== id));
          setView("jobcards");
        }}
        onConvert={(jobCard, type) => {
          const spares = type === "quote" ? jobCard.spares_needed : jobCard.spares_used;
          openNewDoc(type, {
            type,
            client: { name: jobCard.client_name, address: jobCard.site_address, email: "" },
            issueDate: todayISO(),
            dueDate: plusDays(todayISO(), 14),
            items: spares.map((it) => ({ desc: it.desc, qty: it.qty, price: it.price })),
            taxRate: 0,
            notes: jobCard.description || "",
            terms: type === "quote" ? "This quote is valid for 30 days." : "Payment due within 14 days.",
            linkedJobCardId: jobCard.id,
            linkedJobCardField: type === "quote" ? "quote_id" : "invoice_id"
          });
        }}
      />
    );
  }

  if (effectiveView === "jobcards") {
    return (
      <JobCardList
        company={company}
        jobCards={jobCards}
        isAdmin={isAdmin}
        me={session.user || null}
        onLogout={handleLogout}
        onEdit={() => setView("settings")}
        onSection={goSection}
        onNew={() => openJobCardForm(null)}
        onOpen={(jc) => {
          setCurrentJobCard(jc);
          setView("jobcard-view");
        }}
      />
    );
  }

  return (
    <Dashboard
      company={company}
      docs={docs}
      filter={filter}
      setFilter={setFilter}
      onLogout={handleLogout}
      onEdit={() => setView("settings")}
      onSection={goSection}
      onNew={() => openNewDoc("quote")}
      onOpen={(d) => {
        setCurrentDoc(d);
        setView("viewdoc");
      }}
    />
  );
}
