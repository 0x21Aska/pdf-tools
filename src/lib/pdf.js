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
      total += blob.size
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

export async function compressPdf(file, mode, onProgress) {
  const { dpi, q } = PRESETS[mode]
  const buf = new Uint8Array(await file.arrayBuffer())
  const src = await pdfjsLib.getDocument({ data: buf }).promise
  const out = await PDFDocument.create()
  for (let i = 1; i <= src.numPages; i++) {
    onProgress?.(Math.round(((i - 1) / src.numPages) * 100), `Page ${i}/${src.numPages}`)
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
    const jpg = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()))
    const w = (cv.width * 72) / dpi
    const h = (cv.height * 72) / dpi
    out.addPage([w, h]).drawImage(jpg, { x: 0, y: 0, width: w, height: h })
    try { page.cleanup() } catch {}
    await new Promise((r) => setTimeout(r, 0))
  }
  const bytes = await out.save({ useObjectStreams: true })
  try { await src.destroy() } catch {}
  return bytes
}

export async function mergePdfs(files) {
  const out = await PDFDocument.create()
  for (const f of files) {
    const d = await PDFDocument.load(new Uint8Array(await f.arrayBuffer()))
    const pages = await out.copyPages(d, d.getPageIndices())
    pages.forEach((p) => out.addPage(p))
  }
  return out.save({ useObjectStreams: true })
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
