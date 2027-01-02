import { useEffect, useState, useRef } from 'react'
import { listManifest, listDevices, deployApp, deployFile, removeEntry, deployAgentUpdate, setDeviceLabel, removeDevice, setDeviceLock, uninstallDevice, UNINSTALL, UNINSTALL_WINDOW_MS, AGENT_NAME } from './api'
import { c, ago } from './ui'
import agentBuild from './agent-build.json'

const ONLINE_MS = 3 * 60 * 1000

// A themed file picker: the native input is ugly and unthemed, so it's hidden
// behind a styled button (matching the site's buttons) with the chosen filename
// shown beside it. Used in both modes, in the same spot, so it never moves.
function FilePicker({ file, onPick, accept }) {
  return (
    <div style={{ gridColumn: '1/-1' }}>
      <label style={c.label}>File</label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ ...c.ghost, display: 'inline-block', fontSize: 14, whiteSpace: 'nowrap' }}>Choose file…</span>
        <span style={{ fontSize: 13, color: file ? 'var(--text)' : 'var(--dim)', overflowWrap: 'anywhere' }}>
          {file ? file.name : 'No file selected'}
        </span>
        <input type="file" accept={accept} onChange={(e) => onPick(e.target.files[0])} style={{ display: 'none' }} />
      </label>
    </div>
  )
}

// Entries that are a tool's device agent show the tool's name, not the
// installer's internal name. The manifest name itself must not change: every
// device records what it has installed under that name, so renaming it would
// make the whole fleet install it again.
const TOOL_AGENT_NAMES = {
  projectbv: 'Fleet agent (projectBV)',
  bvremoteagent: 'Remote tools (Remote · Task Manager · Logger)',
}
function displayName(entry) {
  return TOOL_AGENT_NAMES[String(entry.name || '').toLowerCase()] || entry.name
}

export default function DeployPage() {
  const [devices, setDevices] = useState([])
  const [manifest, setManifest] = useState([])
  const [kind, setKind] = useState('app')
  const [name, setName] = useState('')
  const [version, setVersion] = useState('')
  const [silent, setSilent] = useState('')
  const [scope, setScope] = useState('machine')
  const [dest, setDest] = useState('')
  const [file, setFile] = useState(null)
  const [target, setTarget] = useState('')
  const [publishedUrl, setPublishedUrl] = useState('')
  const [renaming, setRenaming] = useState(null) // device id being renamed
  const [rename, setRename] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  // Enter and blur would both save a rename — the same write twice. Enter now just
  // blurs the field, so the single onBlur save runs; Escape sets this so the blur it
  // triggers saves nothing. Reset whenever a rename is (re)opened.
  const renameCancel = useRef(false)

  async function refresh() {
    try {
      const [d, m] = await Promise.all([listDevices(), listManifest()])
      setDevices(d)
      setManifest(m)
    } catch (e) {
      setMsg({ ok: false, text: 'Cannot reach Firebase: ' + e.message })
    }
  }
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 6000)
    return () => clearInterval(t)
  }, [])

  // "Fleet agent" was never a different kind of send — it is the same "put this
  // file on the devices", recognised from the file itself (or from typing the
  // agent's name), so there is no mode to choose and no way to pick the wrong one.
  const agentMode = !!file && /projectbv[-_]?key\.exe$/i.test(file.name)

  async function onRename(id) {
    await setDeviceLabel(id, rename).catch((err) => setMsg({ ok: false, text: err.message }))
    setRenaming(null)
    setRename('')
    refresh()
  }

  async function onDeploy(e) {
    e.preventDefault()
    if (!file) { setMsg({ ok: false, text: 'Choose a file first.' }); return }
    if (agentMode) {
      const where = target ? (devices.find((d) => (d.id || d.name) === target)?.display || target) : `all ${devices.length} device${devices.length === 1 ? '' : 's'}`
      if (!confirm(`Update the fleet agent to ${agentBuild.version} on ${where}? Each restarts its agent as it updates.`)) return
    } else if (!name || !version) {
      setMsg({ ok: false, text: 'Name and version are required.' }); return
    } else if (kind === 'file' && !dest) {
      setMsg({ ok: false, text: 'A file needs a destination path.' }); return
    }
    setBusy(true); setMsg({ ok: true, text: 'Uploading…' })
    try {
      if (agentMode) {
        await deployAgentUpdate({ version: agentBuild.version, file, targets: target ? [target] : [], publishedUrl })
      } else if (kind === 'app') {
        await deployApp({ name, version, file, scope, silentArgs: silent.split(',').map((s) => s.trim()).filter(Boolean), targets: target ? [target] : [] })
      } else {
        await deployFile({ name, version, file, dest, targets: target ? [target] : [] })
      }
      setMsg({ ok: true, text: 'Deployed — devices will pull it on their next check.' })
      setName(''); setVersion(''); setSilent(''); setDest(''); setFile(null); setTarget(''); setPublishedUrl('')
      e.target.reset()
      refresh()
    } catch (err) {
      setMsg({ ok: false, text: err.message })
    }
    setBusy(false)
  }

  // Entries are removed by document id, not by app name — one app can have a
  // fleet-wide entry and a per-device one, and they must be removable separately.
  async function onRemove(entry) {
    const what = entry.targets && entry.targets.length ? `${entry.name} on ${entry.targets.join(', ')}` : entry.name
    if (!confirm(`Remove "${what}"? (already-installed devices keep it)`)) return
    try {
      await removeEntry(entry.id)
      setManifest((m) => m.filter((x) => x.id !== entry.id))
    } catch (err) {
      setMsg({ ok: false, text: `Couldn't remove ${what}: ${err.message}` })
    }
    refresh()
  }

  const deviceLabel = (id) => {
    const d = devices.find((x) => x.id === id)
    return d ? d.display || d.name || id : id
  }

  async function onRemoveDevice(d) {
    const label = d.display || d.name || d.id
    if (!confirm(`Remove "${label}" from the console?\n\nThis clears it from the list now — it does NOT uninstall the agent. If that PC's agent is still installed it will reappear (still locked) at its next check-in. Fully removing the agent needs the machine online and the current agent build's remote Uninstall.`)) return
    await removeDevice(d.id)
    refresh()
  }

  async function onUninstall(d) {
    const label = d.display || d.name || d.id
    if (!confirm(`Uninstall projectBV from "${label}"?\n\nThis takes the agent and the remote tools off that PC — anything an AI is running on it right now stops. You'll need the USB installer to get it back.`)) return
    try {
      await uninstallDevice(d.id)
      setMsg({ ok: true, text: `Uninstalling ${label}. It takes a minute or two.` })
    } catch (e) {
      setMsg({ ok: false, text: `Couldn't uninstall ${label}: ${e.message}` })
    }
    refresh()
  }

  async function onToggleLock(d) {
    const label = d.display || d.name || d.id
    const next = !d.locked
    if (next && !confirm(`Lock "${label}"? Nothing can touch it until you unlock it: no commands, sessions, AI keys, deployments or updates.`)) return
    await setDeviceLock(d.id, next).catch((e) => setMsg({ ok: false, text: e.message }))
    refresh()
  }

  const now = Date.now()
  const uninstallAsked = new Set(manifest
    .filter((m) => m.type === UNINSTALL && now - m.requestedAt < UNINSTALL_WINDOW_MS)
    .flatMap((m) => m.targets || []))
  const deployments = manifest.filter((m) => m.type !== UNINSTALL)
  return (
    <>
      <section style={c.panel}>
        <h2 style={c.h2}>Connected devices</h2>
        <p style={c.sub}>Devices running the projectBV agent. Anything you deploy goes to these.</p>
        {devices.length === 0 ? (
          <div style={c.empty}>No devices yet — install the agent on a device and it appears here.</div>
        ) : (
          <table className="devices" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr><th style={c.th}>Device</th><th style={c.th}>Version</th><th style={c.th}>Status</th><th style={c.th} aria-label="Actions"></th></tr></thead>
            <tbody>
              {devices.map((d) => {
                const online = d.lastSeen && now - d.lastSeen < ONLINE_MS
                const leaving = online && (d.uninstalled || uninstallAsked.has(d.id))
                const cantUninstall = d.locked ? 'Unlock this device first.'
                  : !canUninstall(d.version) ? 'This device needs agent 1.4.0 or newer before it can be uninstalled from here.' : ''
                return (
                  <tr key={d.id || d.name}>
                    <td style={{ ...c.td, fontWeight: 600 }}>
                      {renaming === (d.id || d.name) ? (
                        <input autoFocus style={{ ...c.input, padding: '4px 8px' }} value={rename}
                          onChange={(e) => setRename(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { renameCancel.current = true; setRenaming(null) } }}
                          onBlur={() => { if (renameCancel.current) { renameCancel.current = false; return } onRename(d.id || d.name) }} />
                      ) : (
                        <span style={{ cursor: 'pointer' }} title={d.name}
                          onClick={() => { renameCancel.current = false; setRenaming(d.id || d.name); setRename(d.label || '') }}>
                          {d.display || d.name}
                        </span>
                      )}
                      {d.locked && (
                        <span title="Locked — tamper-proof. Nothing can touch this device until you unlock it."
                          style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, color: '#ffd200', border: '1px solid #4a4420', background: '#201d0a', borderRadius: 6, padding: '2px 7px', whiteSpace: 'nowrap' }}>
                          🔒 Locked
                        </span>
                      )}
                    </td>
                    <td style={c.td}>{d.version || '—'}</td>
                    <td style={c.td}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ flex: 'none', width: 8, height: 8, borderRadius: 8, background: online ? 'var(--ok)' : '#5a5f66' }} />
                        <div>
                          {leaving ? 'uninstalling…' : online ? 'online' : d.uninstalled ? 'uninstalled' : 'offline'}
                          {!online && <span style={{ color: 'var(--dim)' }}> · last seen {ago(d.lastSeen)}</span>}
                        </div>
                      </div>
                      <UpdateOutcome device={d} />
                    </td>
                    <td style={{ ...c.td, width: 1 }}>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                        {online && !leaving && (
                          <button onClick={() => onUninstall(d)} disabled={!!cantUninstall}
                            title={cantUninstall || 'Take projectBV and the remote tools off this PC.'}
                            style={{ ...rowButton, ...(cantUninstall && { opacity: 0.45, cursor: 'not-allowed' }) }}>
                            Uninstall
                          </button>
                        )}
                        {!online && (
                          <button onClick={() => onRemoveDevice(d)}
                            title="Remove this device from the list. A live agent reappears on its next check-in."
                            style={rowButton}>
                            Remove
                          </button>
                        )}
                        <button onClick={() => onToggleLock(d)}
                          title={d.locked ? 'Unlock this device so it can be controlled again.' : 'Lock this device: nothing can touch it until you unlock it.'}
                          style={{ ...rowButton, minWidth: 62, ...(d.locked && { background: '#201d0a', border: '1px solid #4a4420', color: '#ffd200' }) }}>
                          {d.locked ? 'Unlock' : 'Lock'}
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </section>

      <section style={c.panel}>
        <h2 style={c.h2}>Send a file / app</h2>
        <div style={{ display: 'inline-flex', background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: 9, padding: 3, marginBottom: 16 }}>
          {[['app', 'App (installer)'], ['file', 'File']].map(([k, label]) => {
            // Two tabs: run an installer, or put a file on the device. The fleet
            // agent is not a third thing — it is a file, recognised from the file.
            // Once an agent file is picked the tabs do nothing (the agent block shows
            // either way), so they go inert rather than sit lit and clickable.
            const on = kind === k
            return (
              <button key={k} type="button" onClick={() => setKind(k)} disabled={agentMode}
                title={agentMode ? 'An agent file is selected — it is pushed as the fleet agent, not as an installer or file.' : undefined}
                style={{ background: on ? 'var(--accent)' : 'transparent', color: on ? 'var(--accent-ink)' : 'var(--dim)', border: 0, padding: '7px 16px', borderRadius: 7, cursor: agentMode ? 'not-allowed' : 'pointer', fontWeight: on ? 600 : 400, opacity: agentMode ? 0.4 : 1 }}>
                {label}
              </button>
            )
          })}
        </div>
        <form onSubmit={onDeploy}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            {agentMode ? (
              // A file named like the agent IS the fleet agent, whichever tab you're
              // on. Show exactly that — the installer fields (name, version, install-as,
              // destination) don't apply — so an agent file can never masquerade as an
              // ordinary per-device install.
              <>
                <FilePicker file={file} onPick={setFile} />
                <div style={{ gridColumn: '1/-1', background: '#201d0a', border: '1px solid #4a4420', borderRadius: 9, padding: '12px 14px', color: '#ffd200', fontSize: 13, lineHeight: 1.5 }}>
                  <strong>This is the fleet agent ({agentBuild.version}).</strong> It will be sent to{' '}
                  <strong>{target ? (devices.find((d) => (d.id || d.name) === target)?.display || target) : `all ${devices.length} device${devices.length === 1 ? '' : 's'}`}</strong>
                  {' '}and each restarts its agent as it updates. The installer fields don't apply to an agent update.
                </div>
                <div style={{ gridColumn: '1/-1' }}><label style={c.label}>Push to</label>
                  <select style={c.input} value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">every device</option>
                    {devices.map((d) => <option key={d.id || d.name} value={d.id || d.name}>{d.display || d.name} only{d.locked ? ' (locked)' : ''}</option>)}
                  </select>
                </div>
                <div style={{ gridColumn: '1/-1' }}>
                  <label style={c.label}>Plain .exe URL (only agents below 1.1.0 need this)</label>
                  <input style={c.input} value={publishedUrl} onChange={(e) => setPublishedUrl(e.target.value)}
                    placeholder="https://github.com/you/repo/releases/download/v1.1.0/projectBV-key.exe" />
                </div>
              </>
            ) : kind === 'app' ? (
              <>
                <FilePicker file={file} onPick={setFile} />
                <div><label style={c.label}>Name (unique)</label><input style={c.input} value={name} onChange={(e) => setName(e.target.value)} placeholder="AcmeTool" /></div>
                <div><label style={c.label}>Version</label><input style={c.input} value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.2.0" /></div>
                <div><label style={c.label}>Push to</label>
                  <select style={c.input} value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">every device</option>
                    {devices.map((d) => <option key={d.id || d.name} value={d.id || d.name}>{d.display || d.name} only{d.locked ? ' (locked)' : ''}</option>)}
                  </select>
                </div>
                <div><label style={c.label}>Silent install args (optional)</label><input style={c.input} value={silent} onChange={(e) => setSilent(e.target.value)} placeholder="/VERYSILENT, /NORESTART" /></div>
                <div style={{ gridColumn: '1/-1' }}>
                  <label style={c.label}>Install as</label>
                  <select style={c.input} value={scope} onChange={(e) => setScope(e.target.value)}>
                    <option value="machine">the machine (admin rights, all users)</option>
                    <option value="user">the signed-in user (no admin; waits for someone to sign in)</option>
                  </select>
                </div>
              </>
            ) : (
              <>
                <FilePicker file={file} onPick={setFile} />
                <div><label style={c.label}>Name (unique)</label><input style={c.input} value={name} onChange={(e) => setName(e.target.value)} placeholder="AcmeTool" /></div>
                <div><label style={c.label}>Version</label><input style={c.input} value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.2.0" /></div>
                <div style={{ gridColumn: '1/-1' }}><label style={c.label}>Destination path on the device</label><input style={c.input} value={dest} onChange={(e) => setDest(e.target.value)} placeholder="C:\\ProgramData\\MyApp\\config.json" /></div>
                <div><label style={c.label}>Push to</label>
                  <select style={c.input} value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">every device</option>
                    {devices.map((d) => <option key={d.id || d.name} value={d.id || d.name}>{d.display || d.name} only{d.locked ? ' (locked)' : ''}</option>)}
                  </select>
                </div>
              </>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
            <button type="submit" style={{ ...c.primary, opacity: busy ? 0.5 : 1 }} disabled={busy}>
              {agentMode ? (target ? 'Update this device' : 'Update every device') : 'Deploy'}
            </button>
            {msg && <span style={{ fontSize: 13, color: msg.ok ? 'var(--ok)' : '#ff5c5c' }}>{msg.text}</span>}
          </div>
        </form>
      </section>

      <section style={c.panel}>
        <h2 style={c.h2}>Current deployments</h2>
        <p style={c.sub}>What every device pulls. Re-deploy with a higher version to push an update.</p>
        {deployments.length === 0 ? (
          <div style={c.empty}>Nothing published yet.</div>
        ) : (
          <table className="deployments" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr><th style={c.th}>Name</th><th style={c.th}>Version</th><th style={c.th}>Type</th><th style={c.th}>Destination / args</th><th style={c.th}></th></tr></thead>
            <tbody>
              {deployments.map((a) => (
                <tr key={a.id}>
                  <td style={{ ...c.td, fontWeight: 600 }}>
                    {displayName(a)}
                    <div style={{ fontSize: 11, color: 'var(--dim)', fontWeight: 400, marginTop: 2 }}>
                      {a.targets && a.targets.length ? `only: ${a.targets.map((t) => deviceLabel(t)).join(', ')}` : 'every device'}
                    </div>
                  </td>
                  <td style={c.td}>{a.version}</td>
                  <td style={c.td}>{a.type === 'file' ? 'file' : 'installer'}</td>
                  <td style={c.td}>{a.type === 'file' ? a.dest : (a.silentArgs || []).join(' ') || '—'}</td>
                  <td style={{ ...c.td, textAlign: 'right' }}>
                    <button onClick={() => onRemove(a)} style={{ background: 'none', border: '1px solid var(--line)', color: '#ff5c5c', borderRadius: 7, padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  )
}

// Older agents don't know about uninstall requests and would ignore one.
function canUninstall(version) {
  const [major, minor] = String(version || '0').split('.').map(Number)
  return major > 1 || (major === 1 && minor >= 4)
}

const rowButton = { background: 'none', border: '1px solid var(--line)', color: 'var(--dim)', borderRadius: 7, padding: '4px 10px', cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' }

// What the last agent update actually did on this device. Only shown when it did
// not simply work: a device that rolled back reads as "still on the old version"
// otherwise, which is indistinguishable from one that never got the update.
function UpdateOutcome({ device }) {
  const result = device.lastUpdateResult
  if (!result || result === 'installed') return null
  // The installer can give up waiting on an agent that then comes up fine. A
  // device reporting the very version it "rolled back" from is running it.
  if (result === 'rolled-back' && device.version === device.lastUpdateVersion) return null
  const failed = result === 'rollback-failed'
  return (
    <div style={{ fontSize: 11, color: failed ? '#ff5c5c' : 'var(--dim)', marginTop: 3, marginLeft: 16 }}>
      {failed
        ? `${device.lastUpdateVersion} failed AND the rollback failed — no working agent`
        : `rolled back from ${device.lastUpdateVersion}`}
    </div>
  )
}
