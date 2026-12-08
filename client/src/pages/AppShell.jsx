import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { ApiError, authApi } from "../api/auth.js";

const navigation = [
  { to: "/dashboard", label: "Overview", icon: "OV", end: true },
  { to: "/documents", label: "My documents", icon: "MY" },
  { to: "/shared", label: "Shared with me", icon: "SH" },
  { to: "/documents/upload", label: "Upload document", icon: "UP" },
  { to: "/audit", label: "Audit logs", icon: "AU" },
  { to: "/profile", label: "Profile", icon: "PR" },
];

function pageTitle(pathname) {
  if (pathname.startsWith("/documents/") && pathname.endsWith("/share")) {
    return "Share document";
  }
  if (pathname.startsWith("/documents/") && pathname.endsWith("/permissions")) {
    return "Manage permissions";
  }
  if (pathname === "/documents/upload") return "Upload document";
  if (pathname.startsWith("/documents/")) return "Document details";
  if (pathname === "/documents") return "My documents";
  if (pathname === "/shared") return "Shared with me";
  if (pathname === "/audit") return "Audit logs";
  if (pathname === "/profile" || pathname === "/account") return "Profile";
  if (pathname === "/admin") return "Admin dashboard";
  return "Dashboard";
}

function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

export default function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser] = useState(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isNavigationOpen, setIsNavigationOpen] = useState(false);

  useEffect(() => {
    let active = true;
    authApi.me()
      .then(({ user: currentUser }) => {
        if (active) setUser(currentUser);
      })
      .catch((requestError) => {
        if (!active) return;
        if (requestError instanceof ApiError && requestError.status === 401) {
          navigate("/login", { replace: true });
          return;
        }
        setError(requestError.message);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [navigate]);

  useEffect(() => {
    setIsNavigationOpen(false);
  }, [location.pathname]);

  async function handleSignOut() {
    setError("");
    setIsSigningOut(true);
    try {
      await authApi.logout();
      navigate("/login", {
        replace: true,
        state: { notice: "You have been signed out." },
      });
    } catch (requestError) {
      setError(requestError.message);
      setIsSigningOut(false);
    }
  }

  if (isLoading) {
    return (
      <main className="app-loading" role="status">
        <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
        Checking your secure session…
      </main>
    );
  }
  if (!user) {
    return (
      <main className="app-loading">
        <div className="alert alert-danger" role="alert">
          {error || "Your session could not be verified."}
        </div>
        <Link className="btn btn-primary" to="/login">Return to sign in</Link>
      </main>
    );
  }

  const links = user.role === "admin"
    ? [...navigation, { to: "/admin", label: "Admin dashboard", icon: "AD" }]
    : navigation;

  return (
    <div className="dashboard-layout">
      {isNavigationOpen && (
        <button
          className="sidebar-backdrop"
          type="button"
          aria-label="Close navigation"
          onClick={() => setIsNavigationOpen(false)}
        />
      )}
      <aside className={`dashboard-sidebar${isNavigationOpen ? " is-open" : ""}`}>
        <Link className="sidebar-brand" to="/dashboard">
          <span className="brand-mark" aria-hidden="true">TV</span>
          <span>
            <strong>TrustVault</strong>
            <small>PRIVATE DOCUMENTS</small>
          </span>
        </Link>
        <div className="sidebar-section-label">Workspace</div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {links.map((item) => (
            <NavLink
              className={({ isActive }) =>
                `sidebar-link${isActive ? " is-active" : ""}`
              }
              end={item.end}
              key={item.to}
              to={item.to}
              onClick={() => setIsNavigationOpen(false)}
            >
              <span className="sidebar-link-icon" aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-user">
            <span className="user-avatar" aria-hidden="true">{initials(user.name)}</span>
            <span className="sidebar-user-copy">
              <strong>{user.name}</strong>
              <small>{user.role === "admin" ? "Administrator" : user.email}</small>
            </span>
          </div>
          <button
            className="sidebar-signout"
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut}
          >
            {isSigningOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>

      <div className="dashboard-main">
        <header className="dashboard-topbar">
          <button
            className="mobile-menu-button"
            type="button"
            aria-label="Open navigation"
            aria-expanded={isNavigationOpen}
            onClick={() => setIsNavigationOpen(true)}
          >
            <span aria-hidden="true">☰</span>
          </button>
          <div>
            <p className="topbar-eyebrow">TRUSTVAULT WORKSPACE</p>
            <h1>{pageTitle(location.pathname)}</h1>
          </div>
          <div className="topbar-profile">
            <span className="topbar-greeting">Signed in as</span>
            <strong>{user.name}</strong>
          </div>
        </header>
        <main className="dashboard-content">
          {error && (
            <div className="alert alert-danger py-2" role="alert">
              {error}
            </div>
          )}
          <Outlet context={{ user }} />
        </main>
      </div>
    </div>
  );
}
