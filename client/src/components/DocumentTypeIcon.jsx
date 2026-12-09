export default function DocumentTypeIcon({ mimeType = "" }) {
  const isPdf = mimeType === "application/pdf";
  const isImage = mimeType.startsWith("image/");
  const label = isPdf ? "PDF" : isImage ? "IMG" : "FILE";
  const typeClass = isPdf ? "is-pdf" : isImage ? "is-image" : "is-generic";

  return (
    <span
      aria-label={`${label} file`}
      className={`document-type-icon ${typeClass}`}
      role="img"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2Z" />
        <path d="M14 3.75v4h4M9 12h6M9 15h6" />
      </svg>
      <small>{label}</small>
    </span>
  );
}
