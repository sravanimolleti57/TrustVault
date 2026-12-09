import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, authApi } from "../api/auth.js";
import { documentsApi } from "../api/documents.js";
import DocumentTypeIcon from "../components/DocumentTypeIcon.jsx";

export default function ShareDocumentPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [document, setDocument] = useState(null);
  const [canManageShares, setCanManageShares] = useState(false);
  const [email, setEmail] = useState("");
  const [permission, setPermission] = useState("view");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([authApi.me(), documentsApi.shares(id)])
      .then(async ([{ user }]) => {
        const currentDocument = user.role === "admin"
          ? null
          : (await documentsApi.get(id)).document;
        if (active) {
          setDocument(currentDocument);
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

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      await documentsApi.share(id, { email, permission });
      navigate(`/documents/${encodeURIComponent(id)}/permissions`, {
        replace: true,
        state: { notice: "Document access was saved." },
      });
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        navigate("/login", { replace: true });
        return;
      }
      setError(requestError.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="workspace-card form-card" aria-labelledby="share-title">
      <p className="section-eyebrow">ACCESS CONTROL</p>
      <h2 id="share-title">Share a document</h2>
      {isLoading && <p className="text-secondary" role="status">Loading document…</p>}
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {canManageShares && (
        <>
          <div className="document-context">
            <DocumentTypeIcon mimeType={document?.mimeType} />
            <span>
              <strong>{document?.originalFilename || "Document access"}</strong>
              <small>
                {document
                  ? `${document.mimeType} · ${Math.max(1, Math.round(document.fileSize / 1024))} KB`
                  : `Document ID ${id}`}
              </small>
            </span>
          </div>
          <p className="text-secondary">
            Give an existing TrustVault user access. The server verifies permission on every request.
          </p>
          <form onSubmit={handleSubmit}>
            <div className="mb-3">
              <label className="form-label" htmlFor="share-recipient">
                Recipient email
              </label>
              <input
                className="form-control"
                id="share-recipient"
                type="email"
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
            <div className="mb-4">
              <label className="form-label" htmlFor="share-permission">
                Permission
              </label>
              <select
                className="form-select"
                id="share-permission"
                value={permission}
                onChange={(event) => setPermission(event.target.value)}
              >
                <option value="view">View only — can view, cannot download</option>
                <option value="download">Download — can view and download</option>
              </select>
              <div className="form-text">
                Permission changes take effect immediately after saving.
              </div>
            </div>
            <div className="d-flex flex-wrap gap-2">
              <button className="btn btn-primary" type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Saving access…" : "Share document"}
              </button>
              <Link
                className="btn btn-outline-secondary"
                to={document ? `/documents/${encodeURIComponent(id)}` : "/admin"}
              >
                Cancel
              </Link>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
