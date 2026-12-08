import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { documentsApi } from "../api/documents.js";

function formatFileSize(size) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DocumentsPage({ view = "owned" }) {
  const navigate = useNavigate();
  const [documents, setDocuments] = useState([]);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    documentsApi.list()
      .then(({ documents: userDocuments }) => {
        if (active) {
          setDocuments(userDocuments);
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
        }
      });

    return () => {
      active = false;
    };
  }, [navigate]);

  const visibleDocuments = documents.filter((document) =>
    view === "shared"
      ? document.accessLevel !== "owner"
      : document.accessLevel === "owner");
  const isSharedView = view === "shared";

  return (
    <section className="auth-card document-card" aria-labelledby="documents-title">
      <p className="text-primary text-uppercase fw-semibold small mb-2">
        {isSharedView ? "Documents shared with you" : "Your private library"}
      </p>
      <div className="d-flex flex-wrap align-items-start justify-content-between gap-3 mb-4">
        <div>
          <h2 id="documents-title" className="mb-2">
            {isSharedView ? "Shared with me" : "My documents"}
          </h2>
          <p className="text-secondary mb-0">
            {isSharedView
              ? "Documents other people have shared with your account."
              : "Your private uploads and their current sharing status."}
          </p>
        </div>
        {!isSharedView && (
          <Link className="btn btn-primary" to="/documents/upload">Upload document</Link>
        )}
      </div>

      {isLoading && <p className="text-secondary">Loading your documents…</p>}
      {error && (
        <div className="alert alert-danger py-2" role="alert" aria-live="polite">
          {error}
        </div>
      )}
      {!isLoading && !error && visibleDocuments.length === 0 && (
        <div className="document-empty">
          <p className="mb-2">
            {isSharedView ? "Nothing has been shared with you yet." : "No documents yet."}
          </p>
          <p className="text-secondary mb-0">
            {isSharedView
              ? "Newly shared documents will appear here."
              : "Upload a file to start your private library."}
          </p>
        </div>
      )}
      {visibleDocuments.length > 0 && (
        <ul className="list-group document-list">
          {visibleDocuments.map((document) => (
            <li
              className="list-group-item d-flex flex-wrap align-items-center justify-content-between gap-3"
              key={document.id}
            >
              <div className="min-w-0">
                <Link
                  className="document-name"
                  to={`/documents/${encodeURIComponent(document.id)}`}
                >
                  {document.originalFilename}
                </Link>
                <div className="small text-secondary mt-1">
                  {document.mimeType} · {formatFileSize(document.fileSize)} ·{" "}
                  {new Date(document.uploadedAt).toLocaleDateString()}
                </div>
              </div>
              <span className="badge text-bg-light border">
                {document.accessLevel === "owner"
                  ? "Owner"
                  : document.accessLevel === "view"
                    ? "View only"
                    : "Can download"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-center mt-4 mb-0">
        <Link className="auth-link" to="/dashboard">Back to overview</Link>
      </p>
    </section>
  );
}
