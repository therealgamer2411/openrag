# Security Policy

## Supported security posture

OpenRAG is experimental software. The current coordinator includes role-token checks, origin allowlisting, basic input bounds, and rate limiting for workload requests. Remote workload execution is disabled: job requests are rejected, browser-side JavaScript/Python execution has been removed, and client-submitted results are not trusted.

The role-token mechanism is a shared-token gate, not a full identity provider. Do not expose the service without TLS, unique strong role tokens, exact allowed origins, and operational monitoring. Do not use this prototype for sensitive workloads, production accounting, or safety-critical tasks.

See [SECURITY_DEPLOYMENT.md](SECURITY_DEPLOYMENT.md) for configuration and remaining limitations.

## Reporting a vulnerability

Please do not publish exploitable vulnerability details in a public issue.

If GitHub private vulnerability reporting is enabled, use the repository's **Security** tab to submit a private report. Otherwise, contact the maintainers through a private GitHub communication channel and include:

- A concise description and potential impact.
- The affected commit, file, component, or version.
- Reproduction steps or a proof of concept that does not expose real user data.
- Suggested mitigation, if known.

Never include live credentials, private user data, or secrets in a report.

## Scope and expectations

Prioritize authentication bypass, remote code execution, worker isolation, task/result integrity, credential exposure, denial of service, cross-origin access, and privacy. The maintainers will assess reports in good faith, but no response or remediation timeline is guaranteed.
