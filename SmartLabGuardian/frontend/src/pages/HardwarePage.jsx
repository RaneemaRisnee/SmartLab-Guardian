import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconAlertTriangle, IconFileSpreadsheet, IconPlus } from '@tabler/icons-react';
import {
  listHardware,
  hardwareSummary,
  hardwareGaps,
  importHardware,
  createHardware,
  updateHardware,
  deleteHardware
} from '../api/hardware';
import { listLabs } from '../api/labs';
import { listComputers } from '../api/computers';
import { useAsync } from '../hooks/useAsync';
import { useRealtime } from '../hooks/useRealtime';
import PageHeader from '../components/PageHeader';
import Badge from '../components/Badge';
import Pagination from '../components/Pagination';
import Spinner from '../components/Spinner';
import AlertBanner from '../components/AlertBanner';
import Modal from '../components/Modal';
import StatCard from '../components/StatCard';
import { formatDateTime, deviceName, joinNames } from '../utils/format';

const DEVICE_TYPES = ['keyboard', 'mouse', 'monitor', 'system-unit', 'storage', 'headset', 'webcam', 'ups', 'other'];
const deviceTypeLabel = (type) => type === 'storage' ? 'USB pendrive (storage)' : type;
const CONDITIONS = ['new', 'good', 'fair', 'damaged'];
const STATUSES = ['connected', 'disconnected', 'missing', 'in-store', 'retired'];

const emptyForm = {
  hardwareId: '',
  deviceType: 'keyboard',
  vendor: '',
  model: '',
  serialNumber: '',
  condition: 'good',
  status: 'in-store',
  computer: ''
};

export default function HardwarePage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [deviceType, setDeviceType] = useState('');
  const [status, setStatus] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [importResult, setImportResult] = useState(null);
  const [showGaps, setShowGaps] = useState(false);
  const fileRef = useRef(null);

  const { data: summary, reload: reloadSummary } = useAsync(hardwareSummary, []);
  const { data: gaps, reload: reloadGaps } = useAsync(hardwareGaps, []);
  const { data: computers } = useAsync(() => listComputers({ limit: 500 }), []);

  const { data, loading, error, reload } = useAsync(
    () => listHardware({ page, limit: 20, search: search || undefined, deviceType: deviceType || undefined, status: status || undefined }),
    [page, search, deviceType, status]
  );

  const selectedComputer = computers?.items?.find((c) => c._id === form.computer);

  const refreshAll = () => {
    reload();
    reloadSummary();
    reloadGaps();
  };

  // Refresh as soon as the server reports a hardware change.
  useRealtime('hardware:update', refreshAll);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm);
    setModalOpen(true);
  };

  // Opens the register form already filled in for a device a PC is missing.
  const openCreateFor = (computerId, type) => {
    setEditingId(null);
    setForm({ ...emptyForm, deviceType: type, computer: computerId, status: 'connected' });
    setModalOpen(true);
  };

  const handleImport = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setBusy(true);
    setActionError('');
    try {
      setImportResult(await importHardware(file));
      refreshAll();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
      fileRef.current.value = '';
    }
  };

  const openEdit = (device) => {
    setEditingId(device._id);
    setForm({
      hardwareId: device.hardwareId,
      deviceType: device.deviceType,
      vendor: device.vendor || '',
      model: device.model || '',
      serialNumber: device.serialNumber || '',
      condition: device.condition,
      status: device.status,
      computer: device.computer?._id || ''
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    setBusy(true);
    setActionError('');
    try {
      const payload = { ...form, computer: form.computer || null };
      if (editingId) await updateHardware(editingId, payload);
      else await createHardware(payload);
      setModalOpen(false);
      refreshAll();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this hardware record and its alert history?')) return;
    try {
      await deleteHardware(id);
      refreshAll();
    } catch (err) {
      setActionError(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Hardware Inventory"
        actions={
          <>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={handleImport} />
            <button className="btn btn-sm" onClick={() => fileRef.current.click()} disabled={busy}>
              <IconFileSpreadsheet size={15} stroke={1.8} /> Import from Excel
            </button>
            <button className="btn btn-sm btn-primary" onClick={openCreate}>
              <IconPlus size={15} stroke={2} /> Register device
            </button>
          </>
        }
      />
      <div className="page-content">
        {importResult && (
          <AlertBanner type={importResult.skipped ? 'info' : 'success'}>
            Import finished: {importResult.created} added, {importResult.updated} updated, {importResult.skipped} skipped.
            {importResult.errors?.slice(0, 3).map((issue) => (
              <div key={issue.row}>Row {issue.row}: {issue.message}</div>
            ))}
            {importResult.errors?.length > 3 && <div>...and {importResult.errors.length - 3} more.</div>}
          </AlertBanner>
        )}

        {gaps?.computersWithGaps > 0 && (
          <div className="gap-warning">
            <div className="gap-warning-head">
              <span className="gap-warning-icon"><IconAlertTriangle size={18} /></span>
              <div>
                <strong>
                  {gaps.computersWithGaps} of {gaps.totalComputers} PCs {gaps.computersWithGaps === 1 ? 'is' : 'are'} missing required hardware
                </strong>
                <span>
                  A PC should have every device the <Link to="/policies">Monitoring Policy</Link> requires registered here.
                </span>
              </div>
              <button className="btn btn-sm" onClick={() => setShowGaps(!showGaps)}>
                {showGaps ? 'Hide list' : 'Show list'}
              </button>
            </div>
            {showGaps && (
              <ul className="gap-list">
                {gaps.items.slice(0, 60).map((item) => (
                  <li key={item.computerId}>
                    <b>{item.pcNumber}</b>
                    <small>{item.lab?.code}</small>
                    <span>
                      No {joinNames(item.missing)} registered
                    </span>
                    <span className="gap-actions">
                      {item.missing.map((type) => (
                        <button key={type} className="chip-btn" onClick={() => openCreateFor(item.computerId, type)} title={`Register a ${deviceName(type)} for ${item.pcNumber}`}>
                          + {deviceName(type)}
                        </button>
                      ))}
                    </span>
                  </li>
                ))}
                {gaps.items.length > 60 && <li className="gap-more">...and {gaps.items.length - 60} more PCs. Use Import from Excel to add them in bulk.</li>}
              </ul>
            )}
          </div>
        )}

        {summary && (
          <div className="grid grid-stats" style={{ marginBottom: 20 }}>
            <StatCard label="Total devices" value={summary.total} />
            <StatCard label="Connected" value={summary.byStatus.connected || 0} accent="success" />
            <StatCard label="Disconnected" value={summary.byStatus.disconnected || 0} accent="danger" />
            <StatCard label="Missing" value={summary.byStatus.missing || 0} accent="danger" />
            <StatCard label="In store" value={summary.byStatus['in-store'] || 0} />
            <StatCard label="Open alerts" value={summary.openAlerts} accent={summary.openAlerts ? 'warning' : undefined} />
          </div>
        )}

        <div className="toolbar">
          <div className="field search-input">
            <label>Search</label>
            <input
              placeholder="Hardware ID, serial, model…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          <div className="field">
            <label>Device type</label>
            <select value={deviceType} onChange={(e) => { setDeviceType(e.target.value); setPage(1); }}>
              <option value="">All types</option>
              {DEVICE_TYPES.map((t) => <option key={t} value={t}>{deviceTypeLabel(t)}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Status</label>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <button className="btn btn-sm" onClick={refreshAll} style={{ marginLeft: 'auto' }}>Refresh</button>
        </div>

        <AlertBanner>{error || actionError}</AlertBanner>

        <div className="card">
          {loading && !data ? (
            <Spinner />
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Hardware ID</th>
                      <th>Type</th>
                      <th>Model</th>
                      <th>PC</th>
                      <th>Condition</th>
                      <th>Status</th>
                      <th>Last seen</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((d) => (
                      <tr key={d._id}>
                        <td>{d.hardwareId}</td>
                        <td>{deviceTypeLabel(d.deviceType)}</td>
                        <td>{[d.vendor, d.model].filter(Boolean).join(' ') || '-'}</td>
                        <td>{d.computer?.pcNumber || '-'}</td>
                        <td><Badge value={d.condition} tone={d.condition === 'damaged' ? 'danger' : 'default'} /></td>
                        <td><Badge value={d.status} /></td>
                        <td className="text-sm">{d.lastSeenAt ? formatDateTime(d.lastSeenAt) : '-'}</td>
                        <td className="btn-row">
                          <button className="btn btn-sm" onClick={() => openEdit(d)}>Edit</button>
                          <button className="btn btn-sm btn-danger" onClick={() => handleDelete(d._id)}>Delete</button>
                        </td>
                      </tr>
                    ))}
                    {!data?.items.length && (
                      <tr><td colSpan={8} className="empty-state">No hardware records found</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <Pagination pagination={data?.pagination} onPageChange={setPage} />
            </>
          )}
        </div>
      </div>

      {modalOpen && (
        <Modal
          title={editingId ? 'Edit hardware device' : 'Register hardware device'}
          onClose={() => setModalOpen(false)}
          footer={
            <>
              <button className="btn btn-sm" onClick={() => setModalOpen(false)}>Cancel</button>
              <button className="btn btn-sm btn-primary" disabled={busy} onClick={handleSave}>Save</button>
            </>
          }
        >
          <AlertBanner>{actionError}</AlertBanner>
          <div className="form-grid">
            <div className="field">
              <label>Hardware ID</label>
              <input
                value={form.hardwareId}
                onChange={(e) => setForm({ ...form, hardwareId: e.target.value })}
                disabled={!!editingId}
                placeholder={editingId ? '' : 'Leave empty to generate one'}
              />
            </div>
            <div className="field">
              <label>Device type</label>
              <select value={form.deviceType} onChange={(e) => setForm({ ...form, deviceType: e.target.value })}>
                {DEVICE_TYPES.map((t) => <option key={t} value={t}>{deviceTypeLabel(t)}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Vendor</label>
              <input value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} />
            </div>
            <div className="field">
              <label>Model</label>
              <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
            </div>
            <div className="field">
              <label>Serial number</label>
              <input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
            </div>
            <div className="field">
              <label>Condition</label>
              <select value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })}>
                {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Status</label>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Assigned PC</label>
              <select value={form.computer} onChange={(e) => setForm({ ...form, computer: e.target.value })}>
                <option value="">Unassigned (store)</option>
                {computers?.items.map((c) => <option key={c._id} value={c._id}>{c.pcNumber}</option>)}
              </select>
            </div>
          </div>
          {form.deviceType === 'storage' && selectedComputer && (
            <div className="field" style={{ marginTop: 12 }}>
              <label>Drives detected on {selectedComputer.pcNumber}</label>
              {selectedComputer.detectedUsb?.length ? (
                selectedComputer.detectedUsb.map((drive, index) => (
                  <div key={`${drive.serialNumber}-${index}`} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ flex: 1, fontSize: 13 }}>
                      {drive.vendor} {drive.model} · serial {drive.serialNumber || 'none reported'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setForm({ ...form, vendor: drive.vendor || '', model: drive.model || '', serialNumber: drive.serialNumber || '' })}
                    >
                      Use this drive
                    </button>
                  </div>
                ))
              ) : (
                <span style={{ fontSize: 13, color: 'var(--text-muted, #64748b)' }}>
                  No USB drive reported yet. Plug the pendrive into this PC while its agent is running.
                </span>
              )}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
