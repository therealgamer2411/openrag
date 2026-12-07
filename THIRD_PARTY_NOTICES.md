# Third-party notices and license audit

**Audit snapshot:** 7 December 2026  
**Scope:** root npm dependency lockfile and browser libraries referenced by `public/index.html`.

OpenRAG's MIT license applies only to original project code and documentation owned by the stated copyright holders. It does not replace the licenses of third-party packages, browser libraries, or assets.

## Root npm dependency tree

The current `package-lock.json` contains 137 package entries including the root project. Among the 136 dependency entries, the lockfile reports:

| SPDX license metadata | Entries |
|---|---:|
| MIT | 110 |
| BSD-2-Clause | 18 |
| ISC | 5 |
| BSD-3-Clause | 2 |
| Missing SPDX field | 1 |

The entry `xmlhttprequest-ssl@2.1.2` has no license field in the lockfile. This is a metadata gap, not proof that the package is unlicensed. Verify its upstream license text and preserve the relevant notice before making a final legal representation. Do not silently classify it based only on a missing SPDX field.

For a fresh audit, run:

```bash
npm ci
npm ls --all
npm audit --audit-level=high
```

A clean vulnerability audit is not a substitute for a license/provenance audit.

## Browser libraries loaded from CDNs

The dashboard loads these third-party assets at runtime:

| Library | Version referenced | License | Upstream license/source |
|---|---|---|---|
| Socket.IO browser client | 4.8.4 | MIT | https://github.com/socketio/socket.io/blob/4.8.4/LICENSE |
| Lucide icons | 1.88.0 (pinned) | ISC | https://github.com/lucide-icons/lucide/blob/main/LICENSE |
| CodeMirror | 5.65.13 | MIT | https://github.com/codemirror/CodeMirror/blob/5.65.13/LICENSE |

The Lucide CDN reference is pinned to an explicit version rather than `@latest` to reduce unreviewed upstream changes. The dashboard still depends on external CDNs at runtime. Consider vendoring reviewed assets or adding Subresource Integrity (SRI) hashes in a future hardening pass.

## Maintainer release checklist

- [ ] Verify the copyright ownership and authority to license all original project code under MIT.
- [ ] Verify `xmlhttprequest-ssl@2.1.2` upstream license and record its notice.
- [ ] Review transitive dependency licenses and any bundled/copied source or assets.
- [ ] Confirm CDN asset versions and preserve their license notices.
- [ ] Re-run this audit after dependency updates.
- [ ] Keep third-party licenses separate from the project's MIT license.

This file is a practical audit record, not legal advice or a legal opinion.
