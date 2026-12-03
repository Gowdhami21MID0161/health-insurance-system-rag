import { useState } from 'react';
import { api, dateTime, qs } from '../../api.js';
import { useApi, ErrorBox, Loading, Pager } from '../../components.jsx';

export default function Notifications() {
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, error, loading, reload } = useApi(`/notifications${qs({ page, unreadOnly: unreadOnly || '' })}`);
  const markRead = async (id) => { await api(`/notifications/${id}/read`, { method: 'PATCH' }); reload(); };
  const markAll = async () => { await api('/notifications/read-all', { method: 'POST' }); reload(); };
  return (
    <>
      <div className="row-between">
        <h1>Notifications {data?.unreadCount > 0 && <span className="pill">{data.unreadCount} new</span>}</h1>
        <div>
          <label className="check inline"><input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }} /> Unread only</label>
          <button className="btn btn-ghost" onClick={markAll}>Mark all read</button>
        </div>
      </div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <div className="list">
          {data?.items.map((n) => (
            <div key={n.id} className={`card notif ${n.read ? '' : 'unread'}`} onClick={() => !n.read && markRead(n.id)}>
              <div className="row-between"><b>{n.title}</b><span className="muted small">{dateTime(n.createdAt)}</span></div>
              <p>{n.message}</p>
              {n.audience === 'ALL_CUSTOMERS' && <span className="muted small"><span className="badge badge-info">Announcement</span></span>}
            </div>
          ))}
          {data?.items.length === 0 && <div className="card empty">You're all caught up.</div>}
        </div>
      )}
      <Pager data={data} page={page} setPage={setPage} />
    </>
  );
}
