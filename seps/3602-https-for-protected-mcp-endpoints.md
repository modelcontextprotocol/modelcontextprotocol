# SEP-3602: Require HTTPS for Protected MCP Server Endpoints

- **Type**: Standards Track
- **Created**: 2026-11-29
- **Author(s)**: Den Delimarsky (@localden)
- **Sponsor**: None
- **PR**: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3602

## Abstract

This SEP requires HTTPS for MCP server endpoints that accept access tokens or serve Protected Resource Metadata, with no loopback exception.

## Motivation

Implementations must already follow [OAuth 2.1 Section 1.5](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-1.5), which requires `https` for URLs exposed by the resource server. A protected MCP server acts as a resource server, but the list under Communication Security names only authorization server endpoints and redirect URIs ([#3361](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3361)).

On plain HTTP, an attacker on the network path can read access tokens, or change the metadata to send the client to another authorization server.

## Specification

In the draft specification, the first list item under [Communication Security](https://modelcontextprotocol.io/specification/draft/basic/authorization/security-considerations#communication-security) changes:

```diff
 Specifically:

-1. All authorization server endpoints **MUST** be served over HTTPS.
+1. All authorization server endpoints, and all MCP server endpoints that accept
+   access tokens or serve Protected Resource Metadata, **MUST** be served over HTTPS.
 1. All redirect URIs **MUST** be either `localhost` or use HTTPS.
```

## Rationale

A commenter on #3361 agreed with the direction and asked for a loopback exception to keep local HTTP servers compliant. Section 1.5 allows `http` only for loopback redirect URIs, and [RFC 9728 Section 1.2](https://datatracker.ietf.org/doc/html/rfc9728#section-1.2) defines a resource identifier as an `https` URL, so an exception would conflict with both.

## Backward Compatibility

Only a protected server that clients reach over plain HTTP is affected, including on `localhost`. It already does not meet Section 1.5 and has to move to HTTPS. The move changes its URL, so everything that uses the old URL has to change, such as the metadata `resource` value, the token audience and client settings. The examples in the [authorization guide](https://modelcontextprotocol.io/docs/draft/tutorials/security/authorization) run on `http://localhost` and need updating.

## Security Implications

HTTPS protects access tokens and the metadata in transit. The requirement does not protect a client that uses an `http` URL. [OAuth 2.1 Section 7.1.3.3](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-7.1.3.3) already requires clients to use TLS or equivalent transport security when they send bearer tokens.

## Reference Implementation

None yet. The [conformance suite](https://github.com/modelcontextprotocol/conformance) does not check this, and its own servers run on plain HTTP. It needs `sep-3602.yaml`, a protected server fixture on TLS, and a scenario that checks the MCP endpoint and metadata URLs for `https`.
