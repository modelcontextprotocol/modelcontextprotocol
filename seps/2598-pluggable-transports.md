# SEP-2598: Pluggable Transports

- **Status**: Draft
- **Type**: Standards Track
- **Created**: 2026-04-17
- **Updated**: 2026-12-08
- **Author(s)**: Kurtis Van Gent (@kurtisvg), Mark Roth (@markdroth), Kryspin Ziemski (@kziemski), Shaun Smith (@evalstate), Luca Chang (@LucaButBoring)
- **Sponsor**: Transports Working Group
- **PR**: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2598
- **Prerequisites**:
  [SEP-3498](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3498)
  (Separating Data Model from Transport Representation)

## Abstract

This SEP allows the Model Context Protocol (MCP) to become the _lingua franca_ for AI
applications. It makes it easy for MCP to support alternative transports that better
suit specialized developer needs beyond the default transports. To do this, it makes two
changes:

1. **Relax the JSON-RPC wire requirement for custom transports.** Custom transports may
   use any wire encoding or carrier. They must preserve the SEP-3498 data model and
   existing core MCP behavior.
2. **Add a transport extension point for Tier 1 SDKs.** This SEP expands
   [SEP-3371](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3371).
   Every Tier 1 SDK must expose a documented, language-idiomatic public transport
   interface for both client and server roles. The interface operates on SEP-3498
   request exchanges instead of raw JSON-RPC wire objects.

Existing Tier 1 SDKs at a stable major version (`>= 1.0.0`) remain exempt from this new
criterion until their next breaking major release. That grandfathering period starts
after the next published specification release (`2027-03-30`).

Core standard transports (`stdio` and Streamable HTTP) remain the only standard
transports, and their wire formats do not change. No SDK has to ship or maintain custom
transports. Transport discovery, naming registries, and automatic in-band transport
negotiation remain out of scope.

## Terminology

| Term                    | Meaning                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Standard transport      | A transport binding defined in the core MCP specification (currently `stdio` and Streamable HTTP).                                                                                                                                                                                                                                              |
| Custom transport        | Any transport binding or carrier outside the standard transports. Examples include alternative wire protocols (gRPC, AMQP, SLIM), in-process or platform-native RPC channels, and breaking transport-level security profiles (such as mandatory mTLS or request signing).                                                                       |
| Transport specification | A document defining how a transport maps the SEP-3498 data model and transport operations onto a specific carrier or wire format.                                                                                                                                                                                                               |
| Data Model              | The transport-neutral message types (`MCPRequest`, `MCPNotification`, `MCPResponse`, `MCPErrorResponse`) defined by [SEP-3498](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3498).                                                                                                                                         |
| Exchange                | One client-initiated `MCPRequest` paired with zero or more correlated server-to-client `MCPNotification` messages, an optional cancellation or termination signal, and at most one terminal `MCPResponse` or `MCPErrorResponse`. Covers both unary request/response calls and multi-notification server-streaming patterns (matching SEP-3498). |
| Transport interface     | The public SDK interface (`SEP-2598`) that lets applications and host frameworks inject a transport implementation without modifying SDK protocol logic.                                                                                                                                                                                        |
| Protocol extension      | A [SEP-2133](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2133-extensions.md) specification that adds optional capabilities, methods, or behavior within an established transport without breaking baseline connectivity.                                                                                        |
| SDK extension point     | A public SDK API defined by [SEP-3371](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3371) (and expanded by this SEP) so external packages can extend SDK behavior without forking.                                                                                                                                         |

## Motivation

### Beyond Coding Harnesses: Build-Time vs. Runtime Requirements

Not all MCP applications are coding harnesses. MCP usage often falls into two broad
categories, with different operational needs:

- **Build-time usage:** Developer-facing coding harnesses (such as local coding agents)
  serve one developer or one local agent process over `stdio` or developer-scoped HTTP.
- **Runtime usage:** Deployed applications built with frameworks such as LangChain,
  Google ADK, or LlamaIndex embed MCP directly in production services. One assistant or
  workflow engine may serve thousands of users, with each interaction making multiple
  MCP calls.

At runtime, MCP sits on the production request path. The transport controls latency,
backpressure, failure isolation, routing, load balancing, and peer authentication.
Different applications have different infrastructure needs. Standard transports remain
essential interoperability defaults, while production stacks often bring their own
transport infrastructure.

Pluggable transports meet developers where their infrastructure already runs. Teams can
adopt MCP on their existing stack instead of choosing direct RPC APIs or CLIs that
impose no MCP-specific transport requirements. Meanwhile, the core specification and
official SDKs stay focused on `stdio` and Streamable HTTP rather than growing to support
every enterprise transport.

### Transports with Different Characteristics and Native Encodings

Several production systems need transport properties that Streamable HTTP and `stdio` do
not provide. Requiring JSON-RPC bytes on the wire conflicts with their native encodings
and delivery models:

- **MCP over SLIM** ([agntcy/slim](https://github.com/agntcy/slim),
  [agntcy/slim-mcp-python](https://github.com/agntcy/slim-mcp-python)): Secure
  Low-Latency Interactive Messaging targets multi-agent networks. It provides MLS
  end-to-end encryption, agentic routing, and low-latency binary framing.
- **MCP over AMQP**
  ([amazon-mq/mcp-amqp-transport](https://github.com/amazon-mq/mcp-amqp-transport) and
  the OASIS AMQP Technical Committee binding): Broker-oriented enterprises use AMQP
  properties, durable queues, dead-letter queues, and broker routing. These systems
  integrate MCP with existing message brokers rather than direct HTTP endpoints.
- **MCP over gRPC** (closed
  [issue #1352](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1352)
  and production implementations): Organizations built on gRPC use Protobuf, HTTP/2
  multiplexing, deadlines, cancellation, health checks, and xDS load balancing. The MCP
  data model stays the authoritative contract, while Protobuf provides a native wire
  encoding without JSON-RPC wrapper fields.

Other environments need replaceable transport injection even when the wire format does
not change:

- **Platform-native RPC and in-memory carriers:** Platforms such as Cloudflare Workers
  expose native same-worker RPC bindings for internal calls while keeping Streamable
  HTTP at external boundaries. In-memory transports let tests and embedded agents run
  the full SDK protocol stack without starting a subprocess or network listener.
- **Alternate HTTP stacks:** Default SDK HTTP libraries do not all support HTTP/2,
  HTTP/3, or custom engines such as Envoy Mobile, and most languages lack a single
  pluggable HTTP client interface across those stacks. A replaceable transport interface
  lets teams swap in an alternate HTTP stack without forcing native QUIC dependencies
  (such as `MsQuic`) or a separate HTTP-client abstraction into every core SDK.

### Fundamentally Breaking Transport and Authentication Requirements

Transport pluggability is not limited to alternative wire protocols. Production
deployments also impose transport-level security and authentication requirements that
standard clients cannot complete:

- **Mandatory mTLS and workload identity:** A server requiring client-certificate mTLS
  (such as SPIFFE/SPIRE workload identity) rejects standard Streamable HTTP clients
  during the TLS handshake. That rejection happens before any MCP message or OAuth flow
  begins. Client-side HTTP injection cannot configure server-side mTLS outside a host
  web framework or pass verified certificate identity into SDK authorization context.
- **Per-request cryptographic signing:**
  [aws/mcp-proxy-for-aws](https://github.com/aws/mcp-proxy-for-aws) exists because
  standard MCP clients cannot resolve IAM credentials and sign HTTP requests with SigV4.
  Request-bound signing proposals such as HTTP Message Signing (closed
  [SEP-2752](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2752))
  and DPoP
  ([SEP-1932](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/1932))
  likewise require per-request cryptographic proof and server-side verification.

These requirements differ fundamentally from additive protocol extensions defined under
[SEP-2133](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2133-extensions.md).
Additive extensions (such as Skills, Tasks, and Events) run inside an established
transport and negotiate via capabilities. Even token-acquisition extensions in
[modelcontextprotocol/ext-auth](https://github.com/modelcontextprotocol/ext-auth) still
send bearer tokens over unmodified Streamable HTTP via OAuth hooks. Examples include
[Enterprise-Managed Authorization](https://github.com/modelcontextprotocol/ext-auth/blob/main/specification/stable/enterprise-managed-authorization/2026-07-28/enterprise-managed-authorization.mdx),
[OAuth Client Credentials](https://github.com/modelcontextprotocol/ext-auth/blob/main/specification/stable/oauth-client-credentials/2026-07-28/oauth-client-credentials.mdx),
and
[Workload Identity Federation (SEP-1933)](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/1933).

By contrast, mandatory mTLS, SigV4, SLIM MLS, and AMQP broker authentication break
baseline connectivity before any MCP exchange occurs. An unmodified Streamable HTTP or
`stdio` client cannot connect, authenticate, or negotiate them in-band. Because they
break baseline compatibility, applications must configure and inject them at the
transport boundary. Allowing them to be specified as "custom" transports make it easy
for existing harness to evolve this over time.

### Official SDKs Already Expose Transport Interfaces

This SEP does not ask SDK maintainers to invent a transport layer from scratch. All ten
official SDKs already contain a transport interface or injection point, and community
frameworks such as FastMCP follow the same pattern:

| SDK        | Tier   | Existing Transport Interface                                                                                                                                                                                                                                                         | Current Limitation                                                                    |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| TypeScript | Tier 1 | [`transport.ts`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/core-internal/src/shared/transport.ts), [`perRequestTransport.ts`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/server/src/server/perRequestTransport.ts)    | Internal package (`core-internal`) and split across connection vs. per-request shapes |
| Python     | Tier 1 | [`_transport.py`](https://github.com/modelcontextprotocol/python-sdk/blob/main/src/mcp/client/_transport.py)                                                                                                                                                                         | Private-prefixed client interface and JSON-RPC stream coupling                        |
| Go         | Tier 1 | [`transport.go`](https://github.com/modelcontextprotocol/go-sdk/blob/main/mcp/transport.go)                                                                                                                                                                                          | Public interface coupled to `jsonrpc.Message` and legacy `SessionID()`                |
| C#         | Tier 1 | [`IClientTransport.cs`](https://github.com/modelcontextprotocol/csharp-sdk/blob/main/src/ModelContextProtocol.Core/Client/IClientTransport.cs), [`ITransport.cs`](https://github.com/modelcontextprotocol/csharp-sdk/blob/main/src/ModelContextProtocol.Core/Protocol/ITransport.cs) | Public interfaces coupled to JSON-RPC messages                                        |
| Rust       | Tier 1 | [`transport.rs`](https://github.com/modelcontextprotocol/rust-sdk/blob/main/crates/rmcp/src/transport.rs)                                                                                                                                                                            | Public trait coupled to JSON-RPC message frames                                       |
| Ruby       | Tier 1 | [`transport.rb`](https://github.com/modelcontextprotocol/ruby-sdk/blob/main/lib/mcp/transport.rb)                                                                                                                                                                                    | Client-oriented interface, while server transport remains coupled to Rack             |

Tier 2 and Tier 3 SDKs follow the same pattern, including Java
([`McpTransport.java`](https://github.com/modelcontextprotocol/java-sdk/blob/main/mcp-core/src/main/java/io/modelcontextprotocol/spec/McpTransport.java)),
Kotlin
([`AbstractTransport.kt`](https://github.com/modelcontextprotocol/kotlin-sdk/blob/main/kotlin-sdk-core/src/commonMain/kotlin/io/modelcontextprotocol/kotlin/sdk/shared/AbstractTransport.kt)),
Swift
([`Transport.swift`](https://github.com/modelcontextprotocol/swift-sdk/blob/main/Sources/MCP/Base/Transport.swift)),
and PHP
([`TransportInterface.php`](https://github.com/modelcontextprotocol/php-sdk/blob/main/src/Server/Transport/TransportInterface.php)).
[Appendix A](#appendix-a-survey-of-existing-sdk-transport-interfaces) summarizes role
coverage and migration work across all ten SDKs.

These interfaces show that transport injection fits every language ecosystem. However,
today's interfaces vary widely, remain private in some SDKs, and couple directly to
JSON-RPC wire shapes. Adopting an exchange-scoped SEP-3498 contract requires a real
interface update in most SDKs. For that reason, this SEP grandfathers existing stable
Tier 1 SDKs until their next major version.

### Concrete Benefits of Standardizing on SEP-3498

Standardizing the transport interface on top of SEP-3498 yields five concrete benefits:

- **Consistent testing:** Custom transports plug into an official SDK and reuse its
  protocol logic and test suites instead of reimplementing MCP semantics in separate
  libraries.
- **Fewer breaking SDK changes and future-proofing:** Placing the boundary at SEP-3498's
  data model absorbs field-placement changes inside transport mappings. Upcoming
  evolutions such as HTTP over `stdio` (moving `protocolVersion` to headers) and
  [transports-wg#56](https://github.com/modelcontextprotocol/transports-wg/pull/56)
  (moving trace context to headers) no longer break SDK APIs. The replaceable interface
  also accommodates future stacks such as HTTP/3 without bloating core SDKs.
- **Reduced pressure to fork SDKs:** Applications keep one official SDK and one set of
  protocol types. Switching transports changes transport construction, not MCP call
  sites.
- **Cleaner gateways and protocol bridges:** Mapping every transport onto one SEP-3498
  semantic model avoids pairwise translators between transports. A gateway can expose
  Streamable HTTP externally and speak gRPC, AMQP, or SLIM internally while keeping one
  semantic representation.
- **A small, stable core transport set:** Giving specialized environments a supported
  escape hatch reduces pressure to add new core transports. The core specification does
  not need to adopt gRPC, AMQP, SLIM, WebSocket, or SSH.

## Specification

### Conventions and Dependencies

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, **MAY**, and
**OPTIONAL** are to be interpreted as described in
[BCP 14](https://www.rfc-editor.org/info/bcp14) when, and only when, they appear in all
capitals.

Clients and servers that support only standard transports have no new requirements.

#### Relationship to SEP-3498

This SEP depends on
[SEP-3498](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3498). It
assumes SEP-3498 merges into the target specification release.

#### Relationship to SEP-3371

[SEP-3371](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3371)
states that later SEPs may add new SDK extension points under their own SEP numbers.

This SEP adds a fourth SDK extension point: a public interface for custom transports
below SDK core. It inherits SEP-3371's general rules for public APIs, no allowlists or
forks, API stability, and versioning by SEP number (`SEP-2598`). It defines transport
lifecycle rules directly instead of reusing extension registration. It does not change
SEP-3371's existing three extension points (extension registration, custom methods, and
message middleware).

### Custom Transport Requirements

Standard transports defined by the core specification (`stdio` and Streamable HTTP)
remain unchanged. This SEP does not alter their wire formats and does not constrain
future core transport work.

Custom transports **MAY** use any wire encoding or carrier, subject to these
requirements:

- **Scope to transport mechanics:** A custom transport **MUST** limit itself to
  encoding, decoding, and conveying the SEP-3498 Data Model and existing core MCP
  behavior (such as message patterns and cancellation). It **MUST NOT** define new core
  protocol behavior. New protocol methods or capabilities belong in
  [protocol extensions](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2133-extensions.md).
- **Preserve the Data Model without loss:** Custom transports **MUST** round-trip all
  four SEP-3498 Data Model types without data loss, including arbitrary `metadata.meta`
  keys, unknown extension methods, and allowed extension fields.
- **Document mappings and limits:** Custom transports intended for interoperability
  **SHOULD** document how they map the Data Model and convey framing, connection
  lifecycle, cancellation, and peer authentication. If a carrier omits an optional
  pattern such as streaming subscriptions, the transport **SHOULD** document that limit
  and reject unsupported calls cleanly.
- **Keep baseline interoperability:** Servers intended for general or public clients
  **SHOULD** continue to expose Streamable HTTP. Applications select custom transports
  out-of-band through explicit configuration.

### SDK Transport Interface

Every Tier 1 SDK **MUST** expose a stable, documented, language-idiomatic public
transport interface for both client and server roles, subject to the
[SDK Tiering and Grandfathering Policy](#sdk-tiering-and-grandfathering-policy).

This SEP specifies behavioral outcomes rather than identical method signatures across
languages. Existing interfaces, traits, protocols, or handler types satisfy this SEP if
they meet the contract below.

#### Behavioral Contract

- **Exchange-scoped Data Model boundary:** The interface **MUST** operate on
  exchange-scoped Data Model types (`MCPRequest`, `MCPNotification`, `MCPResponse`, and
  `MCPErrorResponse`), not raw JSON-RPC frames. Wire framing, serialization, and routing
  state stay internal to the transport.
- **Client role:** Sending an `MCPRequest` **MUST** bind an exchange that yields
  correlated notifications in order, supports exchange-scoped cancellation, and ends
  with at most one terminal `MCPResponse` or `MCPErrorResponse` (or a cancellation or
  transport failure).
- **Server role:** A third-party transport **MUST** be able to dispatch inbound
  exchanges into SDK core without forking protocol logic. SDKs **MAY** support
  standalone listeners (`stdio`, gRPC, AMQP), stateless host-framework adapters
  (`net/http`, ASP.NET Core, ASGI, Express, Workers), or both. Each inbound exchange
  delivers one `MCPRequest`, allows correlated notifications, observes client
  cancellation, and emits at most one terminal `MCPResponse` or `MCPErrorResponse`.
- **Concurrency and lifecycle:** Both roles **MUST** support concurrent in-flight
  exchanges (for example, if a transport supports long-lived subscriptions, they must be
  able to run alongside unary calls). Stateful transports and standalone listeners
  **SHOULD** support clean shutdown (`close`).
- **Trusted peer context:** Server dispatch **MUST** let an authenticating transport
  attach verified peer identity to a trusted per-exchange context (such as Go
  `context.Context`, TypeScript request `extra`, or C# `ClaimsPrincipal`), strictly
  isolated from untrusted `metadata.meta`, and forward it unchanged to SEP-3371 hooks
  and application handlers.
- **Per-exchange options (optional):** Interfaces **SHOULD** allow per-exchange
  transport options (such as credentials, deadlines, or transport-specific hints)
  outside the Data Model.

#### Documentation and Packaging

Matching SEP-3371:

- **Unified documentation:** SDKs **MUST** document the transport interface, lifecycle,
  context propagation, and interactions with SEP-3371 hooks in one place reachable from
  main SDK documentation.
- **Independent packaging:** Custom transports ship as independent packages outside SDK
  core. No SDK has to bundle custom transports, and custom transports do not affect SDK
  conformance tiering.

#### Illustrative Pseudocode (Non-Normative)

The TypeScript and Go snippets below illustrate the exchange-scoped contract. They are
invented pseudocode, not mandated SDK signatures.

##### TypeScript (Client)

```typescript
// Pseudocode: illustrative SDK API, not a runnable example.

// Events emitted for one request, in order: zero or more notifications,
// followed by at most one terminal response or MCP error.
type ClientTransportEvent =
  | { type: "notification"; message: MCPNotification }
  | { type: "response"; message: MCPResponse }
  | { type: "error"; message: MCPErrorResponse };

interface ClientTransport {
  // Pass an AbortSignal for per-request cancellation; throws on transport failure.
  send(
    request: MCPRequest,
    options?: {
      signal?: AbortSignal;
      transportOptions?: Record<string, unknown>;
    },
  ): AsyncIterable<ClientTransportEvent>;
  close(): Promise<void>;
}

// Swap transports at construction time without changing MCP call sites.
const transport = new MtlsTransport({
  url: "https://mcp.internal.example/mcp",
  cert: clientCert,
  key: clientKey,
  ca: rootCa,
});
const client = new Client(transport);
const result = await client.callTool("search", { query: "MCP" });
```

##### Go (Server)

```go
// Pseudocode: illustrative SDK API, not a runnable example.

// TransportWriter writes correlated notifications and at most one terminal
// MCP response or error back over the server transport.
type TransportWriter interface {
	SendNotification(ctx context.Context, note MCPNotification) error
	WriteResponse(ctx context.Context, res MCPResponse) error
	WriteError(ctx context.Context, err MCPErrorResponse) error
}

// Both standalone listeners (gRPC, AMQP, stdio) and stateless HTTP adapters
// invoke the SDK's TransportHandler for each inbound request.
type TransportHandler func(
	ctx context.Context, // Carries cancellation and trusted peer identity (e.g., mTLS cert)
	req MCPRequest,
	w TransportWriter,
) error

// Standalone listeners accept inbound requests and shut down cleanly.
type ServerTransport interface {
	Serve(ctx context.Context, handler TransportHandler) error
	Close() error
}

// Standalone listener (e.g., mTLS):
mtlsTransport := NewMTLSServerTransport(listener, tlsConfig)
_ = server.Serve(ctx, mtlsTransport)

// Stateless host-framework adapter (e.g., net/http):
http.Handle("/mcp", NewCustomHTTPAdapter(server.HandleTransportRequest))
```

### SDK Tiering and Grandfathering Policy

This requirement activates with the first published specification release that includes
both SEP-3498 and SEP-2598. With SDK Working Group approval,
`docs/community/sdk-tiers.mdx` applies these rules:

| SDK category                                                   | `SEP-2598` requirement                                                                                                                                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **New Tier 1 SDK** (promoted after activation)                 | **MUST** implement the `SEP-2598` transport interface for both client and server roles.                                                                                              |
| **Stable Tier 1 SDK** (`>= 1.0.0` at activation)               | Exempt from `SEP-2598` checks until its next breaking major release. **MUST** expose both roles in that major release.                                                               |
| **Multi-package Tier 1 SDK** (independent client/server lines) | Grandfathering applies per package major release line. The SDK lists `SEP-2598` only once both client and server roles comply.                                                       |
| **Pre-1.0 Tier 1 SDK** (`0.x`)                                 | Follows the standard Tier 1 feature timeline agreed with the SDK Working Group ([SDK Tiers](https://modelcontextprotocol.io/community/sdk-tiers)), as `0.x` allows breaking changes. |

- **Exemption scope and additive adoption:** During grandfathering, only `SEP-2598`
  checks are excluded from the 4-week relegation rule. Many stable SDKs can adopt the
  `SEP-2598` interface additively in a minor release without waiting for a major
  version. SDKs that require a breaking change keep Tier 1 status until their next major
  release.
- **Parallel migration:** Existing JSON-RPC transport interfaces **MAY** remain
  available alongside the `SEP-2598` interface during a deprecation window.

### Specification Document Updates

When this SEP is adopted, it updates these specification and governance pages:

| Document                                              | Sections updated                                                            | Summary of change                                                                                                                                                                                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/specification/draft/basic/index.mdx`            | `## Messages`                                                               | Scope JSON-RPC 2.0 wire rules (`jsonrpc: "2.0"`, wire IDs, body placement) to JSON-RPC transports. Retain semantic rules (`resultType`, integer error `code`, `message`, `data`, valid protocol versions) via the SEP-3498 Data Model. |
| `docs/specification/draft/basic/transports/index.mdx` | `## Overview`, `## Messages`, `## Request Metadata`, `## Custom Transports` | Clarify that each transport defines its own wire encoding and metadata placement, preserves core semantics for supported features, and follows [Custom Transport Requirements](#custom-transport-requirements).                        |
| `docs/community/sdk-tiers.mdx`                        | Tier 1 requirements (with SDK Working Group approval)                       | Add the `SEP-2598` transport interface requirement and grandfathering policy.                                                                                                                                                          |

## Rationale

### Design Choices

- **Expand SEP-3371 instead of creating separate governance:** Reusing SEP-3371 keeps SDK
  governance consistent, with SEP-number versioning (`SEP-2598`) and outcome-based rules
  rather than identical method signatures across languages.
- **Build on SEP-3498 exchanges rather than JSON-RPC wire objects:** Keeping a
  `jsonrpc.Message` boundary (even with in-memory transcoding) freezes `jsonrpc`, `id`,
  and `_meta` in public SDK APIs. It also breaks when HTTP over `stdio` or non-JSON-RPC
  transports move metadata out of JSON-RPC frames. Shipping a JSON-RPC interface first
  would only force a breaking migration later.
- **Combine wire relaxation and the SDK interface in one SEP:** Relaxing the wire rule
  without a public SDK interface still forces forks. Standardizing the SDK interface
  without relaxing the wire rule leaves non-JSON-RPC plugins non-conformant.
- **Prior art:** Multi-transport protocols such as OpenTelemetry (OTLP over gRPC and
  HTTP), CoAP (UDP, TCP, TLS, WebSockets), and MQTT separate one semantic data model
  from multiple transport bindings. Driver interfaces like JDBC `DataSource` and Go's
  `database/sql/driver` similarly let applications swap wire drivers beneath one stable
  API. MCP delegates custom transports outside core while using SEP-3498 and `SEP-2598`
  to preserve semantic consistency.

### Frequently Asked Questions

#### 1. Will this cause transport proliferation and ecosystem fragmentation?

Widespread transport proliferation already exists across languages and infrastructure
stacks, with existing implementations for gRPC, AMQP, SLIM, Cloudflare RPC, SSH, and
SigV4 proxies. When standard transports do not fit an environment, teams build outside
MCP or diverge from the core specification. For example, WebMCP has diverged widely from
core MCP to fit browser environments. Servers meant for general or public clients should
continue to expose Streamable HTTP, while specialized deployments select custom
transports out-of-band.

Making the transport interface pluggable **reduces ecosystem fragmentation**. It sets
consistent constraints for custom transports and gives divergent efforts like WebMCP a
path to converge on core MCP. It also motivates transport stakeholders to contribute
upstream rather than maintain forks, provides a mechanism for conformance and protocol
testing, and future-proofs SDKs for evolutions such as HTTP over `stdio` and HTTP/3.

#### 2. What is the burden on Tier 1 SDK maintainers, and why require a `MUST`?

Many Tier 1 SDKs already maintain a public transport interface, and they continue to
maintain only the standard transports and that interface. Custom transports ship as
independent packages and never affect SDK conformance tiering. While adapting or
migrating to the SEP-3498 interface takes some initial effort, that work is modest and
significantly reduces future breaking changes as transports evolve (for example, by
reducing duplication between JSON-RPC payloads and headers).

Stable Tier 1 SDKs (`>= 1.0.0`) are grandfathered until their next breaking major
release (see [SDK Tiering and Grandfathering Policy](#sdk-tiering-and-grandfathering-policy)),
many can adopt the interface additively in a minor release, and outcome-based rules keep
APIs idiomatic across languages. A Tier 1 `MUST` is needed because informal guidance has
already produced private or inconsistent interfaces (`core-internal` in TypeScript,
`_transport.py` in Python), blocking portable third-party transport packages.

#### 3. Why can't custom auth (mTLS, SigV4) use SEP-2133 extensions or HTTP middleware?

SEP-2133 extensions negotiate in-band over a working transport (for example, `ext-auth`
token flows still send bearer tokens over Streamable HTTP). Mandatory mTLS, SigV4, SLIM
MLS, and AMQP broker auth break baseline connectivity before any MCP exchange occurs, so
they must be configured at the transport boundary.

SEP-3371's deferred HTTP middleware follow-up remains useful for customizing **within**
Streamable HTTP (such as OAuth extensions or Server Card routes). However, HTTP
middleware varies across web frameworks, complicates connection-level requirements like
mTLS, and does not apply to non-HTTP transports such as gRPC, AMQP, or SLIM.

#### 4. Why not run a local sidecar or gateway proxy?

Sidecars such as Envoy or `aws/mcp-proxy-for-aws` fit some container deployments, but
they cannot run in edge runtimes (Cloudflare Workers), browsers, mobile apps, or
embedded agents. Even where available, they add an extra process, an extra network hop,
and double serialization. They can also break end-to-end semantics such as AMQP broker
acknowledgements, gRPC deadlines and cancellation, and native workload identity.

#### 5. How do proxies, gateways, and debugging tools work without JSON-RPC on the wire?

Mapping every transport to the four SEP-3498 message types gives gateways one canonical
semantic target instead of pairwise translators between every transport pair. Gateways
bridge MCP semantics across transports while handling auth and delivery guarantees on
each side. JSON-RPC also remains a valid wire encoding, so existing JSON-RPC tools keep
working on standard and JSON-RPC custom transports.

## Backward Compatibility

- **Standard transport wire compatibility:** Standard transports (`stdio` and Streamable
  HTTP) do not change on the wire. Existing clients and servers continue to interoperate
  unchanged.
- **Existing JSON-RPC custom transports:** Existing JSON-RPC custom transports remain
  wire-compatible because JSON-RPC is one valid mapping of the SEP-3498 Data Model.
- **SDK API compatibility:** Stable Tier 1 SDKs (`>= 1.0.0`) remain exempt from
  `SEP-2598` checks until their next breaking major release after activation. SDKs may
  introduce the `SEP-2598` transport interface additively in a minor release and
  deprecate legacy JSON-RPC interfaces in parallel.
- **Application compatibility:** Applications using standard transports require no
  changes to MCP call sites.

## Security Implications

- **Trusted identity isolation:** Verified peer identity (such as mTLS certificates,
  SigV4 principals, or workload identity) travels only in the SDK's trusted per-exchange
  context and stays strictly isolated from untrusted `metadata.meta` (`clientInfo`,
  `serverInfo`). Where intermediaries exist, transports should distinguish authenticated
  hops (proxies or brokers) from authenticated callers.
- **Transport-layer security and no silent downgrade:** Custom transports own their peer
  authentication, confidentiality, and integrity guarantees and should document their
  threat model. Clients should never silently fall back from a configured transport or
  authentication profile to a weaker one. Custom transports profiling Streamable HTTP
  should preserve its origin and DNS-rebinding protections.
- **Untrusted wire input:** Matching SEP-3498, custom transports validate
  wire-to-data-model translations and isolate per-exchange routing state. Transports
  parsing untrusted wire input should also enforce framing, size, and nesting limits
  during decoding before invoking SDK core.
- **Gateways and async brokers:** Gateways bridging different transports should
  authenticate each side independently and authorize callers before using upstream
  credentials to prevent confused-deputy escalation. Brokered or at-least-once
  transports (such as AMQP) introduce replay risks for non-idempotent tool calls and
  should document trust boundaries and mitigations.
- **Third-party package trust:** Transport implementations run as trusted application
  code with full access to protocol payloads and credentials. Applications should
  install only trusted transport packages.

## Reference Implementation and Conformance

### Conformance Strategy

Under
[SEP-2484](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2484-conformance-tests-required-for-final-seps.md),
wire-level conformance scenarios apply only to SEPs that introduce or change observable
protocol behavior on standard transports. This SEP does not alter `stdio` or Streamable
HTTP wire formats, and the `SEP-2598` transport interface is an in-process SDK API
(matching SEP-3371). It is therefore exempt from requiring a new wire-level conformance
scenario before `Final`.

Compliance is verified through three mechanisms:

1. **SDK Working Group API checklist:** Matching SEP-3371, the SDK Working Group
   verifies public client and server transport interfaces and documentation at Tier 1
   promotion and at qualifying breaking major releases.
2. **Standard-transport dogfooding (`SHOULD`):** Routing built-in `stdio` and Streamable
   HTTP transports through the public `SEP-2598` interface lets the existing
   [MCP Conformance Suite](https://github.com/modelcontextprotocol/conformance) exercise
   it continuously without a bespoke cross-language test harness.
3. **In-SDK transport tests (`SHOULD`):** Each Tier 1 SDK **SHOULD** include tests in
   its own repository that plug an in-memory or non-JSON-RPC test transport through its
   public `SEP-2598` client and server entry points. These tests should cover unary
   calls, concurrent exchanges, notification ordering, cancellation, error responses,
   `metadata.meta` preservation, and trusted peer context.

### Prototypes and Reference Implementations

Before this SEP reaches `Accepted`, at least one Tier 1 SDK prototype must demonstrate
**both** client and server roles through public entry points. The prototype must run
both a standard transport and a custom transport, exercising concurrent exchanges,
notification ordering, cancellation, trusted peer context, and error handling.

Existing community transport implementations provide concrete validation targets for
this interface, including
[amazon-mq/mcp-amqp-transport](https://github.com/amazon-mq/mcp-amqp-transport),
[agntcy/slim-mcp-python](https://github.com/agntcy/slim-mcp-python), and community gRPC
MCP transports.

## Appendix A: Survey of Existing SDK Transport Interfaces

All ten official MCP SDKs (plus community frameworks such as FastMCP) already contain a
transport abstraction. The table below summarizes the current state across official SDKs
(tiers per [official SDK listing](https://modelcontextprotocol.io/docs/2026-07-28/sdk)).

Note that
[transports-wg#53](https://github.com/modelcontextprotocol/transports-wg/pull/53)
surveyed how easily existing SDKs could expose a _JSON-RPC-preserving_ transport
interface. Adopting an _exchange-scoped SEP-3498_ interface requires additional
migration work in most SDKs to decouple public transport types from JSON-RPC frames and
legacy session IDs.

| SDK        | Tier   | Existing Interface Source                                                                                                                                                                                                                                                            | Role Coverage                              | Current Coupling                                                               | Migration to `SEP-2598` Exchange Interface                                            |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| TypeScript | Tier 1 | [`transport.ts`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/core-internal/src/shared/transport.ts), [`perRequestTransport.ts`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/server/src/server/perRequestTransport.ts)    | Client and server (split shapes)           | Internal package (`core-internal`) and JSON-RPC messages                       | Medium: promote public exchange-scoped contract and unify per-request server dispatch |
| Python     | Tier 1 | [`_transport.py`](https://github.com/modelcontextprotocol/python-sdk/blob/main/src/mcp/client/_transport.py)                                                                                                                                                                         | Client private, server dispatcher internal | Private-prefixed client interface and JSON-RPC streams                         | Medium: expose public exchange-scoped client and server interfaces                    |
| Go         | Tier 1 | [`transport.go`](https://github.com/modelcontextprotocol/go-sdk/blob/main/mcp/transport.go)                                                                                                                                                                                          | Client and server                          | Public `Transport`/`Connection` coupled to `jsonrpc.Message` and `SessionID()` | Medium: add `SEP-2598` interface alongside legacy JSON-RPC interface                  |
| C#         | Tier 1 | [`IClientTransport.cs`](https://github.com/modelcontextprotocol/csharp-sdk/blob/main/src/ModelContextProtocol.Core/Client/IClientTransport.cs), [`ITransport.cs`](https://github.com/modelcontextprotocol/csharp-sdk/blob/main/src/ModelContextProtocol.Core/Protocol/ITransport.cs) | Client and server                          | Public interfaces coupled to JSON-RPC messages                                 | Medium: add `SEP-2598` interface and preserve stateless ASP.NET Core hosting          |
| Rust       | Tier 1 | [`transport.rs`](https://github.com/modelcontextprotocol/rust-sdk/blob/main/crates/rmcp/src/transport.rs)                                                                                                                                                                            | Client and server                          | Public `Transport` trait coupled to JSON-RPC frames (`rmcp` v3.x)              | Low–Medium: add `SEP-2598` trait additively in v3.x or at next breaking major (v4)    |
| Ruby       | Tier 1 | [`transport.rb`](https://github.com/modelcontextprotocol/ruby-sdk/blob/main/lib/mcp/transport.rb)                                                                                                                                                                                    | Client public, server coupled to Rack      | JSON-RPC request/response on client, Rack-coupled server                       | Medium: expose symmetric exchange-scoped client and server interfaces                 |
| Java       | Tier 2 | [`McpTransport.java`](https://github.com/modelcontextprotocol/java-sdk/blob/main/mcp-core/src/main/java/io/modelcontextprotocol/spec/McpTransport.java)                                                                                                                              | Client and server                          | Public interfaces coupled to JSON-RPC                                          | Medium: adapt transport SPI to `SEP-2598` exchanges                                   |
| Kotlin     | Tier 3 | [`AbstractTransport.kt`](https://github.com/modelcontextprotocol/kotlin-sdk/blob/main/kotlin-sdk-core/src/commonMain/kotlin/io/modelcontextprotocol/kotlin/sdk/shared/AbstractTransport.kt)                                                                                          | Client and server                          | Abstract class coupled to JSON-RPC messages                                    | Low–Medium: align with `SEP-2598` exchanges                                           |
| Swift      | Tier 3 | [`Transport.swift`](https://github.com/modelcontextprotocol/swift-sdk/blob/main/Sources/MCP/Base/Transport.swift)                                                                                                                                                                    | Client and server                          | Public `Transport` protocol coupled to raw message bytes                       | Low–Medium: lift boundary to `SEP-2598` exchanges                                     |
| PHP        | Tier 3 | [`TransportInterface.php`](https://github.com/modelcontextprotocol/php-sdk/blob/main/src/Server/Transport/TransportInterface.php)                                                                                                                                                    | Server interface public                    | Coupled to JSON-RPC server loop                                                | Medium: align client and server interfaces with `SEP-2598` exchanges                  |
