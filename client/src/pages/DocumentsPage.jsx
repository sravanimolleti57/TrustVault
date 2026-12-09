import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { documentsApi } from "../api/documents.js";
import DocumentTypeIcon from "../components/DocumentTypeIcon.jsx";

function formatFileSize(size) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DocumentsPage({ view = "owned" }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [documents, setDocuments] = useState([]);
  const [searchInput, setSearchInput] = useState(searchParams.get("search") || "");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    setSearchInput(searchParams.get("search") || "");
  }, [searchParams]);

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
      : document.accessLevel === "owner").filter((document) => {
    const query = searchInput.trim().toLowerCase();
    return !query || `${document.originalFilename} ${document.mimeType}`.toLowerCase().includes(query);
  });
  const isSharedView = view === "shared";

  function handleSearch(event) {
    event.preventDefault();
    const query = searchInput.trim();
    setSearchParams(query ? { search: query } : {});
  }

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

      <form className="library-toolbar" role="search" onSubmit={handleSearch}>
        <label className="library-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <circle cx="10.8" cy="10.8" r="6.3" />
            <path d="m15.4 15.4 4.1 4.1" />
          </svg>
          <input
            aria-label="Filter documents"
            autoComplete="off"
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Filter by file name or type"
            type="search"
            value={searchInput}
          />
        </label>
        <span className="library-count">
          {isLoading
            ? "Loading library"
            : `${visibleDocuments.length} ${visibleDocuments.length === 1 ? "document" : "documents"}`}
        </span>
      </form>

      {isLoading && (
        <div className="document-skeleton-list" role="status">
          <span className="visually-hidden">Loading your documents…</span>
          {[0, 1, 2].map((row) => (
            <div className="document-skeleton-row" aria-hidden="true" key={row}>
              <span className="skeleton-line skeleton-line-wide" />
              <span className="skeleton-line skeleton-line-short" />
            </div>
          ))}
        </div>
      )}
      {error && (
        <div className="alert alert-danger py-2" role="alert" aria-live="polite">
          {error}
        </div>
      )}
      {!isLoading && !error && visibleDocuments.length === 0 && (
        <div className="document-empty">
          <span className="empty-state-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2Z" />
              <path d="M14 3.75v4h4M9 12h6M9 15.5h6" />
            </svg>
          </span>
          <strong>
            {searchInput.trim()
              ? "No documents match this search."
              : isSharedView
                ? "Nothing has been shared with you yet."
                : "Your library is ready."}
          </strong>
          <p className="text-secondary mb-0">
            {searchInput.trim()
              ? "Try a different file name or type."
              : isSharedView
                ? "Newly shared documents will appear here."
                : "Upload a file to start your private library."}
          </p>
          {searchInput.trim() ? (
            <button
              className="btn btn-outline-primary mt-3"
              onClick={() => {
                setSearchInput("");
                setSearchParams({});
              }}
              type="button"
            >
              Clear search
            </button>
          ) : !isSharedView && (
            <Link className="btn btn-primary mt-3" to="/documents/upload">
              Upload your first document
            </Link>
          )}
        </div>
      )}
      {visibleDocuments.length > 0 && (
        <ul className="list-group document-list">
          {visibleDocuments.map((document) => (
            <li
              className="list-group-item d-flex flex-wrap align-items-center justify-content-between gap-3"
              key={document.id}
            >
              <div className="document-row-main">
                <DocumentTypeIcon mimeType={document.mimeType} />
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
