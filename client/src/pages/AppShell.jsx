import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { ApiError, authApi } from "../api/auth.js";

const navigation = [
  { to: "/dashboard", label: "Dashboard", icon: "overview", end: true },
  { to: "/documents", label: "My documents", icon: "documents" },
  { to: "/shared", label: "Shared with me", icon: "shared" },
  { to: "/documents/upload", label: "Upload documents", icon: "upload" },
  { to: "/audit", label: "Audit logs", icon: "audit" },
  { to: "/profile", label: "Profile", icon: "profile" },
];

const navigationIcons = {
  overview: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  documents: (
    <>
      <path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2Z" />
      <path d="M14 3.75v4h4M9 12h6M9 15.5h6" />
    </>
  ),
  shared: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.75 19a5.25 5.25 0 0 1 10.5 0M16 5.5a3 3 0 0 1 0 5.75M17 14a4.5 4.5 0 0 1 3.25 4.25" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15V4.5M8 8.5l4-4 4 4" />
      <path d="M5 14.5v4a1.75 1.75 0 0 0 1.75 1.75h10.5A1.75 1.75 0 0 0 19 18.5v-4" />
    </>
  ),
  audit: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.25 2" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="8" r="3.25" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  admin: (
    <>
      <path d="M12 3.5 19 6v5.5c0 4.2-2.85 7.35-7 9-4.15-1.65-7-4.8-7-9V6l7-2.5Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
};

function NavigationIcon({ name }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {navigationIcons[name]}
    </svg>
  );
}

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
  const [searchTerm, setSearchTerm] = useState("");
  const profileMenuRef = useRef(null);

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
    if (profileMenuRef.current) profileMenuRef.current.open = false;
  }, [location.pathname]);

  useEffect(() => {
    if (location.pathname === "/documents") {
      setSearchTerm(new URLSearchParams(location.search).get("search") || "");
    }
  }, [location.pathname, location.search]);

  function handleSearch(event) {
    event.preventDefault();
    const query = searchTerm.trim();
    navigate(query ? `/documents?search=${encodeURIComponent(query)}` : "/documents");
  }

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
        <div className="app-loading-card">
          <span className="brand-mark" aria-hidden="true">TV</span>
          <span className="skeleton-line skeleton-line-wide" aria-hidden="true" />
          <span className="visually-hidden">Checking your secure session…</span>
        </div>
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
    ? [...navigation, { to: "/admin", label: "Admin dashboard", icon: "admin" }]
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
              <span className="sidebar-link-icon">
                <NavigationIcon name={item.icon} />
              </span>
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
            <NavigationIcon name="menu" />
          </button>
          <div className="dashboard-topbar-heading">
            <p className="topbar-eyebrow">TRUSTVAULT WORKSPACE</p>
            <h1>{pageTitle(location.pathname)}</h1>
          </div>
          <div className="topbar-actions">
            <form className="topbar-search" role="search" onSubmit={handleSearch}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <circle cx="10.8" cy="10.8" r="6.3" />
                <path d="m15.4 15.4 4.1 4.1" />
              </svg>
              <input
                aria-label="Search documents"
                placeholder="Search documents"
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
              />
              <button className="visually-hidden" type="submit">Search</button>
            </form>
            <Link className="topbar-activity" to="/audit" aria-label="View security activity">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="M12 3.5 19 6v5.5c0 4.2-2.85 7.35-7 9-4.15-1.65-7-4.8-7-9V6l7-2.5Z" />
                <path d="m9 12 2 2 4-4" />
              </svg>
              <span>Activity</span>
            </Link>
            <details className="profile-menu" ref={profileMenuRef}>
              <summary className="profile-trigger">
                <span className="user-avatar" aria-hidden="true">{initials(user.name)}</span>
                <span className="profile-trigger-copy">
                  <strong>{user.name}</strong>
                  <small>{user.role === "admin" ? "Administrator" : "Account"}</small>
                </span>
                <svg className="profile-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="m7 10 5 5 5-5" />
                </svg>
              </summary>
              <div className="profile-menu-panel">
                <div className="profile-menu-user">
                  <strong>{user.name}</strong>
                  <small>{user.email}</small>
                </div>
                <Link to="/profile">Your profile</Link>
                <button type="button" onClick={handleSignOut} disabled={isSigningOut}>
                  {isSigningOut ? "Signing out…" : "Sign out"}
                </button>
              </div>
            </details>
          </div>
        </header>
        <main className="dashboard-content">
          {error && (
            <div className="alert alert-danger py-2" role="alert">
              {error}
            </div>
          )}
          <div className="route-transition" key={location.pathname}>
            <Outlet context={{ user }} />
          </div>
        </main>
      </div>
    </div>
  );
}
