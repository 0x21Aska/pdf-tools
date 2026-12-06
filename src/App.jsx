import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { estimateAll, compressPdf, fmt, PRESETS } from './lib/pdf.js'
import { isDirty, setDirty } from './lib/dirty.js'

const Merge = lazy(() => import('./tabs/Merge.jsx'))
const Split = lazy(() => import('./tabs/Split.jsx'))

const TABS = [
  { id: 'compress', title: 'Compress', desc: 'Reduce size' },
  { id: 'merge', title: 'Merge', desc: 'Combine files' },
  { id: 'split', title: 'Split', desc: 'Extract pages' }
]

function useTheme() {
  const [dark, setDark] = useState(() => matchMedia?.('(prefers-colour-scheme: dark)').matches ?? false)
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  return [dark, () => setDark((d) => !d)]
}

function Drop({ onFiles, multiple, label }) {
  const ref = useRef(null)
  const [over, setOver] = useState(false)
  const accept = (list) => {
    const pdfs = [...list].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name))
    if (!pdfs.length) { alert('Please choose a valid PDF file.'); return }
    onFiles(multiple ? pdfs : [pdfs[0]])
  }
  return (
    <div
      className={'drop' + (over ? ' over' : '')}
      role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') ref.current?.click() }}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); accept(e.dataTransfer.files) }}
      onClick={() => ref.current?.click()}
    >
      <p className="drop-title">{label}</p>
      <p className="drop-sub">Drag and drop, or click to browse · PDF only</p>
      <input ref={ref} type="file" accept="application/pdf,.pdf" multiple={multiple} hidden
        onChange={(e) => accept(e.target.files)} />
    </div>
  )
}

function Compress() {
  const [file, setFile] = useState(null)
  const [mode, setMode] = useState('balanced')
  const [est, setEst] = useState(null)
  const [estBusy, setEstBusy] = useState(false)
  const [pct, setPct] = useState(0)
  const [msg, setMsg] = useState('')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { setDirty('compress', !!file) }, [file])

  // A new file invalidates the previous result and message.
  useEffect(() => { setUrl(''); setMsg(''); setPct(0) }, [file])

  useEffect(() => {
    if (!file) { setEst(null); return }
    const ctrl = new AbortController()
    setEstBusy(true)
    estimateAll(file, ctrl.signal).then((r) => { if (r && !ctrl.signal.aborted) setEst(r) }).finally(() => {
      if (!ctrl.signal.aborted) setEstBusy(false)
    })
    return () => ctrl.abort()
  }, [file])

  const run = async () => {
    if (!file) { alert('Please select a PDF first.'); return }
    setBusy(true); setUrl(''); setMsg('Reading PDF…')
    try {
      const { bytes, rasterised, inflated } = await compressPdf(file, mode, (p, t) => { setPct(p); setMsg(t + '…') })
      const u = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      setUrl(u); setPct(100)
      const saved = ((1 - bytes.length / file.size) * 100).toFixed(1)
      if (inflated) {
        setMsg(`This PDF is already compact (mostly text) — output kept at original size ${fmt(bytes.length)} with no quality loss.`)
      } else {
        setMsg(`Done — Original ${fmt(file.size)} → Result ${fmt(bytes.length)} (${saved}% smaller, ${rasterised} of ${est?.[mode]?.pages ?? '?'} pages re-rendered).`)
      }
    } catch (e) { setMsg('Failed: ' + e.message) }
    finally { setBusy(false) }
  }

  const sel = useMemo(() => est?.[mode], [est, mode])

  return (
    <div>
      <Drop label={file ? file.name : 'Drop your PDF here'} onFiles={(f) => setFile(f[0])} />
      {file && <p className="meta">{file.name} · {fmt(file.size)}</p>}
      <div className="opts" role="radiogroup" aria-label="Compression level">
        {Object.entries(PRESETS).map(([k, v]) => {
          const s = est?.[k]
          return (
            <button key={k} role="radio" aria-checked={mode === k}
              className={'opt' + (mode === k ? ' on' : '')} onClick={() => setMode(k)}>
              <b>{v.label}</b>
              <small>{v.hint}</small>
              <small className="save">
                {estBusy ? 'Estimating…' : s ? (s.saved >= 0 ? `≈ ${s.saved.toFixed(0)}% smaller · ~${fmt(s.est)}` : `≈ ${Math.abs(s.saved).toFixed(0)}% larger · ~${fmt(s.est)}`) : '—'}
              </small>
            </button>
          )
        })}
      </div>
      {sel && !estBusy && (
        <p className="estline">
          Selected <b>{PRESETS[mode].label}</b>: about <b>{sel.saved >= 0 ? sel.saved.toFixed(0) + '% smaller' : Math.abs(sel.saved).toFixed(0) + '% larger'}</b> ({fmt(file.size)} → ~{fmt(sel.est)}, {sel.pages} pages).
        </p>
      )}
      {file && !estBusy && est && Object.values(est).every((s) => s.saved < 1) && (
        <div className="notice" role="status">
          <b>✓ This PDF is already compact.</b>
          <span>It is mostly text, so there is almost nothing left to squeeze out. Running Compress will keep your file at its original size with no quality loss — nothing will get bigger.</span>
        </div>
      )}
      {(pct > 0 || msg) && <div className={'bar' + (msg.startsWith('This PDF is already compact') ? ' done-note' : '')}><i style={{ width: pct + '%' }} /><span>{msg}</span></div>}
      {msg.startsWith('This PDF is already compact') && (
        <div className="notice" role="status">
          <b>✓ Kept at original quality.</b>
          <span>Your file was already optimised, so uniora returned it unchanged rather than making it larger.</span>
        </div>
      )}
      <button className="cta" disabled={busy} onClick={run}>{busy ? 'Processing…' : 'Compress Now'}</button>
      {url && <a className="dl" href={url} download={file.name.replace(/\.pdf$/i, '') + '-uniora.pdf'}>↓ Download Result</a>}
    </div>
  )
}

export default function App() {
  const [tab, setTab] = useState('compress')
  const [dark, toggle] = useTheme()
  const [pending, setPending] = useState(null)

  useEffect(() => {
    const onBefore = (e) => {
      if (isDirty('compress') || isDirty('merge') || isDirty('split')) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBefore)
    return () => window.removeEventListener('beforeunload', onBefore)
  }, [])

  const requestTab = (id) => {
    if (id === tab) return
    if (isDirty(tab)) { setPending(id); return }
    setTab(id)
  }
  const confirmSwitch = () => {
    setDirty(tab, false)
    setTab(pending)
    setPending(null)
  }
  return (
    <div className="page">
      <header className="nav">
        <div className="brand">
          <img src="./logoAska.png" alt="Aska logo" className="brandlogo" />
          <span className="logo">uniora<sup>PDF</sup></span>
        </div>
        <div className="navright">
          <span className="pill">100% Local · No Upload</span>
          <button className="toggle" onClick={toggle} aria-label="Toggle dark mode">{dark ? '☀ Lumos' : '☾ Nox'}</button>
        </div>
      </header>

      <nav className="tabs" aria-label="Tools">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => requestTab(t.id)} className={tab === t.id ? 'on' : ''} aria-pressed={tab === t.id}>
            <b>{t.title}</b><small>{t.desc}</small>
          </button>
        ))}
      </nav>

      <main className="sheet">
        {tab === 'compress' && <Compress />}
        {tab !== 'compress' && (
          <Suspense fallback={<p className="meta">Loading tool…</p>}>
            {tab === 'merge' && <Merge />}
            {tab === 'split' && <Split />}
          </Suspense>
        )}
      </main>

      <p className="privacy">
        <b>Private by design:</b> files you open are processed entirely in your browser and never leave your device. Nothing is uploaded, stored, or kept in any database — closing the tab discards everything.
      </p>
      <footer>uniora · Lightweight, mobile-friendly, and fully client-side</footer>

      {pending && (
        <div className="modalback" role="dialog" aria-modal="true" aria-label="Unsaved work">
          <div className="modal">
            <h3>Heads up — you have unsaved work</h3>
            <p>Switching tools will clear what you have set up here, and you will need to choose your file again. Would you like to stay and finish, or switch anyway?</p>
            <div className="modalrow">
              <button className="ghost" onClick={() => setPending(null)}>Stay Here</button>
              <button className="cta" onClick={confirmSwitch}>Switch Anyway</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
