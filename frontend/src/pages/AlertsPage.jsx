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

 