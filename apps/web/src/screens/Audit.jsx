import React from 'react';
import { api, fmtDate } from '../api.js';
import { useLoad, Table } from '../ui.jsx';

export default function Audit() {
  const { data } = useLoad(() => api.get('/api/audit'), []);
  return (
    <div className="stack">
      <h2>Journal des actions sensibles</h2>
      <Table rows={data || []} cols={[
        { k: 'at', label: 'Date', render: (a) => fmtDate(a.at) }, { k: 'user', label: 'Utilisateur' }, { k: 'device_id', label: 'Appareil' },
        { k: 'action', label: 'Action' }, { k: 'detail', label: 'Détail', render: (a) => <code className="small">{JSON.stringify(a.detail).slice(0, 160)}</code> },
      ]} />
    </div>
  );
}
