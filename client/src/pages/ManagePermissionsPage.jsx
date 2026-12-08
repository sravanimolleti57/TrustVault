import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError, authApi } from "../api/auth.js";
import { documentsApi } from "../api/documents.js";

export default function ManagePermissionsPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [document, setDocument] = useState(null);
  const [canManageShares, setCanManageShares] = useState(false);
  const [shares, setShares] = useState([]);
  const [selectedPermissions, setSelectedPermissions] = useState({});
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [activeAction, setActiveAction] = useState("");
  const [shareToRevoke, setShareToRevoke] = useState(null);

  useEffect(() => {
    let active = true;
    Promise.all([authApi.me(), documentsApi.shares(id)])
      .then(async ([{ user }, { shares: currentShares }]) => {
        const currentDocument = user.role === "admin"
          ? null
          : (await documentsApi.get(id)).document;
        if (active) {
          setDocument(currentDocument);
          setShares(currentShares);
          setCanManageShares(true);
        }
      })
      .catch((requestError) => {
        if (!active) return;
        if (requestError instanceof ApiError && requestError.status === 401) {
          navigate("/login", { replace: true });
          return;
        }
        setError(requestError.message);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, navigate]);

  async function updatePermission(share) {
    const permission = selectedPermissions[share.recipientId] || share.permission;
    if (permission === share.permission) return;
    setError("");
    setActiveAction(`update:${share.recipientId}`);
    try {
      const { share: updatedShare } = await documentsApi.updateShare(
        id,
        share.recipientId,
        permission,
      );
      setShares((current) => current.map((entry) =>
        entry.recipientId === share.recipientId
          ? { ...entry, permission: updatedShare.permission }
          : entry));
      setSelectedPermissions((current) => {
        const next = { ...current };
        delete next[share.recipientId];
        return next;
      });
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      setError(requestError.message);
    } finally {
      setActiveAction("");
    }
  }

  async function confirmRevoke() {
    if (!shareToRevoke) return;
    setError("");
    setActiveAction(`revoke:${shareToRevoke.recipientId}`);
    try {
      await documentsApi.revokeShare(id, shareToRevoke.recipientId);
      setShares((current) => current.filter(
        (entry) => entry.recipientId !== shareToRevoke.recipientId,
      ));
      setShareToRevoke(null);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      setError(requestError.message);
    } finally {
      setActiveAction("");
    }
  }

  return (
    <section className="workspace-card" aria-labelledby="permissions-title">
      <p className="section-eyebrow">ACCESS CONTROL</p>
      <div className="section-heading">
        <div>
          <h2 id="permissions-title">Manage permissions</h2>
          {document && <p className="text-secondary mb-0">{document.originalFilename}</p>}
        </div>
        {canManageShares && (
          <Link
            className="btn btn-primary"
            to={`/documents/${encodeURIComponent(id)}/share`}
          >
            Add recipient
          </Link>
        )}
      </div>
      {location.state?.notice && (
        <div className="alert alert-success" role="status">{location.state.notice}</div>
      )}
      {isLoading && <p className="text-secondary" role="status">Loading permissions…</p>}
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {!isLoading && !error && shares.length === 0 && (
        <div className="empty-state">
          <strong>No one else has access.</strong>
          <p className="mb-0">Share this document to grant view or download permission.</p>
        </div>
      )}
      {shares.length > 0 && (
        <div className="permission-list">
          {shares.map((share) => {
            const permission = selectedPermissions[share.recipientId] || share.permission;
            const isUpdating = activeAction === `update:${share.recipientId}`;
            return (
              <article className="permission-row" key={share.recipientId}>
                <div className="permission-person">
                  <span className="user-avatar user-avatar-light" aria-hidden="true">
                    {share.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}
                  </span>
                  <span>
                    <strong>{share.name}</strong>
                    <small>{share.email}</small>
                  </span>
                </div>
                <div className="permission-controls">
                  <label className="visually-hidden" htmlFor={`permission-${share.recipientId}`}>
                    Permission for {share.name}
                  </label>
                  <select
                    className="form-select form-select-sm"
                    id={`permission-${share.recipientId}`}
                    value={permission}
                    onChange={(event) => setSelectedPermissions((current) => ({
                      ...current,
                      [share.recipientId]: event.target.value,
                    }))}
                    disabled={Boolean(activeAction)}
                  >
                    <option value="view">View only</option>
                    <option value="download">Can download</option>
                  </select>
                  <button
                    className="btn btn-sm btn-outline-primary"
                    type="button"
                    disabled={Boolean(activeAction) || permission === share.permission}
                    onClick={() => updatePermission(share)}
                  >
                    {isUpdating ? "Saving…" : "Save"}
                  </button>
                  <button
                    className="btn btn-sm btn-outline-danger"
                    type="button"
                    disabled={Boolean(activeAction)}
                    onClick={() => setShareToRevoke(share)}
                  >
                    Revoke
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Link
        className="back-link"
        to={document ? `/documents/${encodeURIComponent(id)}` : "/admin"}
      >
        {document ? "Back to document details" : "Back to admin dashboard"}
      </Link>

      {shareToRevoke && (
        <div className="dialog-backdrop">
          <section
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="revoke-title"
            aria-describedby="revoke-description"
          >
            <span className="dialog-warning" aria-hidden="true">!</span>
            <h2 id="revoke-title">Revoke document access?</h2>
            <p id="revoke-description">
              {shareToRevoke.name} will immediately lose access to this document.
              Any bytes already received cannot be recalled.
            </p>
            <div className="d-flex justify-content-end gap-2">
              <button
                className="btn btn-outline-secondary"
                type="button"
                onClick={() => setShareToRevoke(null)}
                disabled={Boolean(activeAction)}
              >
                Keep access
              </button>
              <button
                className="btn btn-danger"
                type="button"
                onClick={confirmRevoke}
                disabled={Boolean(activeAction)}
              >
                {activeAction.startsWith("revoke:") ? "Revoking…" : "Revoke access"}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
