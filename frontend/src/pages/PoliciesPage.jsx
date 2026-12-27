import { useEffect, useMemo, useState } from 'react';
import { listPolicies, upsertPolicy, deletePolicy } from '../api/policies';
import { listLabs } from '../api/labs';
import { useAsync } from '../hooks/useAsync';
import PageHeader from '../components/PageHeader';
import Spinner from '../components/Spinner';
import AlertBanner from '../components/AlertBanner';
import ChipInput from '../components/ChipInput';

const DEFAULTS = {
  minActiveMinutes: 30,
  idleThresholdSeconds: 300,
  requiredApps: [],
  blockedApps: [],
  blockedDomains: [],
  requiredHardware: ['system-unit', 'monitor', 'keyboard', 'mouse'],
  hardwareScanIntervalMinutes: 5,
  heartbeatTimeoutMinutes: 10
};

const HARDWARE_OPTIONS = [
  { value: 'system-unit', label: 'System unit' },
  { value: 'monitor', label: 'Monitor' },
  { value: 'keyboard', label: 'Keyboard' },
  { value: 'mouse', label: 'Mouse' },
  { value: 'storage', label: 'USB pendrive' },
  { value: 'headset', label: 'Headset' },
  { value: 'webcam', label: 'Webcam' },
  { value: 'ups', label: 'UPS' }
];

// Allowed ranges, matching what the server accepts.
const LIMITS = {
  minActiveMinutes: [0, 600, 'Minimum active time'],
  idleThresholdSeconds: [30, 3600, 'Idle after'],
  hardwareScanIntervalMinutes: [1, 120, 'Full USB report every'],
  heartbeatTimeoutMinutes: [1, 240, 'Offline after']
};

/** Turns a stored policy (or nothing) into form values, filling gaps from a fallback. */
function toForm(policy, fallback = DEFAULTS) {
  const pick = (key) => (policy && policy[key] !== undefined ? policy[key] : fallback[key]);
  return {
    minActiveMinutes: pick('minActiveMinutes'),
    idleThresholdSeconds: pick('idleThresholdSeconds'),
    requiredApps: [...(pick('requiredApps') || [])],
    blockedApps: [...(pick('blockedApps') || [])],
    blockedDomains: [...(pick('blockedDomains') || [])],
    requiredHardware: [...(pick('requiredHardware') || [])],
    hardwareScanIntervalMinutes: pick('hardwareScanIntervalMinutes'),
    heartbeatTimeoutMinutes: pick('heartbeatTimeoutMinutes')
  };
}

const listText = (items, empty) => {
  if (!items.length) return empty;
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
};

function Section({ title, intro, children }) {
  return (
    <section className="card policy-section">
      <div className="card-header"><h3>{title}</h3></div>
      <div className="card-pad">
        {intro && <p className="policy-intro">{intro}</p>}
        {children}
      </div>
    </section>
  );
}

function NumberField({ id, label, unit, help, value, onChange, error }) {
  return (
    <div className="field policy-field">
      <label htmlFor={id}>{label}</label>
      <div className="number-with-unit">
        <input id={id} type="number" value={value} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
        <span>{unit}</span>
      </div>
      {error ? <small className="field-error">{error}</small> : <small className="field-hint">{help}</small>}
    </div>
  );
}

export default function PoliciesPage() {
  const { data: labs } = useAsync(listLabs, []);
  const { data: policies, loading, error, reload } = useAsync(listPolicies, []);

  const [scope, setScope] = useState(''); // '' = global default
  const [form, setForm] = useState(toForm(null));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [saved, setSaved] = useState(false);

  const globalPolicy = policies?.find((p) => !p.lab);
  const labPolicy = scope ? policies?.find((p) => p.lab?._id === scope) : null;
  const scopeLab = labs?.find((l) => l._id === scope);

  // Load the chosen policy into the form. A lab without its own rules starts from the global ones.
  useEffect(() => {
    if (!policies) return;
    const base = toForm(globalPolicy);
    setForm(scope ? toForm(labPolicy, base) : base);
    setDirty(false);
  }, [scope, policies]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (patch) => {
    setForm((current) => ({ ...current, ...patch }));
    setDirty(true);
    setSaved(false);
  };

  const errors = useMemo(() => {
    const result = {};
    for (const [key, [min, max, name]] of Object.entries(LIMITS)) {
      const v = form[key];
      if (v === '' || Number.isNaN(Number(v)) || v < min || v > max) result[key] = `${name} must be between ${min} and ${max}.`;
    }
    return result;
  }, [form]);
  const hasErrors = Object.keys(errors).length > 0;

  const handleSave = async () => {
    setBusy(true);
    setActionError('');
    try {
      await upsertPolicy({ ...form, lab: scope || undefined });
      setSaved(true);
      setDirty(false);
      reload();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveOverride = async () => {
    if (!labPolicy || !window.confirm(`Remove the rules for ${scopeLab?.code}? It will use the global default again.`)) return;
    try {
      await deletePolicy(labPolicy._id);
      setSaved(false);
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  };

  const toggleHardware = (value) =>
    change({
      requiredHardware: form.requiredHardware.includes(value)
        ? form.requiredHardware.filter((v) => v !== value)
        : [...form.requiredHardware, value]
    });

  const hardwareNames = form.requiredHardware.map((v) => HARDWARE_OPTIONS.find((o) => o.value === v)?.label.toLowerCase() || v);

  return (
    <>
      <PageHeader
        title="Monitoring Policy"
        actions={
          <>
            <button className="btn btn-sm" onClick={() => { setForm(toForm(null)); setDirty(true); setSaved(false); }}>
              Reset to defaults
            </button>
            <button className="btn btn-sm btn-primary" disabled={busy || hasErrors || !dirty} onClick={handleSave}>
              {busy ? 'Saving...' : dirty ? 'Save policy' : 'Saved'}
            </button>
          </>
        }
      />
      <div className="page-content">
        <AlertBanner>{error || actionError}</AlertBanner>
        {saved && <AlertBanner type="success">Policy saved. Lab PCs pick up the new rules within a minute.</AlertBanner>}

        {loading && !policies ? (
          <Spinner />
        ) : (
          <div className="policy-layout">
            <div className="policy-main">
              <section className="card card-pad policy-scope">
                <div className="field">
                  <label>These rules apply to</label>
                  <select value={scope} onChange={(e) => setScope(e.target.value)}>
                    <option value="">All labs (global default)</option>
                    {labs?.map((l) => (
                      <option key={l._id} value={l._id}>{l.code} - {l.name}{policies?.some((p) => p.lab?._id === l._id) ? ' (own rules)' : ''}</option>
                    ))}
                  </select>
                </div>
                <p className="policy-intro" style={{ margin: '10px 0 0' }}>
                  {!scope && 'The global default is used by every lab that has no rules of its own.'}
                  {scope && labPolicy && `${scopeLab?.code} has its own rules. They replace the global default for this lab only.`}
                  {scope && !labPolicy && `${scopeLab?.code} currently uses the global default. Change anything below and save to give it its own rules.`}
                </p>
                {scope && labPolicy && (
                  <button className="btn btn-sm btn-danger" style={{ marginTop: 10 }} onClick={handleRemoveOverride}>
                    Remove {scopeLab?.code} rules
                  </button>
                )}
              </section>

              <Section title="Attendance" intro="Decides when a student counts as present. It is judged automatically when the student's session ends.">
                <div className="form-grid">
                  <NumberField
                    id="minActive"
                    label="Minimum active time"
                    unit="minutes"
                    value={form.minActiveMinutes}
                    onChange={(v) => change({ minActiveMinutes: v })}
                    error={errors.minActiveMinutes}
                    help="Time spent really using the PC. A student below this is flagged. Use 0 to accept any sign-in."
                  />
                  <NumberField
                    id="idle"
                    label="Counts as idle after"
                    unit="seconds"
                    value={form.idleThresholdSeconds}
                    onChange={(v) => change({ idleThresholdSeconds: v })}
                    error={errors.idleThresholdSeconds}
                    help="No keyboard or mouse use for this long. Idle time is not counted as active time."
                  />
                </div>
                <div className="field policy-field">
                  <label>Applications students must open</label>
                  <ChipInput value={form.requiredApps} onChange={(v) => change({ requiredApps: v })} placeholder="Type an app name and press Enter, e.g. Visual Studio Code" />
                  <small className="field-hint">
                    If a student never opens one of these, it is listed as a missing app in Attendance and the student is flagged. Capital letters do not matter, and part of the name is enough ("code" matches "Visual Studio Code"). Leave empty to require nothing.
                  </small>
                </div>
              </Section>

              <Section title="Misuse detection" intro="Opening any of these during a session flags that session for review.">
                <div className="field policy-field">
                  <label>Blocked applications</label>
                  <ChipInput value={form.blockedApps} onChange={(v) => change({ blockedApps: v })} placeholder="e.g. Steam, VLC" />
                  <small className="field-hint">Matches part of the app name, ignoring capital letters ("steam" also catches Steam.exe).</small>
                </div>
                <div className="field policy-field">
                  <label>Blocked websites</label>
                  <ChipInput value={form.blockedDomains} onChange={(v) => change({ blockedDomains: v })} placeholder="e.g. facebook.com, tiktok.com" />
                  <small className="field-hint">Type the site name only, without http://. Subdomains such as m.facebook.com are caught too.</small>
                </div>
              </Section>

              <Section title="Hardware and connection" intro="Controls the hardware warnings and how quickly a silent PC is shown as offline.">
                <div className="field policy-field">
                  <label>Devices every PC should have</label>
                  <div className="check-chips">
                    {HARDWARE_OPTIONS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={form.requiredHardware.includes(o.value) ? 'active' : ''}
                        onClick={() => toggleHardware(o.value)}
                        aria-pressed={form.requiredHardware.includes(o.value)}
                      >
                        {form.requiredHardware.includes(o.value) ? '✓ ' : ''}{o.label}
                      </button>
                    ))}
                  </div>
                  <small className="field-hint">A PC that does not have one of these registered in Hardware shows a warning there and on the Lab map.</small>
                </div>
                <div className="form-grid">
                  <NumberField
                    id="hbTimeout"
                    label="Show PC as offline after"
                    unit="minutes"
                    value={form.heartbeatTimeoutMinutes}
                    onChange={(v) => change({ heartbeatTimeoutMinutes: v })}
                    error={errors.heartbeatTimeoutMinutes}
                    help="No signal from the PC's agent for this long. The agent reports every minute, so 5 to 10 is typical."
                  />
                  <NumberField
                    id="scan"
                    label="Full USB report every"
                    unit="minutes"
                    value={form.hardwareScanIntervalMinutes}
                    onChange={(v) => change({ hardwareScanIntervalMinutes: v })}
                    error={errors.hardwareScanIntervalMinutes}
                    help="A safety re-check. Plugging in or removing a pendrive is reported within seconds regardless."
                  />
                </div>
              </Section>
            </div>

            <aside className="card policy-summary">
              <div className="card-header"><h3>What this means</h3></div>
              <ul>
                <li>
                  <b>Present</b> means at least <strong>{form.minActiveMinutes || 0} minutes</strong> of real activity
                  {form.requiredApps.length ? <> and every required app opened</> : null}.
                </li>
                <li>
                  {form.requiredApps.length
                    ? <>Required apps: <strong>{form.requiredApps.join(', ')}</strong>. A missing one gets the student flagged.</>
                    : 'No applications are required.'}
                </li>
                <li>
                  {form.blockedApps.length || form.blockedDomains.length
                    ? <>A session is flagged if a student opens <strong>{listText(form.blockedApps, 'nothing blocked')}</strong>
                      {form.blockedDomains.length ? <> or visits <strong>{listText(form.blockedDomains, '')}</strong></> : null}.</>
                    : 'No applications or websites are blocked.'}
                </li>
                <li>Idle means no keyboard or mouse for <strong>{form.idleThresholdSeconds} seconds</strong>.</li>
                <li>
                  {form.requiredHardware.length
                    ? <>Every PC should have: <strong>{hardwareNames.join(', ')}</strong>. PCs missing any are warned about.</>
                    : 'No hardware is required, so no hardware warnings are shown.'}
                </li>
                <li>
                  A PC shows as offline after <strong>{form.heartbeatTimeoutMinutes} minutes</strong> of silence. USB drives are re-checked every <strong>{form.hardwareScanIntervalMinutes} minutes</strong>, and changes show up in seconds.
                </li>
              </ul>
              {dirty && <p className="policy-unsaved">You have unsaved changes.</p>}
            </aside>
          </div>
        )}
      </div>
    </>
  );
}
