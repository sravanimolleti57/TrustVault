import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { getAuditTrail } from "../api/audit.js";

function actionLabel(action) {
  const labels = {
    login: "Login",
    document_upload: "Upload",
    document_share: "Share",
    document_share_revoked: "Revoke",
    document_view: "View",
    document_download: "Download",
  };
  return labels[action] || action;
}

const actionTones = {
  login: "audit-tone-blue",
  document_upload: "audit-tone-green",
  document_share: "audit-tone-violet",
  document_share_revoked: "audit-tone-rose",
  document_view: "audit-tone-slate",
  document_download: "audit-tone-cyan",
};

function formatTimestamp(timestamp) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleString();
}

export default function AuditPage() {
  const navigate = useNavigate();
  const [audit, setAudit] = useState(null);
  const [error, setError] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [actionFilter, setActionFilter] = useState("all");

  useEffect(() => {
    let active = true;
    getAuditTrail()
      .then((result) => {
        if (active) {
          setAudit(result);
        }
      })
      .catch((requestError) => {
        if (!active) {
          return;
        }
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

  const events = audit?.events || [];
  const availableActions = [...new Set(events.map((event) => event.action))].sort();
  const filteredEvents = events.filter((event) => {
    const matchesAction = actionFilter === "all" || event.action === actionFilter;
    const searchText = [
      event.actor?.name,
      event.actor?.email,
      event.action,
      actionLabel(event.action),
      event.document?.originalFilename,
    ].filter(Boolean).join(" ").toLowerCase();
    return matchesAction && searchText.includes(searchTerm.trim().toLowerCase());
  });

  return (
    <section className="auth-card audit-card" aria-labelledby="audit-title">
      <p className="text-primary text-uppercase fw-semibold small mb-2">
        Security
      </p>
      <h2 id="audit-title" className="mb-2">Audit trail</h2>
      <p className="text-secondary mb-4">
        Recent security events you are authorized to review.
      </p>
      {error && (
        <div className="alert alert-danger py-2" role="alert" aria-live="polite">
          {error}
        </div>
      )}
      {!audit && !error && (
        <div className="audit-skeleton" role="status">
          <span className="visually-hidden">Loading audit events…</span>
          {[0, 1, 2, 3].map((row) => (
            <span className="audit-skeleton-row" aria-hidden="true" key={row} />
          ))}
        </div>
      )}
      {audit && (
        <>
          <div
            className={`alert ${audit.chain.valid ? "alert-success" : "alert-danger"} py-2`}
            role="status"
          >
            <strong>Hash-chain verification:</strong>{" "}
            {audit.chain.valid
              ? `Verified ${audit.chain.checkedCount} events.`
              : `Integrity check failed at sequence ${audit.chain.firstInvalidSequence ?? "unknown"}.`}
          </div>
          {events.length > 0 && (
            <div className="audit-toolbar">
              <label className="audit-search">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <circle cx="10.8" cy="10.8" r="6.3" />
                  <path d="m15.4 15.4 4.1 4.1" />
                </svg>
                <input
                  aria-label="Search audit events"
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search actor, action, or document"
                  type="search"
                  value={searchTerm}
                />
              </label>
              <label className="audit-action-filter">
                <span>Action</span>
                <select
                  aria-label="Filter audit events by action"
                  className="form-select"
                  onChange={(event) => setActionFilter(event.target.value)}
                  value={actionFilter}
                >
                  <option value="all">All actions</option>
                  {availableActions.map((action) => (
                    <option key={action} value={action}>{actionLabel(action)}</option>
                  ))}
                </select>
              </label>
              <span className="audit-result-count">
                {filteredEvents.length} of {events.length}
              </span>
            </div>
          )}
          {audit.events.length === 0 ? (
            <div className="empty-state mb-0">
              <strong>No audit events yet</strong>
              <p className="mb-0">Security activity will appear here when it is recorded.</p>
            </div>
          ) : filteredEvents.length === 0 ? (
            <div className="empty-state mb-0">
              <strong>No events match these filters</strong>
              <p className="mb-0">Adjust the search or action filter to see more results.</p>
            </div>
          ) : (
            <div className="table-responsive">
              <table className="table align-middle audit-table">
                <thead>
                  <tr>
                    <th scope="col">Actor</th>
                    <th scope="col">Action</th>
                    <th scope="col">Document</th>
                    <th scope="col">Timestamp</th>
                    <th scope="col">Verification</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEvents.map((event) => (
                    <tr key={event.eventId}>
                      <td>
                        <span className="d-block fw-semibold">{event.actor.name}</span>
                        {event.actor.email && (
                          <span className="small text-secondary">{event.actor.email}</span>
                        )}
                      </td>
                      <td>
                        <span className={`audit-action ${actionTones[event.action] || "audit-tone-slate"}`}>
                          {actionLabel(event.action)}
                        </span>
                      </td>
                      <td>{event.document?.originalFilename || "—"}</td>
                      <td>{formatTimestamp(event.timestamp)}</td>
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
          {events.length >= 200 && (
            <p className="small text-secondary mb-0">
              Showing the 200 most recent events available to your account.
            </p>
          )}
        </>
      )}
      <button
        className="btn btn-outline-primary mt-4"
        onClick={() => navigate("/profile")}
      >
        Back to profile
      </button>
    </section>
  );
}
