# Security Policy

`mcp-stage` sits between AI agents and real tools (databases, code hosts, messaging systems). We take security seriously.

## Security Model

- The Web Review UI binds strictly to `127.0.0.1`. It is not intended to be exposed to the public internet.
- All tool arguments and outputs rendered in the Web UI are HTML-escaped to prevent XSS via untrusted tool payloads or prompt injections.
- Proxy mode never stores upstream secret environment variables in `state.json`. Only the command and arguments are recorded; environment variables are inherited at commit time.
- Unknown tools default to **staged** rather than executed automatically.

## Reporting a Vulnerability

If you find a security vulnerability (for example, classifier bypass, command injection on Windows/POSIX spawning, XSS in the Web UI, or lock/state corruption):

1. **Do not** open a public GitHub issue with exploit details.
2. Use GitHub's private vulnerability reporting (Security tab -> Report a vulnerability) or email the maintainers directly.
3. Include minimal reproduction steps, OS, Node.js version, and expected vs. actual behavior.

We aim to acknowledge reports within 48 hours and ship a fix as quickly as possible.
