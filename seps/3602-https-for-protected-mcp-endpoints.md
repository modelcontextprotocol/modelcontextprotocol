# SEP-3602: Require HTTPS for Protected MCP Server Endpoints

- **Type**: Standards Track
- **Created**: 2026-11-29
- **Author(s)**: Den Delimarsky (@localden), Nate Barbettini (@nbarbettini)
- **Sponsor**: None
- **PR**: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3602

## Abstract

This SEP makes it explicit that the HTTPS requirement in [OAuth 2.1 Section 1.5](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-1.5) covers a protected MCP server's MCP endpoint and its Protected Resource Metadata URLs, with no loopback exception. It also requires implementations to follow [BCP 195](https://www.rfc-editor.org/info/bcp195) for TLS. The specification refers to these documents instead of restating them. The use of loopback `http` for development and testing stays as it is.

## Motivation

Implementations must already follow OAuth 2.1 Section 1.5, which requires `https` for URLs exposed by the resource server. A protected MCP server acts as a resource server, but the list under Communication Security names only authorization server endpoints and redirect URIs ([#3361](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3361)). The specification also does not say which TLS requirements apply.

On plain HTTP, an attacker on the network path can read access tokens, or change the metadata to send the client to another authorization server. In [csharp-sdk#643](https://github.com/modelcontextprotocol/csharp-sdk/issues/643), a server reached over HTTPS advertised an `http` metadata URL from behind an ingress.

## Specification

In the draft specification, [Communication Security](https://modelcontextprotocol.io/specification/draft/basic/authorization/security-considerations#communication-security) changes:

```diff
 Implementations **MUST** follow [OAuth 2.1 Section 1.5 "Communication Security"](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-1.5).
+For a protected MCP server, this covers its MCP endpoint and its Protected Resource Metadata URLs.

-Specifically:
+For TLS, implementations **MUST** follow [BCP 195](https://www.rfc-editor.org/info/bcp195).

-1. All authorization server endpoints **MUST** be served over HTTPS.
-1. All redirect URIs **MUST** be either `localhost` or use HTTPS.
+All redirect URIs **MUST** be either `localhost` or use HTTPS.
```

In the Authorization overview, a sentence after the list under [Standards Compliance](https://modelcontextprotocol.io/specification/draft/basic/authorization#standards-compliance) points to these requirements:

```diff
+Requirements for communication security, including HTTPS and TLS, are in
+[Security Considerations](/specification/draft/basic/authorization/security-considerations#communication-security).
```

## Rationale

OAuth 2.1 and BCP 195 already contain these requirements, so the specification refers to them. The current list repeats part of Section 1.5 and leaves out MCP servers. The line about authorization server endpoints is removed because Section 1.5 covers "URLs exposed by the AS, RS and Client". The sentence about protected MCP servers is added because Section 1.5 does not name metadata URLs. That sentence also covers the URL in `resource_metadata`, which can point to another host.

There is no loopback exception because Section 1.5 allows `http` only for loopback redirect URIs, and [RFC 9728 Section 1.2](https://datatracker.ietf.org/doc/html/rfc9728#section-1.2) defines a resource identifier as "a URL that uses the https scheme". OAuth 2.1 is still an Internet-Draft, but [RFC 6750 Section 1](https://datatracker.ietf.org/doc/html/rfc6750#section-1) already makes TLS mandatory for bearer tokens.

Section 1.5 leaves TLS versions out of scope and refers to BCP 195 for them, and [RFC 9728 Section 7.1](https://datatracker.ietf.org/doc/html/rfc9728#section-7.1) requires implementations to follow it. BCP 195 prohibits TLS 1.0 and TLS 1.1 ([RFC 8996](https://datatracker.ietf.org/doc/html/rfc8996)) and recommends TLS 1.3 ([RFC 9325 Section 3.1.1](https://datatracker.ietf.org/doc/html/rfc9325#section-3.1.1)). When BCP 195 is updated, the specification does not have to change.

The redirect URI line stays because it is stricter than OAuth 2.1, which allows private-use URI schemes in [Section 8.4.3](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-8.4.3).

## Backward Compatibility

There are no message or schema changes, so a server that does not move works as it does today. The number of affected servers is not known.

A protected server that clients reach over plain HTTP already does not meet Section 1.5 and has to move to HTTPS. The move changes its URL, so everything that uses the old URL has to change, such as the metadata `resource` value, the token audience and client settings. A server that advertises an `http` metadata URL has to advertise an `https` one. Implementations that do not follow BCP 195, such as servers that still accept TLS 1.0 or TLS 1.1, have to change their TLS configuration. A protected local server used outside development needs a certificate that its clients trust.

SDKs, guides and the conformance suite use `http` on loopback addresses for development and testing, and this SEP does not ask them to change. Authorization server endpoints already work this way: the specification has no exception, and the [security best practices](https://modelcontextprotocol.io/docs/draft/tutorials/security/security_best_practices#oauth-authorization-url-validation) accept loopback `http` during local development.

## Security Implications

HTTPS protects access tokens and the metadata in transit. The requirement does not protect a client that uses an `http` URL. The HTTPS requirements for clients do not change: [OAuth 2.1 Section 7.1.3.3](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-7.1.3.3) requires TLS or equivalent transport security when clients send bearer tokens, and [RFC 9728 Section 7.3](https://datatracker.ietf.org/doc/html/rfc9728#section-7.3) requires certificate checking when they request the metadata.

## Reference Implementation

None yet. The [conformance suite](https://github.com/modelcontextprotocol/conformance) does not check this. It needs `sep-3602.yaml` and a check that fails when a protected server's MCP endpoint or metadata URL is not `https`, and a check that fails when the server negotiates TLS 1.0 or TLS 1.1, which BCP 195 prohibits. The first check accepts loopback `http` only when the server under test is on loopback.
