import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { getAuditTrail } from "../api/audit.js";
import { dashboardApi } from "../api/dashboard.js";

function formatTime(timestamp) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleString();
}

export default function AdminDashboardPage() {
  const navigate = useNavigate();
  const [summary, setSummary] = useState(null);
  const [activity, setActivity] = useState([]);
  const [chainValid, setChainValid] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([dashboardApi.getAdmin(), getAuditTrail()])
      .then(([dashboard, audit]) => {
        if (active) {
          setSummary(dashboard);
          setActivity(audit.events.slice(0, 8));
          setChainValid(audit.chain.valid);
        }
      })
      .catch((requestError) => {
        if (!active) return;
        if (requestError instanceof ApiError && requestError.status === 401) {
          navigate("/login", { replace: true });
          return;
        }
        setError(requestError.message);
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <div className="page-stack">
      <section className="admin-banner">
        <div>
          <p className="section-eyebrow">TRUSTVAULT ADMINISTRATION</p>
          <h2>Platform overview</h2>
          <p>Operational totals and recent security events.</p>
        </div>
        <span className={`security-pill${chainValid === false ? " is-warning" : ""}`}>
          <span aria-hidden="true" />
          {chainValid === null ? "Checking audit chain" : chainValid ? "Audit chain verified" : "Audit chain warning"}
        </span>
      </section>

      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {!summary && !error && (
        <div className="dashboard-loading dashboard-skeleton" role="status">
          <span className="visually-hidden">Loading platform metrics…</span>
          <div className="skeleton-grid skeleton-grid-four" aria-hidden="true">
            {[0, 1, 2, 3].map((card) => <span className="skeleton-card" key={card} />)}
          </div>
          <span className="skeleton-panel" aria-hidden="true" />
        </div>
      )}
      {summary && (
        <>
          <section className="admin-metric-grid" aria-label="Platform metrics">
            <div className="admin-metric-card">
              <span>Registered users</span>
              <strong>{summary.users}</strong>
              <small>Accounts in TrustVault</small>
            </div>
            <div className="admin-metric-card">
              <span>Documents</span>
              <strong>{summary.documents}</strong>
              <small>Privately stored metadata records</small>
            </div>
            <div className="admin-metric-card">
              <span>Active permissions</span>
              <strong>{summary.activeShares}</strong>
              <small>Current document grants</small>
            </div>
            <div className="admin-metric-card">
              <span>Audit events</span>
              <strong>{summary.auditEvents}</strong>
              <small>Entries in the append-only chain</small>
            </div>
          </section>

          <section className="activity-panel" aria-labelledby="admin-activity-title">
            <div className="section-heading">
              <div>
                <p className="section-eyebrow">MONITORING</p>
                <h2 id="admin-activity-title">Recent security events</h2>
              </div>
              <Link className="text-link" to="/audit">Open audit logs</Link>
            </div>
            {activity.length === 0 ? (
              <p className="empty-state mb-0">No audit activity has been recorded.</p>
            ) : (
              <div className="table-responsive">
                <table className="table align-middle dashboard-table">
                  <thead>
                    <tr>
                      <th scope="col">Actor</th>
                      <th scope="col">Action</th>
                      <th scope="col">Document</th>
                      <th scope="col">Timestamp</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activity.map((event) => (
                      <tr key={event.eventId}>
                        <td>{event.actor.name}</td>
                        <td>{event.action.replace(/^document_/, "").replaceAll("_", " ")}</td>
                        <td>{event.document?.originalFilename || "—"}</td>
                        <td>{formatTime(event.timestamp)}</td>
                        <td>
                          <span className={`badge ${event.verified ? "text-bg-success" : "text-bg-danger"}`}>
                            {event.verified ? "Verified" : "Failed"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
