# Port map: Ultima Panel

1 of 43 units have a Rust port; no original changed since it was recorded.

## Ports

| Unit | Crate | In Rust | Kept in the original | Cases | Last diff | Original |
| --- | --- | --- | --- | ---: | ---: | --- |
| `src/security/application-auth.ts` | `rust/verify-application-request-rs` | `verifyApplicationRequest` | - | 236 | 236/236 | unchanged |

## Not ported yet

In the order `analyze` suggests.

| Unit | Lines | Exports | Readiness |
| --- | ---: | ---: | ---: |
| `src/app/api/cron/prune-audit-logs/` | 66 | 1 | 88 |
| `src/app/api/auth/[...path]/` | 149 | 5 | 73 |
| `src/app/api/v1/projects/[projectId]/products/[productSlug]/validate/` | 46 | 3 | 88 |
| `src/app/api/v1/projects/[projectId]/applications/[applicationSlug]/heartbeat/` | 20 | 3 | 93 |
| `src/app/api/v1/projects/[projectId]/applications/[applicationSlug]/validate/` | 20 | 3 | 93 |
| `src/app/api/v1/projects/[projectId]/products/[productSlug]/heartbeat/` | 20 | 3 | 93 |
| `src/app/api/v1/projects/[projectId]/validate/` | 21 | 3 | 93 |
| `src/app/api/health/` | 26 | 1 | 90 |
| `public/` | 60 | 0 | 96 |
| `src/app/admin/settings/` | 114 | 0 | 88 |
| `src/app/admin/products/` | 222 | 0 | 86 |
| `src/app/auth/` | 46 | 0 | 94 |
| `src/app/offline/` | 20 | 0 | 100 |
| `src/proxy.ts` | 127 | 0 | 77 |
| `src/app/admin/profile/` | 30 | 0 | 95 |
| `src/app/admin/resellers/` | 185 | 0 | 82 |
| `src/app/admin/sdk/` | 146 | 0 | 82 |
| `src/app/admin/team/` | 250 | 0 | 82 |
| `src/app/auth/forgot-password/` | 5 | 0 | 100 |
| `src/app/admin/analytics/` | 33 | 0 | 92 |
| `src/app/admin/audit/` | 176 | 0 | 77 |
| `src/app/admin/security/` | 213 | 0 | 81 |
| `src/app/api/v1/projects/[projectId]/applications/[applicationSlug]/connect/` | 13 | 3 | 95 |
| `src/app/api/v1/projects/[projectId]/connect/` | 13 | 3 | 95 |
| `src/app/api/v1/projects/[projectId]/products/[productSlug]/connect/` | 13 | 3 | 95 |
| `src/app/api/v1/validate/` | 15 | 3 | 95 |
| `src/app/admin/users/` | 4 | 0 | 96 |
| `src/app/auth/two-factor/` | 24 | 0 | 90 |
| `src/app/dashboard/` | 4 | 0 | 96 |
| `src/app/` | 474 | 0 | 74 |
| `src/app/auth/verify-email/` | 10 | 0 | 92 |
| `src/app/admin/licenses/` | 360 | 0 | 70 |
| `src/app/auth/[path]/` | 8 | 0 | 90 |
| `src/lib/auth/` | 42 | 0 | 78 |
| `src/components/ui/` | 324 | 0 | 65 |
| `src/app/admin/` | 610 | 0 | 67 |
| `src/lib/db/` | 395 | 1 | 51 |
| `src/components/admin/analytics/` | 916 | 0 | 61 |
| `src/components/` | 957 | 0 | 24 |
| `src/actions/` | 1772 | 26 | 18 |
| `src/lib/` | 3752 | 0 | 0 |
| `src/components/admin/` | 2881 | 0 | 0 |

Regenerate with `rust-anything map --write`. Commit this file: when the original changes upstream, the next map marks every port whose recording it outdated.
