import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { authApi } from "../api/auth.js";
import PasswordField from "../components/PasswordField.jsx";

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      await authApi.login({ email, password });
      navigate("/dashboard", { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="auth-card" aria-labelledby="login-title">
      <p className="text-primary text-uppercase fw-semibold small mb-2">
        Welcome back
      </p>
      <h2 id="login-title" className="mb-2">Sign in to TrustVault</h2>
      <p className="text-secondary mb-4">
        Use your account email and password to continue.
      </p>

      {location.state?.notice && (
        <div className="alert alert-success py-2" role="status">
          {location.state.notice}
        </div>
      )}
      {error && (
        <div className="alert alert-danger py-2" role="alert" aria-live="polite">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="mb-3">
          <label className="form-label" htmlFor="login-email">Email address</label>
          <input
            autoComplete="username"
            className="form-control"
            id="login-email"
            name="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            maxLength={254}
            required
          />
        </div>
        <div className="mb-4">
          <label className="form-label" htmlFor="login-password">Password</label>
          <PasswordField
            autoComplete="current-password"
            id="login-password"
            name="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={12}
            maxLength={128}
            required
          />
        </div>
        <button className="btn btn-primary auth-submit w-100" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
              Signing in…
            </>
          ) : "Sign in"}
        </button>
      </form>

      <p className="text-center text-secondary mt-4 mb-0">
        New to TrustVault?{" "}
        <Link className="auth-link" to="/register">Create an account</Link>
      </p>
    </section>
  );
}
