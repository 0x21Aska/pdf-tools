import { useRef, useState, useEffect, useMemo } from 'react'
import { mergePdfs, estimateAll, fmt, PRESETS } from '../lib/pdf.js'
import { setDirty } from '../lib/dirty.js'

function Drop({ onFiles, multiple, label }) {
  const ref = useRef(null)
  const [over, setOver] = useState(false)
  const accept = (list) => {
    const pdfs = [...list].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name))
    if (!pdfs.length) { alert('Please choose a valid PDF file.'); return }
    onFiles(multiple ? pdfs : [pdfs[0]])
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
      <input ref={ref} type="file" accept="application/pdf,.pdf" multiple={multiple} hidden onChange={(e) => accept(e.target.files)} />
    </div>
  )
}

export default function Merge() {
  const [files, setFiles] = useState([])
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [autoCompress, setAutoCompress] = useState(false)
  const [level, setLevel] = useState('balanced')
  const [est, setEst] = useState(null)
  const [estBusy, setEstBusy] = useState(false)
  useEffect(() => { setDirty('merge', files.length > 0) }, [files])
  useEffect(() => () => setDirty('merge', false), [])
  // Full reset to the initial state whenever the file list is emptied,
  // so no stale output link, message, or estimate survives removal.
  useEffect(() => {
    if (files.length === 0) {
      setUrl(''); setMsg(''); setEst(null)
      setAutoCompress(false); setLevel('balanced')
    } else {
      // Any change to the file list invalidates the previous result.
      setUrl(''); setMsg('')
    }
  }, [files])
  const totalIn = files.reduce((a, f) => a + f.size, 0)

  // Live combined estimate across all files (hybrid: never worse than input).
  useEffect(() => {
    if (!autoCompress || files.length === 0) { setEst(null); return }
    const ctrl = new AbortController()
    setEstBusy(true)
    ;(async () => {
      try {
        const per = await Promise.all(files.map((f) => estimateAll(f, ctrl.signal)))
        if (ctrl.signal.aborted || per.some((r) => !r)) return
        const combined = {}
        for (const key of Object.keys(PRESETS)) {
          const sum = per.reduce((a, r) => a + r[key].est, 0)
          const pages = per.reduce((a, r) => a + r[key].pages, 0)
          combined[key] = { est: sum, saved: (1 - sum / totalIn) * 100, pages }
        }
        setEst(combined)
      } catch { /* aborted or unreadable file — stay silent */ }
      finally { if (!ctrl.signal.aborted) setEstBusy(false) }
    })()
    return () => ctrl.abort()
  }, [files, autoCompress, totalIn])

  const sel = useMemo(() => est?.[level], [est, level])
  const run = async () => {
    if (files.length < 2) { alert('Please select at least 2 PDF files.'); return }
    setBusy(true); setMsg(autoCompress ? 'Compressing and merging…' : 'Merging…')
    try {
      const { bytes, rasterised, inflated } = await mergePdfs(files, { compress: autoCompress ? level : null })
      setUrl(URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })))
      if (autoCompress) {
        const saved = ((1 - bytes.length / totalIn) * 100).toFixed(1)
        setMsg(inflated
          ? `Merged — inputs were already compact, so pages were kept at original quality (${fmt(bytes.length)} total).`
          : `Merged and compressed — ${fmt(totalIn)} → ${fmt(bytes.length)} (${saved}% smaller, ${rasterised} pages re-rendered).`)
      } else {
        setMsg(`Merged ${files.length} files → ${fmt(bytes.length)}.`)
      }
    } catch (e) { alert('Merge failed: ' + e.message) }
    finally { setBusy(false) }
  }
  const move = (i, dir) => {
    setFiles((prev) => {
      const n = [...prev]
      const j = i + dir
      if (j < 0 || j >= n.length) return prev
      const t = n[i]; n[i] = n[j]; n[j] = t
      return n
    })
  }
  const removeAt = (i) => setFiles((prev) => prev.filter((_, j) => j !== i))
  return (
    <div>
      <Drop multiple label="Drop multiple PDFs here" onFiles={(f) => setFiles((p) => [...p, ...f])} />
      <ul className="list">
        {files.map((f, i) => (
          <li key={f.name + i}><span>{i + 1}. {f.name} · {fmt(f.size)}</span>
            <span className="rowbtn">
              <button onClick={() => move(i, -1)} aria-label="Move up">↑</button>
              <button onClick={() => move(i, 1)} aria-label="Move down">↓</button>
              <button onClick={() => removeAt(i)} aria-label="Remove">×</button>
            </span>
          </li>
        ))}
      </ul>
      <label className="check">
        <input type="checkbox" checked={autoCompress} onChange={(e) => setAutoCompress(e.target.checked)} />
        <span><b>Compress files while merging</b><small>Shrink image-heavy pages with the {PRESETS[level].label} setting. Text pages are always kept at full quality.</small></span>
      </label>
      {autoCompress && (
        <div className="opts" role="radiogroup" aria-label="Merge compression level">
          {Object.entries(PRESETS).map(([k, v]) => {
            const s = est?.[k]
            return (
              <button key={k} role="radio" aria-checked={level === k}
                className={'opt' + (level === k ? ' on' : '')} onClick={() => setLevel(k)}>
                <b>{v.label}</b><small>{v.hint}</small>
                <small className="save">
                  {files.length === 0 ? 'Add files first' : estBusy ? 'Estimating…' : s ? (s.saved >= 1 ? `≈ ${s.saved.toFixed(0)}% smaller · ~${fmt(s.est)}` : '≈ already compact') : '—'}
                </small>
              </button>
            )
          })}
        </div>
      )}
      {autoCompress && sel && !estBusy && files.length > 0 && (
        sel.saved >= 1
          ? <p className="estline">Selected <b>{PRESETS[level].label}</b>: about <b>{sel.saved.toFixed(0)}% smaller</b> ({fmt(totalIn)} → ~{fmt(sel.est)}, {sel.pages} pages in total).</p>
          : <div className="notice" role="status"><b>✓ These files are already compact.</b><span>Merging will keep every page at original quality — nothing will get bigger.</span></div>
      )}
      {msg && <p className="meta">{msg}</p>}
      <button className="cta" disabled={busy} onClick={run}>{busy ? 'Merging…' : autoCompress ? 'Merge and Compress' : 'Merge Now'}</button>
      {url && <a className="dl" href={url} download="uniora-merged.pdf">↓ Download Result</a>}
    </div>
  )
}
