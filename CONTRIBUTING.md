# Contributing to OpenRAG Grid

Thank you for your interest in contributing.

## Before opening a pull request

1. Check existing issues and pull requests for related work.
2. Describe the problem and the proposed change.
3. Keep changes focused and explain any architectural or security impact.
4. Do not include credentials, private keys, personal data, production data, or generated build artifacts.
5. Identify any third-party code, assets, packages, or copied examples introduced by your change, including their source and license.

## Development expectations

- Prefer small, reviewable pull requests.
- Document behavior and known limitations.
- Add or update tests when changing behavior. Do not describe a change as tested unless the relevant tests were actually run.
- Avoid introducing arbitrary remote-code execution or shell execution paths.
- Treat worker input and worker output as untrusted.
- Do not claim exactly-once execution, durable processing, secure isolation, or decentralized consensus unless those properties are implemented and tested.

## Pull request checklist

- [ ] The change has a clear purpose and scope.
- [ ] Relevant tests were run, or the reason they could not be run is stated.
- [ ] Documentation reflects the actual implementation.
- [ ] No secrets or sensitive data are included.
- [ ] Third-party components and their licenses are identified.
- [ ] Security, privacy, resource usage, and failure behavior were considered.

## License

By submitting a contribution, you agree that your contribution is provided under the repository's MIT License, unless a different written arrangement is agreed with the maintainers. You retain copyright in your contribution while granting the rights described by that license.
