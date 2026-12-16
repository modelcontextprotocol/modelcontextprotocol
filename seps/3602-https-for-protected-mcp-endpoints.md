# SEP-3602: Require HTTPS for Protected MCP Server Endpoints

- **Type**: Standards Track
- **Created**: 2026-11-29
- **Author(s)**: Den Delimarsky (@localden)
- **Sponsor**: None
- **PR**: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3602

## Abstract

This SEP requires HTTPS for MCP server endpoints that accept access tokens and for Protected Resource Metadata URLs. The rule has no loopback exception. It also rules out TLS 1.0 and TLS 1.1, in line with [BCP 195](https://www.rfc-editor.org/info/bcp195). The use of loopback `http` for development and testing stays as it is.

## Motivation

Implementations must already follow [OAuth 2.1 Section 1.5](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-1.5), which requires `https` for URLs exposed by the resource server. A protected MCP server acts as a resource server, but the list under Communication Security names only authorization server endpoints and redirect URIs ([#3361](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3361)).

On plain HTTP, an attacker on the network path can read access tokens, or change the metadata to send the client to another authorization server. In [csharp-sdk#643](https://github.com/modelcontextprotocol/csharp-sdk/issues/643), a server reached over HTTPS advertised an `http` metadata URL from behind an ingress.

## Specification

In the draft specification, the list under [Communication Security](https://modelcontextprotocol.io/specification/draft/basic/authorization/security-considerations#communication-security) changes:

```diff
 Specifically:

-1. All authorization server endpoints **MUST** be served over HTTPS.
+1. All authorization server endpoints, all MCP server endpoints that accept access
+   tokens, and all Protected Resource Metadata URLs, including the one in
+   `resource_metadata`, **MUST** use HTTPS.
 1. All redirect URIs **MUST** be either `localhost` or use HTTPS.
+1. Implementations **MUST NOT** negotiate TLS 1.0 or TLS 1.1. They **SHOULD** support
+   TLS 1.3 and, if they do, **MUST** prefer it over earlier versions, in line with
+   [BCP 195](https://www.rfc-editor.org/info/bcp195).
```

In the Authorization overview, a sentence after the list under [Standards Compliance](https://modelcontextprotocol.io/specification/draft/basic/authorization#standards-compliance) points to these requirements:

```diff
+Requirements for communication security, including HTTPS and TLS versions, are in
+[Security Considerations](/specification/draft/basic/authorization/security-considerations#communication-security).
```

## Rationale

The change makes the Section 1.5 requirement explicit for MCP servers. It names the metadata URL because `resource_metadata` can point to another host. Removing the list and relying on the reference would also close the gap, but implementers would have to find the requirement in OAuth 2.1, which is still an Internet-Draft. The published RFCs cover parts of it: [RFC 6750 Section 1](https://datatracker.ietf.org/doc/html/rfc6750#section-1) makes TLS mandatory for bearer tokens, and [RFC 9728 Section 7.1](https://datatracker.ietf.org/doc/html/rfc9728#section-7.1) requires implementations to support TLS and to follow BCP 195. Neither says that the `resource_metadata` URL has to be an `https` URL. There is no loopback exception because Section 1.5 allows `http` only for loopback redirect URIs, and [RFC 9728 Section 1.2](https://datatracker.ietf.org/doc/html/rfc9728#section-1.2) defines a resource identifier as an `https` URL.

The TLS versions follow [RFC 9325 Section 3.1.1](https://datatracker.ietf.org/doc/html/rfc9325#section-3.1.1), which is part of BCP 195. OAuth 2.1 Section 1.5 leaves TLS versions out of scope and refers to BCP 195 for them. RFC 9728 already requires BCP 195, so for protected resources this makes an existing requirement explicit.

## Backward Compatibility

There are no message or schema changes, so a server that does not move works as it does today. The number of affected servers is not known.

A protected server that clients reach over plain HTTP already does not meet Section 1.5 and has to move to HTTPS. The move changes its URL, so everything that uses the old URL has to change, such as the metadata `resource` value, the token audience and client settings. A server that advertises an `http` metadata URL has to advertise an `https` one. Deployments that still accept TLS 1.0 or TLS 1.1 have to turn them off. A protected local server used outside development needs a certificate that its clients trust.

SDKs, guides and the conformance suite use `http` on loopback addresses for development and testing, and this SEP does not ask them to change. Authorization server endpoints already work this way: the specification has no exception, and the [security best practices](https://modelcontextprotocol.io/docs/draft/tutorials/security/security_best_practices#oauth-authorization-url-validation) accept loopback `http` during local development.

## Security Implications

HTTPS protects access tokens and the metadata in transit. The requirement does not protect a client that uses an `http` URL. Client requirements do not change: [OAuth 2.1 Section 7.1.3.3](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-7.1.3.3) requires TLS or equivalent transport security when clients send bearer tokens, and [RFC 9728 Section 7.3](https://datatracker.ietf.org/doc/html/rfc9728#section-7.3) requires certificate checking when they request the metadata.

## Reference Implementation

None yet. The [conformance suite](https://github.com/modelcontextprotocol/conformance) does not check this. It needs `sep-3602.yaml` and a check that fails when a protected server's MCP endpoint or metadata URL is not `https`, and a check that fails when the server negotiates TLS 1.0 or TLS 1.1. The first check accepts loopback `http` only when the server under test is on loopback.
