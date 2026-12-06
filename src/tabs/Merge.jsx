import { useRef, useState, useEffect } from 'react'
import { mergePdfs, fmt } from '../lib/pdf.js'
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
  useEffect(() => { setDirty('merge', files.length > 0) }, [files])
  useEffect(() => () => setDirty('merge', false), [])
  const run = async () => {
    if (files.length < 2) { alert('Please select at least 2 PDF files.'); return }
    setBusy(true)
    try {
      const bytes = await mergePdfs(files)
      setUrl(URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })))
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
      <button className="cta" disabled={busy} onClick={run}>{busy ? 'Merging…' : 'Merge Now'}</button>
      {url && <a className="dl" href={url} download="uniora-merged.pdf">↓ Download Result</a>}
    </div>
  )
}
