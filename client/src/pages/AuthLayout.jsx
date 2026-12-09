import { Link, Outlet, useLocation } from "react-router-dom";

export default function AuthLayout() {
  const location = useLocation();

  return (
    <div className="auth-layout">
      <aside className="auth-brand d-none d-lg-flex">
        <div className="auth-atmosphere" aria-hidden="true">
          <span className="auth-orbit auth-orbit-one" />
          <span className="auth-orbit auth-orbit-two" />
          <svg className="auth-shield" viewBox="0 0 120 140" fill="none">
            <path d="M60 7 106 23v37c0 32-19 56-46 72C33 116 14 92 14 60V23L60 7Z" />
            <path d="m42 68 12 12 26-28" />
          </svg>
          <span className="auth-spark auth-spark-one" />
          <span className="auth-spark auth-spark-two" />
        </div>
        <Link className="brand-link" to="/login" aria-label="TrustVault home">
          <span className="brand-mark" aria-hidden="true">TV</span>
          <span>TrustVault</span>
        </Link>
        <div className="brand-copy">
          <span className="brand-eyebrow">YOUR FILES, YOUR TRUST</span>
          <h1>Important things deserve care.</h1>
          <p>
            A thoughtful place to keep the documents that matter and share them
            with intention.
          </p>
        </div>
        <span className="brand-footer">SnovaSys Hackathon</span>
      </aside>
      <main className="auth-main">
        <Link className="mobile-brand d-lg-none" to="/login" aria-label="TrustVault home">
          <span className="brand-mark" aria-hidden="true">TV</span>
          <span className="mobile-brand-copy">
            <strong>TrustVault</strong>
            <small>Private document workspace</small>
          </span>
        </Link>
        <div className="route-transition" key={location.pathname}>
          <Outlet />
        </div>
        <p className="auth-footer mb-0">TrustVault · SnovaSys Hackathon</p>
      </main>
    </div>
  );
}
