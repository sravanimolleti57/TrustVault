import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { authApi } from "../api/auth.js";
import PasswordField from "../components/PasswordField.jsx";

export default function RegisterPage() {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      await authApi.register({ name, email, password });
      navigate("/login", {
        replace: true,
        state: { notice: "Your account is ready. Sign in to continue." },
      });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="auth-card" aria-labelledby="register-title">
      <p className="text-primary text-uppercase fw-semibold small mb-2">
        Get started
      </p>
      <h2 id="register-title" className="mb-2">Create your account</h2>
      <p className="text-secondary mb-4">
        Set up your TrustVault sign-in details.
      </p>

      {error && (
        <div className="alert alert-danger py-2" role="alert" aria-live="polite">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="mb-3">
          <label className="form-label" htmlFor="register-name">Full name</label>
          <input
            autoComplete="name"
            className="form-control"
            id="register-name"
            name="name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            required
          />
        </div>
        <div className="mb-3">
          <label className="form-label" htmlFor="register-email">Email address</label>
          <input
            autoComplete="email"
            className="form-control"
            id="register-email"
            name="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            maxLength={254}
            required
          />
        </div>
        <div className="mb-3">
          <label className="form-label" htmlFor="register-password">Password</label>
          <PasswordField
            autoComplete="new-password"
            id="register-password"
            name="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={12}
            maxLength={128}
            required
            describedBy="password-hint"
          />
          <div className="form-text" id="password-hint">
            Use at least 12 characters. Passwords are never returned by the API.
          </div>
        </div>
        <div className="mb-4">
          <label className="form-label" htmlFor="register-confirm-password">
            Confirm password
          </label>
          <PasswordField
            autoComplete="new-password"
            id="register-confirm-password"
            name="confirmPassword"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            minLength={12}
            maxLength={128}
            required
          />
        </div>
        <button className="btn btn-primary auth-submit w-100" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
              Creating account…
            </>
          ) : "Create account"}
        </button>
      </form>

      <p className="text-center text-secondary mt-4 mb-0">
        Already have an account?{" "}
        <Link className="auth-link" to="/login">Sign in</Link>
      </p>
    </section>
  );
}
