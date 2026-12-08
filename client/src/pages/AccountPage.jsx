import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, authApi } from "../api/auth.js";

export default function AccountPage() {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    authApi.me()
      .then(({ user: currentUser }) => {
        if (active) {
          setUser(currentUser);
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

  async function handleLogout() {
    setError("");
    setIsLoggingOut(true);
    try {
      await authApi.logout();
      navigate("/login", {
        replace: true,
        state: { notice: "You have been signed out." },
      });
    } catch (requestError) {
      setError(requestError.message);
      setIsLoggingOut(false);
    }
  }

  return (
    <section className="auth-card" aria-labelledby="account-title">
      <p className="text-primary text-uppercase fw-semibold small mb-2">
        Account
      </p>
      <h2 id="account-title" className="mb-2">Your TrustVault profile</h2>
      {isLoading && <p className="text-secondary mb-0">Loading your account…</p>}
      {error && (
        <div className="alert alert-danger py-2" role="alert" aria-live="polite">
          {error}
        </div>
      )}
      {user && (
        <>
          <p className="text-secondary mb-4">
            You are signed in with your TrustVault account.
          </p>
          <dl className="account-details mb-4">
            <dt>Name</dt>
            <dd>{user.name}</dd>
            <dt>Email</dt>
            <dd>{user.email}</dd>
            <dt>Role</dt>
            <dd className="text-capitalize">{user.role}</dd>
          </dl>
          <div className="d-grid gap-2 mb-3">
            <button
              className="btn btn-primary"
              onClick={() => navigate("/documents")}
            >
              My documents
            </button>
            <button
              className="btn btn-outline-primary"
              onClick={() => navigate("/documents/upload")}
            >
              Upload a document
            </button>
            <button
              className="btn btn-outline-secondary"
              onClick={() => navigate("/audit")}
            >
              View audit trail
            </button>
          </div>
          <button
            className="btn btn-outline-secondary w-100"
            onClick={handleLogout}
            disabled={isLoggingOut}
          >
            {isLoggingOut ? "Signing out…" : "Sign out"}
          </button>
        </>
      )}
    </section>
  );
}
