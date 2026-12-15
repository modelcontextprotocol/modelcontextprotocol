# SEP-3609: Host Validation for DNS Rebinding Protection in Streamable HTTP

- **Status**: Draft
- **Type**: Standards Track
- **Created**: 2026-09-23
- **Author(s)**: Luc Dao (@daoluc)
- **Sponsor**: Paul Carleton (@pcarleton)
- **PR**: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3609

## Abstract

The Streamable HTTP transport requires servers to validate the `Origin` header
"to prevent DNS rebinding attacks". The header that identifies a rebinding
attack is `Host`, not `Origin`. This SEP changes that requirement to validate
`Host` instead.

## Motivation

Discussion and the full threat model are in
[#3370](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3370).

**`Origin` is the wrong control for DNS rebinding.** In a rebinding attack, a
page on `evil.example` re-resolves to a loopback or private address. Every
request it sends carries `Host: evil.example`, but `Origin` is omitted on the
same-origin `GET` that opens the SSE stream. The SDK advisories that motivated
this requirement
([GHSA-w48q-cv73-mx4w](https://github.com/advisories/GHSA-w48q-cv73-mx4w),
[GHSA-9h52-p55h-vw2f](https://github.com/advisories/GHSA-9h52-p55h-vw2f)) were
fixed by validating `Host`.

**Requiring `Origin` blocks legitimate clients.** A browser-extension MCP
client holding a valid bearer token gets 200 for a request with no `Origin`
header, and 403 for the same request when the browser attaches
`Origin: chrome-extension://<id>`. Operators can only fix this by allowlisting
each client by hand. For Firefox that isn't possible, because
`moz-extension://` origins differ on every install.

**Implementations have already moved.** The conformance scenario
`dns-rebinding-protection` accepts "Host **or** Origin" validation. The Go SDK
validates `Host` on loopback by default and made `Origin` protection opt-in in
v1.6.0.

## Specification

In "Security & Endpoint" of `basic/transports/streamable-http`, replace item 1
with:

1. Servers reachable on a loopback or private-network address **MUST**
   validate the `Host` header to prevent DNS rebinding attacks; other servers
   **SHOULD**. A `Host` is valid if its hostname names the server: a domain
   the server is configured to serve, or an IP literal or loopback name for
   the address the request arrived on.
   - If the `Host` header is missing or invalid, servers **MUST** respond with
     an HTTP 4xx status. The HTTP response body **MAY** comprise a JSON-RPC
     _error response_ that has no `id`.

After item 3, add:

4. Servers **MUST** reject POST requests whose `Content-Type` is not
   `application/json` with an HTTP 4xx status.
5. Servers that do not require, on every request, a credential the browser
   does not attach automatically (such as a bearer token in the
   `Authorization` header) **MUST** validate the `Origin` header if they allow
   cross-origin requests through CORS, and **MUST** reject requests whose
   `Origin` they do not trust.

Items 2 and 3 are unchanged.

## Rationale

`Host` is present on every HTTP/1.1 request, and in a rebinding attack it
always names the attacker's domain. `Origin` validation is a defense against
cross-site request forgery, which is a general HTTP concern rather than one
specific to MCP, as the Go SDK's `docs/rough_edges.md` notes about its
`CrossOriginProtection` option. The spec requires them where MCP servers are
actually exposed: item 5, for servers that allow cross-origin requests without
a non-ambient credential.

**Alternative considered:** keeping the `Origin` requirement and adding scheme
wildcards (`chrome-extension://*`, `moz-extension://*`) to SDK allowlists. The
TypeScript SDK already supports these. They admit extension clients on both
browsers, but every SDK must implement them and every operator must opt in,
web-app clients on `https://` origins remain blocked, and rebinding protection
stays tied to a header that is absent on SSE `GET`s.

## Backward Compatibility

- **Clients:** no change. They already send `application/json` (item 4).
- **Servers:** a server that validates only `Origin` must add `Host`
  validation. It may keep its `Origin` check; it is only required in the case
  item 5 describes.
- **SDKs:** by default, SDKs need to validate `Host` on loopback and
  private-network addresses, and reject non-JSON bodies. They need to keep
  `Origin` validation when they enable CORS for a server without a non-ambient
  credential (item 5); otherwise `Origin` validation should be optional.
- **Conformance:** for the draft protocol version, a new check rejects servers
  that validate only `Origin`. Checks will also be added for the new rules on
  JSON bodies and CORS, so servers that accept non-JSON POST bodies, or that
  allow cross-origin requests without a non-ambient credential and without
  `Origin` validation, will fail them. Results for earlier protocol versions do
  not change.

## Security Implications

- DNS rebinding protection is unchanged or stronger: `Host` is also checked on
  the SSE `GET`, where `Origin` is absent.
- Removing the `Origin` requirement removes an incidental CSRF defense for
  servers that accept ambient credentials such as cookies. Such servers should
  apply standard CSRF defenses, for example `Origin` checks or `SameSite`
  cookies, as they would for any HTTP API.
- An unauthenticated local server without an `Origin` check is protected from
  cross-site requests only while it sends no permissive CORS headers and
  rejects non-JSON POST bodies. A JSON body forces a CORS preflight, which a
  server without CORS headers fails, and a non-JSON body is rejected before it
  reaches a tool. The official SDKs do both by default on the MCP endpoint.
  Items 4 and 5 now require this: non-JSON POST bodies are rejected, and a
  server that allows cross-origin requests without a non-ambient credential
  validates `Origin`.

## Reference Implementation

- **Go SDK** (v1.6.0+): `Host` validation on loopback by default, `Origin`
  opt-in (`mcp/streamable.go`).
- **TypeScript and Python SDKs:** prototype branches that make `Origin`
  validation opt-in while keeping `Host` validation on by default will be
  linked here.
- **Conformance:** the `dns-rebinding-protection` scenario sends an invalid
  `Host` and an invalid `Origin` together, so it does not distinguish the two.
  For the draft protocol version, a check that sends an invalid `Host` with a
  valid localhost `Origin` and expects a 4xx will be added, so that a server
  validating only `Origin` fails it. The conformance PR will be linked here.

## Open Questions

1. **Scope beyond Streamable HTTP.** This change relies on browsers enforcing
   CORS preflight on cross-origin HTTP requests. Browsers do not apply CORS to
   WebSocket, so a cross-site page can open a WebSocket to `localhost` without
   any DNS rebinding, and a `Host` check passes it because the request
   genuinely targets `localhost`. Custom transports that browsers can reach
   this way still need `Origin` validation. Should this SEP state that its
   change applies only to Streamable HTTP, and should the transports overview
   add security guidance for custom transports?

## Acknowledgments

@kurtisvg, @pcarleton, @felixweinberger, @yarolegovich and @JLLeitschuh for
the discussion that led to this SEP.
