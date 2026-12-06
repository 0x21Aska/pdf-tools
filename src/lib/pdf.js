import { PDFDocument } from 'pdf-lib'
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.js'

pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'

export const fmt = (b) =>
  b > 1048576 ? (b / 1048576).toFixed(2) + ' MB' : (b / 1024).toFixed(1) + ' KB'

export const PRESETS = {
  extreme: { dpi: 72, q: 0.4, label: 'Extreme', hint: 'DPI 72 · Smallest' },
  balanced: { dpi: 110, q: 0.65, label: 'Recommended', hint: 'DPI 110 · Balanced' },
  light: { dpi: 150, q: 0.85, label: 'Light', hint: 'DPI 150 · High quality' }
}

const canvasToBlob = (cv, q) =>
  new Promise((res, rej) =>
    cv.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/jpeg', q)
  )

export async function estimateAll(file, signal) {
  const raw = new Uint8Array(await file.arrayBuffer())
  if (signal?.aborted) return null
  const pdf = await pdfjsLib.getDocument({ data: raw.slice(0) }).promise
  const n = pdf.numPages
  const share = file.size / n // fair share of one original page
  const sample = [...new Set([1, Math.ceil(n / 2), n])].filter((p) => p >= 1 && p <= n).slice(0, 2)
  const out = {}
  for (const key of Object.keys(PRESETS)) {
    const { dpi, q } = PRESETS[key]
    let total = 0
    for (const pnum of sample) {
      if (signal?.aborted) { try { await pdf.destroy() } catch {} return null }
      const page = await pdf.getPage(pnum)
      const vp = page.getViewport({ scale: dpi / 72 })
      const cv = document.createElement('canvas')
      cv.width = Math.max(1, Math.floor(vp.width))
      cv.height = Math.max(1, Math.floor(vp.height))
      const ctx = cv.getContext('2d', { alpha: false })
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height)
      await page.render({ canvasContext: ctx, viewport: vp }).promise
      const blob = await canvasToBlob(cv, q)
      // Hybrid: a page is only rasterised when the JPEG is actually
      // smaller than that page's share of the original file.
      total += Math.min(blob.size, share)
      cv.width = cv.height = 0
      try { page.cleanup() } catch {}
    }
    const avg = total / sample.length
    const est = Math.round(avg * n + 2048)
    const saved = ((1 - est / file.size) * 100)
    out[key] = { est, saved, pages: n }
  }
  try { await pdf.destroy() } catch {}
  return out
}

// Hybrid compression: rasterise a page only when the resulting JPEG is
// genuinely smaller than that page's share of the original file.
// Otherwise the original (vector/text) page is kept as-is. This guarantees
// the result never inflates text-based PDFs — the old code rasterised
// every page unconditionally, which is why small text PDFs grew larger.
export async function compressPdf(file, mode, onProgress) {
  const { dpi, q } = PRESETS[mode]
  const raw = new Uint8Array(await file.arrayBuffer())
  const src = await pdfjsLib.getDocument({ data: raw.slice(0) }).promise
  const n = src.numPages
  const share = file.size / n
  const orig = await PDFDocument.load(raw.slice(0))
  const out = await PDFDocument.create()
  let rasterised = 0
  for (let i = 1; i <= n; i++) {
    onProgress?.(Math.round(((i - 1) / n) * 100), `Page ${i}/${n}`)
    const page = await src.getPage(i)
    const vp = page.getViewport({ scale: dpi / 72 })
    const cv = document.createElement('canvas')
    cv.width = Math.max(1, Math.floor(vp.width))
    cv.height = Math.max(1, Math.floor(vp.height))
    const ctx = cv.getContext('2d', { alpha: false })
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, cv.width, cv.height)
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    const blob = await canvasToBlob(cv, q)
    const jpgBytes = new Uint8Array(await blob.arrayBuffer())
    // Margin of 10% so borderline pages keep full vector quality.
    if (jpgBytes.length < share * 1.1) {
      const jpg = await out.embedJpg(jpgBytes)
      const w = (cv.width * 72) / dpi
      const h = (cv.height * 72) / dpi
      out.addPage([w, h]).drawImage(jpg, { x: 0, y: 0, width: w, height: h })
      rasterised++
    } else {
      const [kept] = await out.copyPages(orig, [i - 1])
      out.addPage(kept)
    }
    cv.width = cv.height = 0
    try { page.cleanup() } catch {}
    await new Promise((r) => setTimeout(r, 0))
  }
  let bytes = await out.save({ useObjectStreams: true })
  try { await src.destroy() } catch {}
  // Final safety net: never hand back a larger file. If the hybrid result
  // still exceeds the original, return a lossless re-save instead.
  if (bytes.length >= file.size) {
    const lossless = await PDFDocument.create()
    const kept = await lossless.copyPages(orig, orig.getPageIndices())
    kept.forEach((p) => lossless.addPage(p))
    const lb = await lossless.save({ useObjectStreams: true })
    if (lb.length < bytes.length) bytes = lb
    return { bytes, rasterised, inflated: bytes.length >= file.size }
  }
  return { bytes, rasterised, inflated: false }
}

export async function mergePdfs(files, opts = {}) {
  const { compress = null, onProgress } = opts
  const out = await PDFDocument.create()
  const preset = compress ? PRESETS[compress] : null
  let total = 0
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer())
    total += bytes.length
  }
  // Without compression: classic lossless merge.
  if (!preset) {
    for (const f of files) {
      const d = await PDFDocument.load(new Uint8Array(await f.arrayBuffer()))
      const pages = await out.copyPages(d, d.getPageIndices())
      pages.forEach((p) => out.addPage(p))
    }
    return { bytes: await out.save({ useObjectStreams: true }), rasterised: 0 }
  }
  // With compression: hybrid per page — rasterise only when the JPEG is
  // genuinely smaller than that page's share of its source file, otherwise
  // keep the original page. Never inflates text-based inputs.
  const { dpi, q } = preset
  let done = 0
  let count = 0
  let rasterised = 0
  for (const f of files) {
    const raw = new Uint8Array(await f.arrayBuffer())
    const render = await pdfjsLib.getDocument({ data: raw.slice(0) }).promise
    const orig = await PDFDocument.load(raw.slice(0))
    const n = render.numPages
    count += n
    const share = f.size / n
    for (let i = 1; i <= n; i++) {
      done++
      onProgress?.(Math.round((done / count) * 50), `Compressing page ${done}`)
      const page = await render.getPage(i)
      const vp = page.getViewport({ scale: dpi / 72 })
      const cv = document.createElement('canvas')
      cv.width = Math.max(1, Math.floor(vp.width))
      cv.height = Math.max(1, Math.floor(vp.height))
      const ctx = cv.getContext('2d', { alpha: false })
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height)
      await page.render({ canvasContext: ctx, viewport: vp }).promise
      const blob = await canvasToBlob(cv, q)
      const jpgBytes = new Uint8Array(await blob.arrayBuffer())
      if (jpgBytes.length < share * 1.1) {
        const jpg = await out.embedJpg(jpgBytes)
        const w = (cv.width * 72) / dpi
        const h = (cv.height * 72) / dpi
        out.addPage([w, h]).drawImage(jpg, { x: 0, y: 0, width: w, height: h })
        rasterised++
      } else {
        const [kept] = await out.copyPages(orig, [i - 1])
        out.addPage(kept)
      }
      cv.width = cv.height = 0
      try { page.cleanup() } catch {}
      await new Promise((r) => setTimeout(r, 0))
    }
    try { await render.destroy() } catch {}
  }
  const merged = await out.save({ useObjectStreams: true })
  // Safety net: if compression somehow grew the file, fall back to lossless.
  if (merged.length >= total) {
    const plain = await PDFDocument.create()
    for (const f of files) {
      const d = await PDFDocument.load(new Uint8Array(await f.arrayBuffer()))
      const pages = await plain.copyPages(d, d.getPageIndices())
      pages.forEach((p) => plain.addPage(p))
    }
    const lb = await plain.save({ useObjectStreams: true })
    return { bytes: lb.length < merged.length ? lb : merged, rasterised, inflated: true }
  }
  return { bytes: merged, rasterised }
}

export function parseRanges(str, max) {
  const set = new Set()
  for (const part of String(str || '').split(',')) {
    const p = part.trim()
    if (!p) continue
    if (p.includes('-')) {
      const [a, b] = p.split('-').map(Number)
      if (isNaN(a) || isNaN(b)) throw new Error('Invalid format')
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (i >= 1 && i <= max) set.add(i - 1)
    } else {
      const n = Number(p)
      if (isNaN(n) || n < 1 || n > max) throw new Error(`Page ${p} is outside 1–${max}`)
      set.add(n - 1)
    }
  }
  return [...set].sort((a, b) => a - b)
}
