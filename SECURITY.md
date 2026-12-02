# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through
GitHub security advisories of this repository or by email to info@akrodyn.com. Include steps to
reproduce and the affected version. Never include a real Wise API token, account number or
statement in a report.

## Scope

In scope: anything that lets this server perform an action that its configured policy should
prevent, for example reaching an endpoint of a disabled or denied scope, bypassing the profile or
recipient allowlists or the amount caps, executing a money-moving operation without a valid,
matching, unexpired, unused confirmation token, leaking the API token or full bank account
numbers, or making the server send requests to a host other than the Wise API.

Out of scope: behaviour of the Wise API itself, MCP clients, or a compromised local machine
(anyone who can change the server's environment already controls its permissions).

## Recommendations

- Prefer a **Read only** Wise token unless you need writes.
- Keep the drafts-only defaults unless you really want the assistant to pay.
- Set `WISE_ALLOWED_PROFILE_IDS`, and caps/recipient allowlists if you enable money-moving scopes.
- Review the audit log periodically and rotate your token if it may have leaked.
