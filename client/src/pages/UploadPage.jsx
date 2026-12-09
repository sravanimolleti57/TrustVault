import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { documentsApi } from "../api/documents.js";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SUPPORTED_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const SUPPORTED_EXTENSION = /\.(pdf|png|jpe?g)$/i;

function formatFileSize(size) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function UploadPage() {
  const navigate = useNavigate();
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  function selectFile(selectedFile) {
    setError("");
    if (!selectedFile) {
      setFile(null);
      return;
    }
    if (selectedFile.size > MAX_FILE_SIZE) {
      setFile(null);
      setError("The file must be 10 MB or smaller.");
      return;
    }
    if (!SUPPORTED_TYPES.has(selectedFile.type) && !SUPPORTED_EXTENSION.test(selectedFile.name)) {
      setFile(null);
      setError("Choose a PDF, PNG, or JPEG document.");
      return;
    }
    setFile(selectedFile);
  }

  function handleDrop(event) {
    event.preventDefault();
    setIsDragging(false);
    if (isSubmitting) return;
    const droppedFiles = [...event.dataTransfer.files];
    if (droppedFiles.length > 1) {
      setFile(null);
      setError("Upload one document at a time.");
      return;
    }
    selectFile(droppedFiles[0] || null);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (!file) {
      setError("Choose a document to upload.");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError("The file must be 10 MB or smaller.");
      return;
    }

    setIsSubmitting(true);
    try {
      const { document } = await documentsApi.upload(file);
      navigate(`/documents/${encodeURIComponent(document.id)}`, {
        replace: true,
        state: { notice: "Your document was uploaded privately." },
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
    <section className="auth-card document-card" aria-labelledby="upload-title">
      <p className="text-primary text-uppercase fw-semibold small mb-2">
        Private storage
      </p>
      <h2 id="upload-title" className="mb-2">Upload a document</h2>
      <p className="text-secondary mb-4">
        Files are private to your account and are never given a public link.
        PDF, PNG, and JPEG files up to 10 MB are supported.
      </p>

      {error && (
        <div className="alert alert-danger py-2" role="alert" aria-live="polite">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="mb-4">
          <label className="form-label" htmlFor="document-file">Choose a file</label>
          <div
            className={`upload-dropzone${isDragging ? " is-dragging" : ""}${file ? " has-file" : ""}`}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!isSubmitting) setIsDragging(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              if (!event.currentTarget.contains(event.relatedTarget)) setIsDragging(false);
            }}
            onDrop={handleDrop}
          >
            <input
              aria-describedby="upload-guidance upload-file-status"
              className="upload-file-input"
              id="document-file"
              name="file"
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              onChange={(event) => selectFile(event.target.files?.[0] || null)}
              disabled={isSubmitting}
              required
            />
            <label className="upload-dropzone-label" htmlFor="document-file">
              <span className="upload-dropzone-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 15V4.5M8 8.5l4-4 4 4" />
                  <path d="M5 14.5v4a1.75 1.75 0 0 0 1.75 1.75h10.5A1.75 1.75 0 0 0 19 18.5v-4" />
                </svg>
              </span>
              <strong>{isDragging ? "Drop your file to add it" : "Drag and drop your document"}</strong>
              <span>or <span className="upload-browse">browse files</span></span>
              <small>PDF, PNG, or JPEG · up to 10 MB</small>
            </label>
          </div>
          <p className="upload-file-status" id="upload-file-status" role="status">
            {file ? `${file.name} · ${formatFileSize(file.size)}` : "No file selected"}
          </p>
          <div className="form-text" id="upload-guidance">
            Maximum size: 10 MB. File contents are checked by the server.
          </div>
        </div>
        {isSubmitting && (
          <div className="upload-progress" role="status" aria-live="polite">
            <span className="visually-hidden">Uploading securely. Progress is indeterminate.</span>
            <div className="upload-progress-track" aria-hidden="true">
              <span />
            </div>
            <small>Uploading securely…</small>
          </div>
        )}
        <button className="btn btn-primary auth-submit w-100" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
              Uploading securely…
            </>
          ) : "Upload privately"}
        </button>
      </form>

      <p className="text-center mt-4 mb-0">
        <Link className="auth-link" to="/documents">View my documents</Link>
      </p>
    </section>
  );
}
