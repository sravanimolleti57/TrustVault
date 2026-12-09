import { Link, Outlet, useLocation } from "react-router-dom";

export default function AuthLayout() {
  const location = useLocation();

  return (
    <div className="auth-layout">
      <aside className="auth-brand d-none d-lg-flex">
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
          <span>TrustVault</span>
        </Link>
        <div className="route-transition" key={location.pathname}>
          <Outlet />
        </div>
        <p className="auth-footer mb-0">TrustVault · SnovaSys Hackathon</p>
      </main>
    </div>
  );
}
