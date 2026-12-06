# Threat tracking

## Current status

The initial scaffold has no registration, session, document, sharing, file, or audit endpoints. Consequently, it does not yet implement document-access security and must not be used to store sensitive files. Security controls and their evidence will be added here when each relevant feature is implemented and tested.

## Scaffold control evidence

| Threat | Attack scenario | Control | Implementation and test | Result |
| --- | --- | --- | --- | --- |
| Framework fingerprinting and missing baseline response headers | A client probes responses for the Express fingerprint or absent browser security headers. | Disable `X-Powered-By` and apply Helmet defaults. | `server/src/app.js`; `GET /api/health`; `server/test/health.test.js` | `npm test` passed on 2026-12-06 (1 test). The test confirms `X-Content-Type-Options: nosniff` and absence of `X-Powered-By`; it does not test document authorization. |

No claim is made that application-level controls can prevent a privileged database administrator from altering stored records.
