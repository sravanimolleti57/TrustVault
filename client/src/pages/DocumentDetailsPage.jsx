import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { documentsApi } from "../api/documents.js";

function formatFileSize(size) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DocumentDetailsPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [document, setDocument] = useState(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isDownloading, setIsDownloading] = useState(false);
  const [shares, setShares] = useState([]);
  const [shareEmail, setShareEmail] = useState("");
  const [sharePermission, setSharePermission] = useState("view");
  const [shareError, setShareError] = useState("");
  const [isLoadingShares, setIsLoadingShares] = useState(false);
  const [shareAction, setShareAction] = useState("");
  const [sharePermissions, setSharePermissions] = useState({});

  useEffect(() => {
    let active = true;
    setDocument(null);
    setShares([]);
    setError("");
    setShareError("");
    setIsLoading(true);
    documentsApi.get(id)
      .then(async ({ document: currentDocument }) => {
        if (!active) {
          return;
        }
        setDocument(currentDocument);
        if (currentDocument.canManageShares) {
          setIsLoadingShares(true);
          const { shares: documentShares } = await documentsApi.shares(id);
          if (active) {
            setShares(documentShares);
          }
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
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
          setIsLoadingShares(false);
        }
      });

    return () => {
      active = false;
    };
  }, [id, navigate]);

  async function reloadShares() {
    const { shares: documentShares } = await documentsApi.shares(id);
    setShares(documentShares);
  }

  function handleShareError(requestError) {
    if (requestError instanceof ApiError && requestError.status === 401) {
      navigate("/login", { replace: true });
      return;
    }
    setShareError(requestError.message);
  }

  async function handleShareSubmit(event) {
    event.preventDefault();
    setShareError("");
    setShareAction("new");
    try {
      await documentsApi.share(id, {
        email: shareEmail,
        permission: sharePermission,
      });
      setShareEmail("");
      await reloadShares();
    } catch (requestError) {
      handleShareError(requestError);
    } finally {
      setShareAction("");
    }
  }

  async function handleUpdateShare(recipientId) {
    const permission = sharePermissions[recipientId];
    if (!permission || !["view", "download"].includes(permission)) {
      return;
    }
    setShareError("");
    setShareAction(`update:${recipientId}`);
    try {
      await documentsApi.updateShare(id, recipientId, permission);
      await reloadShares();
    } catch (requestError) {
      handleShareError(requestError);
    } finally {
      setShareAction("");
    }
  }

  async function handleRevokeShare(recipientId) {
    setShareError("");
    setShareAction(`revoke:${recipientId}`);
    try {
      await documentsApi.revokeShare(id, recipientId);
      setShares((currentShares) =>
        currentShares.filter((share) => share.recipientId !== recipientId));
    } catch (requestError) {
      handleShareError(requestError);
    } finally {
      setShareAction("");
    }
  }

  async function handleDownload() {
    setError("");
    setIsDownloading(true);
    try {
      const blob = await documentsApi.download(id);
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement("a");
      link.href = url;
      link.download = document.originalFilename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      setError(requestError.message);
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <section className="auth-card document-card" aria-labelledby="document-title">
      <p className="text-primary text-uppercase fw-semibold small mb-2">
        Private document
      </p>
      {isLoading && <p className="text-secondary">Loading document details…</p>}
      {error && (
        <div className="alert alert-danger py-2" role="alert" aria-live="polite">
          {error}
        </div>
      )}
      {document && (
        <>
          {location.state?.notice && (
            <div className="alert alert-success py-2" role="status">
              {location.state.notice}
            </div>
          )}
          <h2 id="document-title" className="mb-3">{document.originalFilename}</h2>
          <p className="text-secondary mb-4">
            This document is private. Access is checked by the server for every request.
          </p>
          <dl className="account-details mb-4">
            <dt>File type</dt>
            <dd>{document.mimeType}</dd>
            <dt>File size</dt>
            <dd>{formatFileSize(document.fileSize)}</dd>
            <dt>Uploaded</dt>
            <dd>{new Date(document.uploadedAt).toLocaleString()}</dd>
            <dt>Access</dt>
            <dd>
              {document.accessLevel === "owner"
                ? "Owner"
                : `${document.accessLevel} access`}
            </dd>
          </dl>
          <div className="d-flex flex-wrap gap-2">
            <a
              className="btn btn-outline-primary flex-fill"
              href={`/api/documents/${encodeURIComponent(id)}/view`}
              target="_blank"
              rel="noopener noreferrer"
            >
              View document
            </a>
            {document.accessLevel !== "view" && (
              <button
                className="btn btn-primary auth-submit flex-fill"
                onClick={handleDownload}
                disabled={isDownloading}
              >
                {isDownloading ? "Preparing download…" : "Download"}
              </button>
            )}
          </div>
          {document.canManageShares && (
            <section className="sharing-section mt-4" aria-labelledby="sharing-title">
              <h3 id="sharing-title" className="h5 mb-3">Sharing access</h3>
              <p className="small text-secondary">
                Share with a registered account. View access does not permit the download endpoint.
              </p>
              {shareError && (
                <div className="alert alert-danger py-2" role="alert" aria-live="polite">
                  {shareError}
                </div>
              )}
              <form className="row g-2 align-items-end mb-3" onSubmit={handleShareSubmit}>
                <div className="col-12 col-md">
                  <label className="form-label" htmlFor="share-email">
                    Recipient email
                  </label>
                  <input
                    className="form-control"
                    id="share-email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    value={shareEmail}
                    onChange={(event) => setShareEmail(event.target.value)}
                    required
                  />
                </div>
                <div className="col-7 col-md-4">
                  <label className="form-label" htmlFor="share-permission">
                    Permission
                  </label>
                  <select
                    className="form-select"
                    id="share-permission"
                    value={sharePermission}
                    onChange={(event) => setSharePermission(event.target.value)}
                  >
                    <option value="view">View</option>
                    <option value="download">Download</option>
                  </select>
                </div>
                <div className="col-5 col-md-auto">
                  <button
                    className="btn btn-primary"
                    type="submit"
                    disabled={Boolean(shareAction)}
                  >
                    {shareAction === "new" ? "Sharing…" : "Share"}
                  </button>
                </div>
              </form>

              {isLoadingShares ? (
                <p className="text-secondary small">Loading access list…</p>
              ) : shares.length === 0 ? (
                <p className="text-secondary small mb-0">No one else has access.</p>
              ) : (
                <ul className="list-group sharing-list">
                  {shares.map((share) => {
                    const selectedPermission =
                      sharePermissions[share.recipientId] || share.permission;
                    const isUpdating = shareAction === `update:${share.recipientId}`;
                    const isRevoking = shareAction === `revoke:${share.recipientId}`;
                    return (
                      <li
                        className="list-group-item d-flex flex-wrap align-items-end gap-2"
                        key={share.recipientId}
                      >
                        <div className="sharing-recipient flex-grow-1">
                          <strong>{share.name}</strong>
                          <div className="small text-secondary">{share.email}</div>
                        </div>
                        <div>
                          <label
                            className="form-label small mb-1"
                            htmlFor={`permission-${share.recipientId}`}
                          >
                            Permission
                          </label>
                          <select
                            className="form-select form-select-sm"
                            id={`permission-${share.recipientId}`}
                            value={selectedPermission}
                            onChange={(event) => setSharePermissions((current) => ({
                              ...current,
                              [share.recipientId]: event.target.value,
                            }))}
                          >
                            <option value="view">View</option>
                            <option value="download">Download</option>
                          </select>
                        </div>
                        <button
                          className="btn btn-sm btn-outline-primary"
                          type="button"
                          disabled={Boolean(shareAction) || selectedPermission === share.permission}
                          onClick={() => handleUpdateShare(share.recipientId)}
                        >
                          {isUpdating ? "Saving…" : "Save"}
                        </button>
                        <button
                          className="btn btn-sm btn-outline-danger"
                          type="button"
                          disabled={Boolean(shareAction)}
                          onClick={() => handleRevokeShare(share.recipientId)}
                        >
                          {isRevoking ? "Revoking…" : "Revoke"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </>
      )}
      <p className="text-center mt-4 mb-0">
        <Link className="auth-link" to="/documents">Back to my documents</Link>
      </p>
    </section>
  );
}
