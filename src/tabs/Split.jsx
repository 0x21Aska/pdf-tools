import { useEffect, useRef, useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.js'
import { parseRanges } from '../lib/pdf.js'
import { setDirty } from '../lib/dirty.js'

function Drop({ onFiles, label }) {
  const ref = useRef(null)
  const [over, setOver] = useState(false)
  const accept = (list) => {
    const pdfs = [...list].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name))
    if (!pdfs.length) { alert('Please choose a valid PDF file.'); return }
    onFiles([pdfs[0]])
  }
  return (
    <div className={'drop' + (over ? ' over' : '')} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') ref.current?.click() }}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); accept(e.dataTransfer.files) }}
      onClick={() => ref.current?.click()}>
      <p className="drop-title">{label}</p>
      <p className="drop-sub">Drag and drop, or click to browse · PDF only</p>
      <input ref={ref} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => accept(e.target.files)} />
    </div>
  )
}

export default function Split() {
  const [file, setFile] = useState(null)
  const [pages, setPages] = useState(0)
  const [current, setCurrent] = useState(1)
  const [range, setRange] = useState('')
  const [outs, setOuts] = useState([])
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const scrollRef = useRef(null)
  const token = useRef(0)
  useEffect(() => { setDirty('split', !!file || range.trim() !== '') }, [file, range])
  useEffect(() => () => setDirty('split', false), [])

  const pick = async (f) => {
    setFile(f); setOuts([]); setDrawer(true); setCurrent(1)
    const my = ++token.current
    setLoading(true); setPages(0)
    try {
      const buf = new Uint8Array(await f.arrayBuffer())
      if (my !== token.current) return
      const pdf = await pdfjsLib.getDocument({ data: buf }).promise
      if (my !== token.current) { try { await pdf.destroy() } catch {} return }
      const n = pdf.numPages
      setPages(n)
      const host = scrollRef.current
      if (host) host.innerHTML = ''
      for (let i = 1; i <= n; i++) {
        if (my !== token.current) { try { await pdf.destroy() } catch {} return }
        const page = await pdf.getPage(i)
        const vp = page.getViewport({ scale: 1.0 })
        const cv = document.createElement('canvas')
        cv.dataset.page = String(i)
        cv.className = 'pvpage'
        cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height)
        const ctx = cv.getContext('2d', { alpha: false })
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height)
        await page.render({ canvasContext: ctx, viewport: vp }).promise
        try { page.cleanup() } catch {}
        if (my !== token.current) return
        host?.appendChild(cv)
        const cap = document.createElement('div')
        cap.className = 'pvcap'
        cap.textContent = 'Page ' + i
        host?.appendChild(cap)
        setCurrent((c) => c)
        await new Promise((r) => setTimeout(r, 0))
      }
      try { await pdf.destroy() } catch {}
    } catch (e) { alert('Preview failed: ' + e.message) }
    finally { if (my === token.current) setLoading(false) }
  }

  useEffect(() => {
    const host = scrollRef.current
    if (!host || !drawer) return
    const onScroll = () => {
      const cvs = host.querySelectorAll('canvas.pvpage')
      if (!cvs.length) return
      const top = host.scrollTop + 80
      let cur = 1
      cvs.forEach((cv) => { if (cv.offsetTop <= top) cur = Number(cv.dataset.page) })
      setCurrent(cur)
    }
    host.addEventListener('scroll', onScroll, { passive: true })
    return () => host.removeEventListener('scroll', onScroll)
  }, [drawer, pages])

  const jump = (p) => {
    const host = scrollRef.current
    const el = host?.querySelector(`canvas[data-page="${p}"]`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const run = async () => {
    if (!file) { alert('Please select a PDF first.'); return }
    setBusy(true); setOuts([])
    try {
      const src = await PDFDocument.load(new Uint8Array(await file.arrayBuffer()))
      const idx = parseRanges(range, src.getPageCount())
      if (!idx.length) throw new Error('Enter a range first, e.g. 1-3, 5')
      const d = await PDFDocument.create()
      const cp = await d.copyPages(src, idx)
      cp.forEach((p) => d.addPage(p))
      const blob = new Blob([await d.save()], { type: 'application/pdf' })
      setOuts([{ name: 'uniora-split.pdf', url: URL.createObjectURL(blob) }])
    } catch (e) { alert('Split failed: ' + e.message) }
    finally { setBusy(false) }
  }

  const runAll = async () => {
    if (!file) { alert('Please select a PDF first.'); return }
    setBusy(true)
    try {
      const src = await PDFDocument.load(new Uint8Array(await file.arrayBuffer()))
      const zip = new JSZip()
      for (let i = 0; i < src.getPageCount(); i++) {
        const d = await PDFDocument.create()
        const [p] = await d.copyPages(src, [i]); d.addPage(p)
        zip.file(`page-${i + 1}.pdf`, await d.save())
      }
      const blob = await zip.generateAsync({ type: 'blob' })
      setOuts([{ name: 'uniora-split.zip', url: URL.createObjectURL(blob) }])
    } catch (e) { alert(e.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="splitwrap">
      <div className="splitmain">
        <Drop label={file ? file.name : 'Drop your PDF here'} onFiles={(f) => pick(f[0])} />
        {file && (
          <p className="meta">{pages ? `${pages} pages · ` : ''}<button className="linkbtn" onClick={() => setDrawer(true)}>Open Preview</button></p>
        )}
        <label className="lbl" htmlFor="range">Page range</label>
        <input id="range" className="field" value={range} onChange={(e) => setRange(e.target.value)} placeholder="e.g. 1-3, 5, 8-10" inputMode="text" />
        <div className="two">
          <button className="cta" disabled={busy} onClick={run}>{busy ? 'Splitting…' : 'Split Range'}</button>
          <button className="ghost" disabled={busy} onClick={runAll}>Every Page (.zip)</button>
        </div>
        {outs.map((o) => <a key={o.name} className="dl" href={o.url} download={o.name}>↓ {o.name}</a>)}
      </div>

      {drawer && (
        <div className="drawer" role="dialog" aria-label="PDF preview">
          <div className="drawerhead">
            <b>Preview</b>
            <span className="pagebadge" aria-live="polite">Page {pages ? `${current} / ${pages}` : '…'}</span>
            <button className="toggle" onClick={() => setDrawer(false)}>Close ×</button>
          </div>
          {loading && <p className="meta pad">Rendering preview… Page {current}{pages ? ` of ${pages}` : ''}</p>}
          <div ref={scrollRef} className="pvscroll" tabIndex={0} aria-label="Scrollable PDF preview" />
          {pages > 1 && (
            <div className="pvnav">
              <button className="toggle" disabled={current <= 1} onClick={() => jump(current - 1)}>← Prev</button>
              <input className="pvjump" type="number" min={1} max={pages} value={current}
                onChange={(e) => {
                  const v = Math.max(1, Math.min(pages, Number(e.target.value) || 1))
                  setCurrent(v); jump(v)
                }} aria-label="Go to page" />
              <button className="toggle" disabled={current >= pages} onClick={() => jump(current + 1)}>Next →</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
