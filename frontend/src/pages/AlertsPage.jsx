import { useState } from 'react';
import { listAlerts, alertSummary, updateAlertStatus } from '../api/alerts';
import { useAsync } from '../hooks/useAsync';
import { useRealtime } from '../hooks/useRealtime';
import PageHeader from '../components/PageHeader';
import Badge from '../components/Badge';
import Pagination from '../components/Pagination';
import Spinner from '../components/Spinner';
import AlertBanner from '../components/AlertBanner';
import Modal from '../components/Modal';
import StatCard from '../components/StatCard';
import { formatDateTime } from '../utils/format';

export default function AlertsPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('open');
  const [resolving, setResolving] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const { data: summary, reload: reloadSummary } = useAsync(alertSummary, []);
  const { data, loading, error, reload } = useAsync(
    () => listAlerts({ page, limit: 20, status: status || undefined }),
    [page, status]
  );

  const refreshAll = () => {
    reload();
    reloadSummary();
  };

  // Refresh as soon as the server reports a hardware change.
  useRealtime('hardware:update', refreshAll);

  const respond = async (id, newStatus) => {
    if (newStatus !== 'acknowledged') {
      setResolving({ id, status: newStatus });
      return;
    }
    try {
      await updateAlertStatus(id, { status: newStatus });
      refreshAll();
    } catch (err) {
      setActionError(err.message);
    }
  };

  const confirmResolve = async () => {
    setBusy(true);
    setActionError('');
    try {
      await updateAlertStatus(resolving.id, { status: resolving.status, resolutionNote: note });
      setResolving(null);
      setNote('');
      refreshAll();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Hardware Removal Alerts" />
      <div className="page-content">
        {summary && (
          <div className="grid grid-stats" style={{ marginBottom: 20 }}>
            <StatCard label="Open" value={summary.byStatus.open || 0} accent="danger" />
            <StatCard label="Acknowledged" value={summary.byStatus.acknowledged || 0} accent="warning" />
            <StatCard label="Resolved" value={summary.byStatus.resolved || 0} accent="success" />
            <StatCard label="False alarms" value={summary.byStatus['false-alarm'] || 0} />
            <StatCard label="High severity open" value={summary.openBySeverity.high || 0} accent="danger" />
          </div>
        )}

        <div className="toolbar">
          <div className="field">
            <label>Status</label>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="open">Open</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="resolved">Resolved</option>
              <option value="false-alarm">False alarm</option>
              <option value="">All</option>
            </select>
          </div>
          <button className="btn btn-sm" onClick={refreshAll} style={{ marginLeft: 'auto' }}>Refresh</button>
        </div>

  