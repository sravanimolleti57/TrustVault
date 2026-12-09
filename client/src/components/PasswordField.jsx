import { useState } from "react";

export default function PasswordField({
  id,
  name,
  value,
  onChange,
  autoComplete,
  minLength,
  maxLength,
  required = false,
  describedBy,
}) {
  const [isVisible, setIsVisible] = useState(false);

  return (
    <div className="password-field">
      <input
        aria-describedby={describedBy}
        autoComplete={autoComplete}
        className="form-control password-input"
        id={id}
        maxLength={maxLength}
        minLength={minLength}
        name={name}
        onChange={onChange}
        required={required}
        type={isVisible ? "text" : "password"}
        value={value}
      />
      <button
        aria-controls={id}
        aria-label={isVisible ? "Hide password" : "Show password"}
        aria-pressed={isVisible}
        className="password-toggle"
        onClick={() => setIsVisible((visible) => !visible)}
        type="button"
      >
        {isVisible ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" />
            <path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c5.4 0 9 5.3 9 7a8.6 8.6 0 0 1-2.2 3.4M6.2 6.2C3.9 7.7 3 10.3 3 12c0 1.7 3.6 7 9 7 1.1 0 2.1-.2 3-.6" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M3 12s3.2-7 9-7 9 7 9 7-3.2 7-9 7-9-7-9-7Z" />
            <circle cx="12" cy="12" r="2.5" />
          </svg>
        )}
      </button>
    </div>
  );
}
