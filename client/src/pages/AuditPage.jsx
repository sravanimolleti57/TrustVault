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

function formatTimestamp(timestamp) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleString();
}

export default function AuditPage() {
  const navigate = useNavigate();
  const [audit, setAudit] = useState(null);
  const [error, setError] = useState("");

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
        <p className="text-secondary mb-0" role="status">Loading audit events…</p>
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
          {audit.events.length === 0 ? (
            <p className="text-secondary mb-0">No audit events are available.</p>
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
                  {audit.events.map((event) => (
                    <tr key={event.eventId}>
                      <td>
                        <span className="d-block fw-semibold">{event.actor.name}</span>
                        {event.actor.email && (
                          <span className="small text-secondary">{event.actor.email}</span>
                        )}
                      </td>
                      <td>{actionLabel(event.action)}</td>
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
          {audit.events.length >= 200 && (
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
