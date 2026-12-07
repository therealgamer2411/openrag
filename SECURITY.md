# Security Policy

## Project status

OpenRAG is experimental software and is not currently recommended for production deployment or for executing untrusted workloads. The current root application has no authentication/authorization layer for its Socket.IO node/job event handlers, permits broad cross-origin access, and executes received JavaScript in the browser using `new Function()` (the Python path uses Pyodide). The JavaScript path is not an isolated sandbox. Treat any coordinator as fully trusted and do not connect to an untrusted coordinator or send sensitive data.

## Reporting a vulnerability

Please do not publish exploitable vulnerability details in a public issue.

If GitHub private vulnerability reporting is enabled for this repository, use the repository's **Security** tab to submit a private report. Otherwise, contact the maintainers through a private GitHub communication channel and include:

- A concise description of the issue and its potential impact.
- The affected commit, file, component, or version.
- Reproduction steps or a proof of concept that does not expose real user data.
- Any suggested mitigation, if known.

Do not include live credentials, private user data, or secrets in the report.

## Scope and expectations

Please prioritize issues involving authentication, remote code execution, worker isolation, task/result integrity, credential exposure, denial of service, and privacy.

The maintainers will assess reports in good faith, but no response or remediation timeline is guaranteed.
