import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/auth.js";
import { documentsApi } from "../api/documents.js";

const MAX_FILE_SIZE = 10 * 1024 * 1024;

export default function UploadPage() {
  const navigate = useNavigate();
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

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
          <input
            className="form-control"
            id="document-file"
            name="file"
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            onChange={(event) => setFile(event.target.files?.[0] || null)}
            required
          />
          <div className="form-text">
            Maximum size: 10 MB. File contents are checked by the server.
          </div>
        </div>
        <button className="btn btn-primary auth-submit w-100" disabled={isSubmitting}>
          {isSubmitting ? "Uploading securely…" : "Upload privately"}
        </button>
      </form>

      <p className="text-center mt-4 mb-0">
        <Link className="auth-link" to="/documents">View my documents</Link>
      </p>
    </section>
  );
}
