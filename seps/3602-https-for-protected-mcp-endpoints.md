# SEP-3602: Require HTTPS for Protected MCP Server Endpoints

- **Type**: Standards Track
- **Created**: 2026-11-29
- **Author(s)**: Den Delimarsky (@localden)
- **Sponsor**: None
- **PR**: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3602

## Abstract

This SEP adds MCP server endpoints that accept access tokens, and MCP server endpoints that serve Protected Resource Metadata, to the list of endpoints that **MUST** be served over HTTPS. The list today names only authorization server endpoints and redirect URIs.

OAuth 2.1 Section 1.5, which the specification already requires implementations to follow, covers URLs exposed by the resource server. This SEP states that requirement for MCP servers and adds no exception to it.

## Motivation

The Communication Security section of the specification says that implementations **MUST** follow [OAuth 2.1 Section 1.5](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-1.5), and then lists two specific requirements:

1. All authorization server endpoints **MUST** be served over HTTPS.
2. All redirect URIs **MUST** be either `localhost` or use HTTPS.

Section 1.5 is broader than the list. It says that all OAuth protocol URLs, "URLs exposed by the AS, RS and Client", **MUST** use the `https` scheme, except for loopback interface redirect URIs. A protected MCP server is the resource server (RS), and the list does not mention it. An implementer who reads only the list can conclude that the MCP server may use plain HTTP.

Two kinds of MCP server endpoint need HTTPS for the authorization flow to be secure:

- Endpoints that accept access tokens. The client sends a bearer token with every request. On plain HTTP, anyone on the network path can read the token and use it.
- Endpoints that serve Protected Resource Metadata. The client uses this document to find the authorization server. On plain HTTP, an attacker on the network path can change `authorization_servers` and send the client to an authorization server that the attacker controls.

This was reported in [#3361](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3361).

## Specification

In `docs/specification/draft/basic/authorization/security-considerations.mdx`, under Communication Security, the first list item changes:

```diff
 Specifically:

-1. All authorization server endpoints **MUST** be served over HTTPS.
+1. All authorization server endpoints, and all MCP server endpoints that accept
+   access tokens or serve Protected Resource Metadata, **MUST** be served over HTTPS.
 1. All redirect URIs **MUST** be either `localhost` or use HTTPS.
```

There are no changes to messages, methods, the schema, or client requirements. The list item is part of the authorization specification, which applies to HTTP-based transports, so it does not affect MCP servers that do not implement MCP authorization or servers that use the stdio transport.

## Rationale

### Relation to OAuth 2.1 and RFC 9728

The requirement is already in OAuth 2.1 Section 1.5, and the specification already makes that section mandatory. [RFC 9728 Section 1.2](https://datatracker.ietf.org/doc/html/rfc9728#section-1.2) also defines a resource identifier as a URL that uses the `https` scheme, and [Section 7.1](https://datatracker.ietf.org/doc/html/rfc9728#section-7.1) requires TLS support. For an implementation that follows those documents, this SEP changes nothing.

It is proposed as a SEP because it adds a normative statement about MCP servers to the specification, affects servers that treated the existing list as complete, and needs conformance coverage.

### Alternatives considered

- **A loopback exception for MCP servers.** Suggested in the discussion on #3361. OAuth 2.1 Section 1.5 makes an exception only for loopback redirect URIs. Both commenters asked for this exception, and for a server that is reachable only on a loopback interface the network attacks in [Motivation](#motivation) do not apply. An exception would still conflict with a section that the specification says implementations **MUST** follow. This SEP states the existing requirement, and a relaxation of it would be a separate proposal.
- **New client requirements**, such as refusing to send tokens to an `http` URL. Also suggested on #3361. OAuth 2.1 already covers sending tokens: [Section 7.1.3.3](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-7.1.3.3) says that clients **MUST** always use TLS or equivalent transport security when making requests with bearer tokens, and the specification makes Section 7 mandatory. This SEP covers the server half only.
- **Removing the list** and keeping the reference to Section 1.5, as suggested in [#3054](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3054). That closes the gap too, but leaves the requirement on MCP servers to be found in OAuth 2.1.
- **Listing each authorization server endpoint.** "All authorization server endpoints" already includes metadata and registration endpoints.
- **Changing 2026-07-28.** The change is proposed for the draft only.

## Backward Compatibility

A protected MCP server that accepts access tokens or serves Protected Resource Metadata over plain HTTP does not meet the new list item. It also does not meet OAuth 2.1 Section 1.5 today.

This includes local HTTP servers that use MCP authorization, because there is no exception for loopback addresses. A local server that uses authorization needs TLS, for example with a locally trusted certificate. A local HTTP server without authorization does not need to change.

Moving a server from HTTP to HTTPS changes its URL, and the URL is the server's resource identifier. The operator has to update together:

- The `resource` value in the Protected Resource Metadata.
- The token audience that the server expects, and the resource registered at the authorization server if there is one. Tokens issued for the old URL stop working.
- The server URL configured in clients. A client may also have to be configured to trust a local certificate.

Some existing material uses or allows plain HTTP on `localhost` with authorization and needs review after acceptance:

- The server examples in the draft [authorization guide](https://modelcontextprotocol.io/docs/draft/tutorials/security/authorization).
- The draft [security best practices](https://modelcontextprotocol.io/docs/draft/tutorials/security/security_best_practices), which tell clients that `http://` is acceptable for loopback addresses in OAuth-related URLs during development and cite Section 1.5 for it.
- The conformance suite (see [Conformance](#conformance)).

This SEP adds no client requirement.

## Security Implications

The change makes it explicit that MCP servers protect access tokens and Protected Resource Metadata in transit. It does not stop an active attacker on the network path when the client itself uses an `http` URL: the attacker can answer in place of the server, even if the real server uses only HTTPS. That depends on the client following OAuth 2.1 Section 7.1.3.3.

For local servers, the requirement has two side effects to weigh. An author may remove authorization instead of adding TLS, which leaves the server open to other local processes. A local certificate authority that is added to a trust store is a risk of its own if its private key is exposed.

## Reference Implementation

There is no reference implementation yet. One is required before this SEP can be accepted: a protected MCP server that serves its MCP endpoint and its Protected Resource Metadata over HTTPS, together with the conformance checks below.

## Conformance

The [conformance suite](https://github.com/modelcontextprotocol/conformance) does not cover this requirement today:

- The server suite has no scenario on `main` that tests a server as a protected resource. [conformance#572](https://github.com/modelcontextprotocol/conformance/pull/572) proposes one for Protected Resource Metadata discovery. It does not check the URL scheme, and its fixture runs on `http://localhost`.
- The authorization server suite checks that the metadata contains an authorization endpoint and a token endpoint, and does not check that their URLs use HTTPS.
- The client suite runs its own MCP server, Protected Resource Metadata and authorization server on `http://localhost`. This SEP adds no client requirement, so those scenarios can keep running, but the suite's own servers would not meet the new list item. Moving them to TLS is a change to the harness.

Before this SEP can be Final, the conformance repository needs:

1. A traceability file for this SEP with a row for each part of the list item: authorization server endpoints, MCP server endpoints that accept access tokens, and endpoints that serve Protected Resource Metadata.
2. Checks on the MCP endpoint URL and the Protected Resource Metadata URL that fail when the scheme is not `https`. Suites select whole scenarios, so whether they join the protected resource scenario or get their own is for the conformance maintainers.
3. A fixture server that runs over TLS, to show that the checks pass, and a plain HTTP one, to show that they fail. The harness has to trust the fixture's certificate.

The known SDK configurations in the suite start servers on `http://localhost`. Because there is no loopback exception, a check that skips `localhost` would not test the requirement. An SDK would fail the new checks until its conformance server uses authorization and runs over TLS. The suite's draft version tag is still `2026-07-28`, so the checks need a tag for the next version first, and they need to stay out of the default suite until SDKs can run them.

The authorization server part of the list item is not new. Its row can point to a scheme check in the authorization server suite, or record an exclusion with a tracking issue.

## Open Questions

1. Does the requirement apply to the URL that clients connect to, so that TLS can end at a reverse proxy? The authorization guide recommends that deployment. OAuth 2.1 Section 1.5 is about URLs exposed by the resource server.
2. Should the text also say that a server with an HTTPS endpoint must not accept tokens on a plain HTTP one? The checks above look at the URL under test and would not find a second endpoint.
3. Should the text cover Protected Resource Metadata hosted somewhere other than the MCP server? The `resource_metadata` URL can point to another host.

## Acknowledgments

Thanks to [@loganaden](https://github.com/loganaden) for the report, and to [@Babbar-rules](https://github.com/Babbar-rules) and [@Ben-Home](https://github.com/Ben-Home) for the discussion on #3361.
