import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { apiUrl } from "../api/baseUrl.js";
import { documentsApi } from "../api/documents.js";
import DocumentTypeIcon from "../components/DocumentTypeIcon.jsx";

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
  useEffect(() => {
    let active = true;
    setDocument(null);
    setError("");
    setIsLoading(true);
    documentsApi.get(id)
      .then(({ document: currentDocument }) => {
        if (!active) {
          return;
        }
        setDocument(currentDocument);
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
        }
      });

    return () => {
      active = false;
    };
  }, [id, navigate]);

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
          <div className="document-details-heading">
            <DocumentTypeIcon mimeType={document.mimeType} />
            <h2 id="document-title" className="mb-3">{document.originalFilename}</h2>
          </div>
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
              href={apiUrl(`/api/documents/${encodeURIComponent(id)}/view`)}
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
            <div className="document-management-actions mt-4">
              <Link
                className="btn btn-primary"
                to={`/documents/${encodeURIComponent(id)}/share`}
              >
                Share document
              </Link>
              <Link
                className="btn btn-outline-primary"
                to={`/documents/${encodeURIComponent(id)}/permissions`}
              >
                Manage permissions
              </Link>
            </div>
          )}
        </>
      )}
      <p className="text-center mt-4 mb-0">
        <Link className="auth-link" to="/documents">Back to my documents</Link>
      </p>
    </section>
  );
}
