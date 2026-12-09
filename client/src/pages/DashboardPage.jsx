import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { getAuditTrail } from "../api/audit.js";
import { dashboardApi } from "../api/dashboard.js";

const ACTION_LABELS = {
  login: "Signed in",
  document_upload: "Uploaded a document",
  document_share: "Changed document sharing",
  document_share_revoked: "Revoked document access",
  document_view: "Viewed a document",
  document_download: "Downloaded a document",
};

function formatTime(timestamp) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleString();
}

function MetricCard({ label, value, detail, to, accent }) {
  const content = (
    <>
      <span className={`metric-icon ${accent}`} aria-hidden="true" />
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      <span className="metric-detail">{detail}</span>
    </>
  );
  return to
    ? <Link className="metric-card" to={to}>{content}</Link>
    : <div className="metric-card">{content}</div>;
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const [summary, setSummary] = useState(null);
  const [activity, setActivity] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([dashboardApi.get(), getAuditTrail()])
      .then(([dashboard, audit]) => {
        if (active) {
          setSummary(dashboard);
          setActivity(audit.events.slice(0, 5));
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
      <section className="welcome-panel">
        <div>
          <p className="section-eyebrow">YOUR SECURE WORKSPACE</p>
          <h2>Everything important, in one place.</h2>
          <p>Manage your private documents and review who has access.</p>
        </div>
        <Link className="btn btn-light welcome-action" to="/documents/upload">
          Upload a document
        </Link>
      </section>

      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {!summary && !error && (
        <div className="dashboard-loading dashboard-skeleton" role="status">
          <span className="visually-hidden">Loading your dashboard…</span>
          <div className="skeleton-grid" aria-hidden="true">
            <span className="skeleton-card" />
            <span className="skeleton-card" />
            <span className="skeleton-card" />
          </div>
          <span className="skeleton-panel" aria-hidden="true" />
        </div>
      )}
      {summary && (
        <>
          <section aria-labelledby="overview-metrics-title">
            <div className="section-heading">
              <div>
                <p className="section-eyebrow">OVERVIEW</p>
                <h2 id="overview-metrics-title">Your documents</h2>
              </div>
              <Link className="text-link" to="/documents">Browse library</Link>
            </div>
            <div className="metric-grid">
              <MetricCard
                label="Documents owned"
                value={summary.ownedDocuments}
                detail="Private in your library"
                to="/documents"
                accent="metric-icon-blue"
              />
              <MetricCard
                label="Shared with others"
                value={summary.documentsSharedWithOthers}
                detail="Documents with active access"
                to="/documents"
                accent="metric-icon-violet"
              />
              <MetricCard
                label="Shared with me"
                value={summary.documentsSharedWithMe}
                detail="Available to your account"
                to="/shared"
                accent="metric-icon-green"
              />
            </div>
          </section>

          <section className="activity-panel" aria-labelledby="recent-activity-title">
            <div className="section-heading">
              <div>
                <p className="section-eyebrow">SECURITY</p>
                <h2 id="recent-activity-title">Recent activity</h2>
              </div>
              <Link className="text-link" to="/audit">View audit logs</Link>
            </div>
            {activity.length === 0 ? (
              <div className="empty-state mb-0">
                <span className="empty-state-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                    <path d="M12 3.5 19 6v5.5c0 4.2-2.85 7.35-7 9-4.15-1.65-7-4.8-7-9V6l7-2.5Z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                </span>
                <strong>You're all caught up</strong>
                <p className="mb-0">New security activity will appear here.</p>
              </div>
            ) : (
              <ul className="activity-list">
                {activity.map((event) => (
                  <li key={event.eventId}>
                    <span className={`activity-status${event.verified ? " is-verified" : " is-unverified"}`} aria-hidden="true" />
                    <div className="activity-copy">
                      <strong>{ACTION_LABELS[event.action] || event.action}</strong>
                      <span>
                        {event.document?.originalFilename || "Account activity"}
                      </span>
                    </div>
                    <time dateTime={event.timestamp}>{formatTime(event.timestamp)}</time>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
