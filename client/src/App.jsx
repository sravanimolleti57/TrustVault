export default function App() {
  return (
    <main className="container min-vh-100 d-flex align-items-center py-5">
      <section className="mx-auto w-100 trustvault-card">
        <p className="text-uppercase small fw-semibold text-primary mb-2">
          SnovaSys Hackathon
        </p>
        <h1 className="display-5 fw-bold mb-3">TrustVault</h1>
        <p className="lead text-secondary mb-4">
          A space for sharing important documents with the people you trust.
        </p>
        <div className="alert alert-info mb-0" role="status">
          Project scaffold is ready. Authentication and document features are
          not implemented yet.
        </div>
      </section>
    </main>
  );
}
