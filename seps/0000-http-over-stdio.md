# SEP-0000: HTTP/2 over STDIO

- **Status**: Draft
- **Type**: Standards Track
- **Created**: 2026-12-07
- **Author(s)**: Kurtis Van Gent (@kurtisvg), Mark Roth (@markdroth), Shaun Smith (@evalstate),
  Kryspin Ziemski (@kziemski), Stephen Halter (@halter73), Luca Chang (@LucaButBoring),
  Debanshu Das (@debanshd), Marcelo Trylesinski (@Kludex)
- **Sponsor**: Kurtis Van Gent (@kurtisvg), on behalf of the Transports Working Group
- **PR**: Not yet submitted
- **Discussion**: https://github.com/modelcontextprotocol/transports-wg/pull/79
- **Related**:
  - [HTTP over STDIO problem statement](https://github.com/modelcontextprotocol/transports-wg/blob/main/proposals/http-over-stdio/problem-statement.md)
  - [Compare HTTP over STDIO communication channels](https://github.com/modelcontextprotocol/transports-wg/blob/main/proposals/http-over-stdio/communication-channel-decision.md)
  - [Propose HTTP over STDIO negotiation](https://github.com/modelcontextprotocol/transports-wg/pull/66)
  - [Separating Data Model from Transport Representation](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3498)
    (`SEP-3498`)
  - [Transport-Native Trace Context Propagation](https://github.com/modelcontextprotocol/transports-wg/pull/56)

## Abstract

This SEP updates the MCP `stdio` transport to use HTTP/2 over `stdin` and `stdout`
instead of the existing newline-delimited JSON-RPC (`legacy STDIO`). Clients and servers
exchange JSON-RPC messages inside cleartext HTTP/2 frames over the subprocess's
inherited pipes. This aligns the `stdio` transport to more similar HTTP headers, status
codes, and other HTTP patterns as `streamable-http`. This SEP also defines a
discovery-based startup handshake so existing `stdio` configurations adopt HTTP/2
without manual edits.

This SEP minimizes the differences between `stdio` and `streamable-http`, but it does
not collapse MCP into one transport. At least four meaningful differences remain:

- Local subprocess lifecycle and `stderr` logging versus network connections.
- Inherited pipes versus network listeners, TLS, and `Origin` checks.
- Mandatory HTTP/2 (`RST_STREAM`) on `stdio` versus negotiated HTTP/1.1 or HTTP/2 on the
  network.
- Startup framing negotiation on `stdio` versus direct HTTP requests on the network.

Other differences may also emerge as each transport evolves. Moving `stdio` onto HTTP/2
still reduces divergence enough to make feature parity easier to specify, implement, and
test.

## Motivation

### Cost of Transport Divergence

MCP currently maintains two standard transports: `stdio` for local servers and
`streamable-http` for remote ones. Every protocol change must account for both
transports, which adds design, implementation, and testing work for protocol maintainers
and SDK authors.

The differences go beyond how bytes travel on the wire:

- **Cancellation:** Legacy STDIO cancels an in-flight request by sending a JSON-RPC
  `notifications/cancelled` notification. `streamable-http` cancels a request by closing
  its response stream. SDKs must map both mechanisms to the same application behavior.
- **Metadata representation:** Legacy STDIO has no transport headers, so it stores
  protocol metadata inside JSON-RPC `_meta` fields. `streamable-http` carries metadata
  in HTTP headers. This causes problems such as
  [Transport-Native Trace Context Propagation](https://github.com/modelcontextprotocol/transports-wg/pull/56),
  where tracing proxies can update `traceparent` and `tracestate` headers without
  rewriting copies in `params._meta`, which causes mismatches or forces proxies to
  rewrite JSON bodies.
- **Concurrency and correlation:** Legacy STDIO multiplexes messages with a single text
  stream and uses message-level correlation (request id) to match notifications to
  requests. HTTP ties streamed notifications directly to the originating request's
  response stream.
- **Upcoming features:** Features such as streaming tool results would require separate
  chunk delivery, completion, and cancellation rules for legacy STDIO and
  `streamable-http`.

### Requirements for a Local Replacement

Local subprocess execution remains valuable because a client launches a server and talks
to it through inherited pipes without opening a network port. A replacement for legacy
STDIO must meet six requirements described in the
[HTTP over STDIO problem statement](https://github.com/modelcontextprotocol/transports-wg/blob/main/proposals/http-over-stdio/problem-statement.md):

1. Run locally without opening a network port.
2. Preserve legacy STDIO's access model without meaningfully changing the security model.
3. Reuse HTTP semantics so local and remote transports need minimal differences.
4. Support concurrent requests, long-lived streams, and server-initiated messages over
   one subprocess connection so slow responses do not block fast ones.
5. Define startup, framing selection, shutdown, failure handling, and `stderr` logging
   behavior.
6. Remain practical for SDKs across implementation languages.

## Specification

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD
NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be
interpreted as described in [RFC 2119][rfc2119] and [RFC 8174][rfc8174] when, and only
when, they appear in all capitals.

### Scope, Versioning, and Data Model

Starting in protocol revision `2027-03-30`, HTTP/2 over STDIO **replaces** legacy STDIO
behavior as the MCP `stdio` transport, and `notifications/cancelled` is removed from the
core protocol (retained only for `2026-07-28` and earlier legacy STDIO in Backward
Compatibility). Wire messages MUST use full revision identifiers (`2025-11-25`,
`2026-07-28`, and `2027-03-30`).

This specification uses three terms consistently:

- **Legacy STDIO:** Existing, newline-delimited JSON-RPC over `stdin` and `stdout`, as
  defined for protocol revisions `2026-07-28` and earlier.
- **HTTP/2 over STDIO:** JSON-RPC messages carried in cleartext HTTP/2 frames over
  `stdin` and `stdout`, with MCP metadata in HTTP headers.
- **Discovery probe:** The `server/discover` request sent over legacy STDIO using
  `2026-07-28` so multi-version peers can determine mutually supported revisions.

This SEP depends on the transport-independent data model in [SEP-3498: Separating Data
Model from Transport Representation][sep-3498]. The **Transport Specification** below
defines the `2027-03-30` `stdio` binding in `SEP-3498`'s format.

#### Out of Scope

- **HTTP authentication on `stdio`:** This SEP does not support HTTP authentication
  (such as `Authorization` headers or OAuth flows and resource indicators) on `stdio`
  pipes. A future SEP may define local authentication.
- **Metadata deduplication:** Removing duplicated transport metadata from JSON-RPC
  `_meta` fields (such as `params._meta["io.modelcontextprotocol/protocolVersion"]`) is
  out of scope. This SEP keeps the same header and `_meta` encoding as `streamable-http`
  so a separate SEP can remove duplicates across both transports.

### Transport Specification

#### HTTP/2 Pipe Profile

1. **Single HTTP/2 connection:** The client writes to the server's `stdin` and reads
   from the server's `stdout`. Together, `stdin` (client to server) and `stdout` (server
   to client) form one cleartext HTTP/2 ([RFC 9113][rfc9113]) connection. All RFC 9113
   requirements apply except for the explicit rules below.
2. **Starting HTTP/2:** The client starts HTTP/2 (either directly at launch or after
   [Startup Negotiation](#startup-negotiation)) by sending the [RFC 9113 Section
   3.4][rfc9113-3.4] 24-byte connection preface (`PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n`)
   followed by a `SETTINGS` frame. After validating the complete preface, the server
   sends its `SETTINGS` frame, and both peers acknowledge each other's settings. From
   that point on, clients and servers MUST NOT write anything other than HTTP/2 frames
   to `stdin` and `stdout`.
3. **Logging on `stderr`:** The server MAY write UTF-8 logging and diagnostic strings to
   `stderr`. The client MAY capture, forward, or ignore `stderr`. The client MUST NOT
   parse `stderr` as protocol traffic and SHOULD NOT assume `stderr` output indicates an
   error.
4. **No server push or server-opened streams:** The client MUST include
   `SETTINGS_ENABLE_PUSH = 0` ([RFC 9113 Section 6.5.2][rfc9113-6.5.2]) in its initial
   `SETTINGS` frame. The server MUST NOT send `PUSH_PROMISE` frames and MUST NOT open
   HTTP/2 streams.
5. **Concurrency:** Only the client opens HTTP/2 streams: one for each in-flight MCP
   request (including `subscriptions/listen` calls). Servers SHOULD allow the client to
   keep enough streams open concurrently for parallel requests alongside long-lived
   streams (for example, advertising at least `100` in `SETTINGS_MAX_CONCURRENT_STREAMS`,
   matching RFC 9113's recommendation). Because active `subscriptions/listen` streams
   count toward that limit, clients SHOULD keep stream slots available for ordinary
   requests rather than filling every slot with long-lived streams.
6. **Request target and HTTP methods:**
   - Clients MUST send every request as an HTTP `POST` to `http://mcp.stdio.invalid/`,
     and servers MUST accept it. On the HTTP/2 wire, this sets `:method = POST`,
     `:scheme = http`, `:authority = mcp.stdio.invalid`, and `:path = /` ([RFC 9113
     Section 8.3.1][rfc9113-8.3.1]).
   - Servers MUST reject methods other than `POST` with HTTP `405 Method Not Allowed`,
     paths other than `/` with HTTP `404 Not Found`, and unexpected scheme or host
     values with HTTP `400 Bad Request`. None of these HTTP-level rejections include a
     JSON-RPC body.
   - `mcp.stdio.invalid` is a non-network placeholder host ([RFC 6761 Section
     6.4][rfc6761-6.4]) and MUST NOT trigger a network connection. Browser `Origin` and
     DNS-rebinding `Host` checks do not apply to inherited pipes.

#### Encoding

HTTP/2 over STDIO defines its own wire translation from the `SEP-3498` data model so
`stdio` and `streamable-http` can evolve independently, while keeping the JSON-RPC body
and header mapping aligned with `SEP-3498`'s `streamable-http` binding. Existing
JSON-RPC envelope requirements (including request and response `id` handling) follow the
`streamable-http` wire schema; JSON-RPC `id` values are independent of HTTP/2 stream
IDs. Each client request (or extension-permitted notification) MUST be sent on a new
HTTP/2 `POST` stream carrying one UTF-8 JSON-RPC 2.0 object in its `DATA` payload,
ending with `END_STREAM`.

##### JSON-RPC Body Fields

Implementations MUST set these fields from the `SEP-3498` data model, transport state,
or fixed values below. Copy `payload` first, then add target and metadata fields.

| JSON-RPC field                                            | Source or fixed value                | When to set                                       |
| --------------------------------------------------------- | ------------------------------------ | ------------------------------------------------- |
| `jsonrpc`                                                 | Fixed: `"2.0"`                       | Every message                                     |
| `method`                                                  | `method`                             | Requests and notifications                        |
| `params`                                                  | Copy of `payload`                    | Requests; notifications when `payload` is defined |
| `params.name`                                             | `name`                               | `tools/call`, `prompts/get`                       |
| `params.uri`                                              | `name`                               | `resources/read`                                  |
| `params._meta`                                            | Copy of `metadata.meta`              | Requests; notifications when metadata is present  |
| `params._meta["io.modelcontextprotocol/protocolVersion"]` | `protocolVersion`                    | Every request                                     |
| `params._meta["io.modelcontextprotocol/subscriptionId"]`  | Subscription ID from transport state | Subscription notifications that require it        |
| `result`                                                  | Copy of `payload`                    | Successful responses                              |
| `result._meta`                                            | Copy of `metadata.meta`              | Successful responses when metadata is present     |
| `result._meta["io.modelcontextprotocol/subscriptionId"]`  | Subscription ID from transport state | Subscription results that require it              |
| `error`                                                   | `payload`                            | Error responses                                   |

1. **Target fields:** For `tools/call`, `prompts/get`, and `resources/read`, require a
   string `name` and reject a duplicate target field in `payload`. Other methods omit
   `name` unless they define a mapping for it. Other payload fields keep their names
   (for example, `payload.arguments` becomes `params.arguments`).
2. **Subscription IDs:** Restore subscription IDs from transport state at the locations
   in the table.
3. **Absent versus empty fields:** Preserve absent versus empty parameters and metadata.
   Omit absent fields rather than replacing them with `null`. Preserve error `data`,
   allowed extension fields, and nested metadata. Reject conflicting copies of moved
   fields and missing or mismatched required routing state.
4. **Active-framing version binding:** Every HTTP/2 MCP request MUST carry a protocol
   revision that supports HTTP/2 over STDIO (`2027-03-30` or newer) in both
   `mcp-protocol-version` and `params._meta["io.modelcontextprotocol/protocolVersion"]`.
   This rule applies after direct HTTP/2 startup as well as after discovery-based
   upgrade. Version retries on an HTTP/2 connection MUST select only revisions valid on
   HTTP/2.

##### HTTP Request Headers

Implementations MUST set these lowercase HTTP/2 request headers from the data model or
fixed values below:

| HTTP header            | Source or fixed value                                                                                                       | When to set                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `content-type`         | Fixed: `application/json`                                                                                                   | Every request                                                     |
| `accept`               | Fixed: `application/json, text/event-stream`                                                                                | Every request                                                     |
| `mcp-protocol-version` | `protocolVersion`                                                                                                           | Every request                                                     |
| `mcp-method`           | `method`                                                                                                                    | Every request                                                     |
| `mcp-name`             | `name`                                                                                                                      | `tools/call`, `prompts/get`, `resources/read`                     |
| `mcp-param-{name}`     | Value at the annotated property path in `payload.arguments` (`{name}` comes from `x-mcp-header` in the tool's input schema) | `tools/call`, when the annotated argument is present and non-null |

Parameter extraction, omitted or `null` values, string conversion, Base64 encoding, and
`x-mcp-header` tool validation MUST follow the pinned [header encoding
rules][http-header-rules]. Capabilities and client identity stay in `params._meta` and
have no header mapping.

#### Decoding

Implementations MUST decode HTTP/2 over STDIO messages using these steps:

1. **Validate the HTTP request target and parse the body:** Validate the HTTP method and
   request target (see HTTP/2 Pipe Profile). Parse the JSON-RPC 2.0 object, validate
   `jsonrpc: "2.0"` and the message schema, and identify the message type from the
   envelope. Copy `method` for requests and notifications, and discard `jsonrpc`. For an
   `application/json` response, parse one JSON object. For a `text/event-stream`
   response, parse each SSE event's `data` field as one JSON-RPC message and ignore SSE
   comments.
2. **Validate MCP request headers against the body:** On incoming requests, decode
   required MCP headers (`mcp-protocol-version`, `mcp-method`, `mcp-name`, and any
   `mcp-param-{name}`) and check them against the body before dispatch. Missing,
   malformed, or mismatched required MCP headers produce HTTP `400` and `HeaderMismatch`
   (`-32020`). Headers MUST NOT override body values. Reject other request errors using
   the status table below.
3. **Extract version and target fields:** On requests, extract
   `params._meta["io.modelcontextprotocol/protocolVersion"]` into `protocolVersion`.
   Extract `params.name` into `name` for `tools/call` and `prompts/get`, and extract
   `params.uri` into `name` for `resources/read`. Require a string target for those
   three methods. Each mirrored value becomes one data-model field.
4. **Associate by HTTP/2 stream:** Associate responses and notifications with the
   request whose HTTP/2 stream carries them. Extract subscription IDs into transport
   state.
5. **Reconstruct metadata and payload:** Move the remaining message-level `_meta` fields
   into `metadata.meta` and the remaining `params` or `result` fields into `payload`.
   For errors, use `error` as `payload`. Missing parameters become undefined, and empty
   objects stay empty. Preserve error `data`, allowed extension fields, and nested
   metadata.
6. **Recover exchange-scoped metadata:** Get response `method` and `protocolVersion`
   (and notification `protocolVersion`) from the HTTP/2 exchange state. Do not default
   an unknown version to the latest. Errors generated before a valid request is
   available may have an unknown method or version.

JSON-RPC payload errors fail only that exchange and MUST NOT trigger an HTTP/2
connection error.

| Condition                                    | HTTP status              | JSON-RPC error code                          |
| -------------------------------------------- | ------------------------ | -------------------------------------------- |
| Unsupported HTTP method (not `POST`)         | `405 Method Not Allowed` | None (empty or non-JSON-RPC body)            |
| Unsupported path (not `/`)                   | `404 Not Found`          | None (empty or non-JSON-RPC body)            |
| Invalid scheme or host                       | `400 Bad Request`        | None (empty or non-JSON-RPC body)            |
| Missing, malformed, or mismatched MCP header | `400 Bad Request`        | `HeaderMismatch` (`-32020`)                  |
| Unsupported protocol version                 | `400 Bad Request`        | `UnsupportedProtocolVersionError` (`-32022`) |
| Unknown RPC method                           | `404 Not Found`          | `MethodNotFound` (`-32601`)                  |

##### Annotated Example: `tools/call`

Client sends a `tools/call` request on HTTP/2 stream 1:

```text
HEADERS (stream 1, END_HEADERS)
  :method: POST
  :scheme: http
  :authority: mcp.stdio.invalid
  :path: /
  content-type: application/json
  accept: application/json, text/event-stream
  mcp-protocol-version: 2027-03-30
  mcp-method: tools/call
  mcp-name: get_weather

DATA (stream 1, END_STREAM)
  {
    "jsonrpc": "2.0",
    "id": 42,
    "method": "tools/call",
    "params": {
      "name": "get_weather",
      "arguments": { "city": "Seattle" },
      "_meta": {
        "io.modelcontextprotocol/protocolVersion": "2027-03-30",
        "io.modelcontextprotocol/clientCapabilities": {}
      }
    }
  }
```

Server replies with a single JSON response on stream 1 (or streams progress
notifications and the final response as `text/event-stream` SSE events):

```text
HEADERS (stream 1, END_HEADERS)
  :status: 200
  content-type: application/json

DATA (stream 1, END_STREAM)
  {
    "jsonrpc": "2.0",
    "id": 42,
    "result": {
      "resultType": "complete",
      "content": [{ "type": "text", "text": "52F and cloudy" }]
    }
  }
```

#### Exchange Behavior

1. **HTTP exchange rules:** HTTP/2 over STDIO follows the same request/response exchange
   rules as the pinned [`streamable-http` specification][http-spec] (**Sending
   Messages**, **Receiving Messages**, and **Request Metadata**, excluding network
   Backward Compatibility) unless otherwise noted. Servers return one response as
   `application/json`, or send request-scoped notifications and the final response as
   `text/event-stream` SSE events. If an extension permits client notification `POST`
   requests, HTTP `202 Accepted` with an empty body MUST NOT produce an `MCPResponse`.
2. **Server-initiated messages:** Because the server MUST NOT open HTTP/2 streams, all
   server-to-client messages travel on client-opened streams:
   - Request-scoped notifications travel as SSE events on the originating request's
     `text/event-stream` response stream.
   - Subscription notifications travel on an open `subscriptions/listen` response
     stream.
   - MRTR input requests stay inside response payloads per `SEP-3498`.
   - This revision defines no independent server-initiated wire requests.
3. **Stream completion versus cancellation:**
   - **Normal completion:** A server ends a normal request by sending its final JSON-RPC
     response followed by `END_STREAM`. A server ends a `subscriptions/listen` stream
     gracefully by sending a `SubscriptionsListenResult` (`resultType: "complete"`,
     carrying `io.modelcontextprotocol/subscriptionId` in `_meta`) followed by
     `END_STREAM`, per the pinned [Subscriptions specification][subscriptions-spec].
     Neither normal completion nor graceful subscription closure is cancellation.
   - **Client cancellation:** Closing a request's response stream signals cancellation
     (`SEP-3498`). While the stream state permits it, the client cancels an in-flight
     request or an active `subscriptions/listen` stream by sending `RST_STREAM` with
     error code `CANCEL` (`0x8`, [RFC 9113 Section 6.4][rfc9113-6.4]).
   - **Removal of `notifications/cancelled`:** Because both `streamable-http` and
     HTTP/2 over STDIO cancel requests by closing the HTTP stream,
     `notifications/cancelled` is removed from `2027-03-30` (moving to legacy STDIO
     backward compatibility in `basic/patterns/cancellation.mdx` and
     `basic/transports/stdio.mdx`). Clients and servers MUST NOT send
     `notifications/cancelled` over HTTP/2, and neither peer sends `SEP-3498`'s optional
     cancellation `reason` on the wire.
   - **Server handling of cancellation:** Upon receiving `RST_STREAM`, the server SHOULD
     stop work on that request as soon as practical (matching `streamable-http`) and
     MUST NOT send further application messages for that stream. If a server must
     abruptly abort an open stream without a JSON-RPC error response, it resets the
     stream with an appropriate HTTP/2 error code (such as `INTERNAL_ERROR` or
     `REFUSED_STREAM`).

#### Process Lifecycle and Failure Handling

1. **Graceful client shutdown:** Closing `stdin` (EOF) is the primary, portable graceful
   shutdown signal for local `stdio` servers. To shut down cleanly, the client SHOULD:
   1. Stop admitting new local MCP requests and optionally wait up to a bounded drain
      timeout for active streams to finish.
   2. Cancel any remaining active streams with `RST_STREAM` (`CANCEL`) and close the
      server's `stdin`.
   3. Wait up to a bounded exit timeout for the subprocess to exit. If the server does
      not exit in time, forcibly terminate it using the OS mechanism (`SIGTERM` followed
      by `SIGKILL` on POSIX, or `TerminateProcess` / Job Objects on Windows).
   4. Keep reading (or draining) `stdout` and any piped `stderr` until the subprocess
      exits. If the client stops reading while waiting for exit, a server flushing final
      responses or shutdown logs can block on a full OS pipe buffer.
2. **Graceful server shutdown:** To initiate shutdown, the server SHOULD follow RFC
   9113's graceful `GOAWAY` pattern: send `GOAWAY` (`NO_ERROR`) advertising the highest
   client stream ID it might process, finish or reset active streams, close `stdout`,
   and exit cleanly. When the server receives `stdin` EOF, it MUST finish or reset
   remaining streams and exit promptly.
3. **Retry safety ([RFC 9113 Sections 6.8 and 8.7][rfc9113-8.7]):** Only a
   **server-sent** `GOAWAY` (with `last_stream_id` set to the highest client stream the
   server might have passed to application handling) or a server-sent `RST_STREAM` with
   `REFUSED_STREAM` (`0x7`) guarantees that a request was not processed. Clients MAY
   safely retry those unprocessed requests on a new subprocess. Unexpected `stdout` EOF
   or a non-zero exit does not prove whether an in-flight request ran, so clients MUST
   NOT automatically replay requests whose outcome is unknown.
4. **Framing and process failures:** Implementations MUST end the connection (the client
   shuts down the subprocess; the server closes `stdout` and exits) and fail startup or
   any unfinished streams upon any of these failures:
   - Invalid or truncated HTTP/2 prefaces (after deadline expiry or byte mismatch).
   - HTTP/2 startup timeouts or HTTP/2 connection errors.
   - Unexpected EOF on `stdin` or `stdout` (outside graceful shutdown), broken pipes, or
     non-zero process exits.

### Summary of Differences from `streamable-http`

| Area                          | HTTP/2 over STDIO                                                       | `streamable-http`                                               |
| ----------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------- |
| Lifecycle and logging         | Subprocess `stdin` and `stdout` pipes, plus `stderr` for server logging | Network sockets and HTTP endpoints (host-managed logging)       |
| Access and security           | Inherited pipes, no `Origin` check, no HTTP auth in this SEP            | Network listeners, TLS, `Origin` check, and HTTP auth           |
| HTTP version and cancellation | Mandatory HTTP/2 (`RST_STREAM` with `CANCEL`)                           | Negotiated HTTP/1.1 (close connection) or HTTP/2 (`RST_STREAM`) |
| Startup                       | Direct prior knowledge or discovery upgrade                             | Direct network HTTP requests                                    |

SDKs SHOULD hide HTTP/2 framing, stream management, and pipe-level shutdown details
behind the same transport abstraction used for `streamable-http`. Applications still see
subprocess-specific concerns: launching the command, handling `stderr` logs, and
recovering from subprocess exit.

### Startup Negotiation

Existing `stdio` client configurations adopt HTTP/2 over STDIO automatically on the same
subprocess pipes, without restarting compatible servers. Multi-version clients SHOULD
probe each running server process rather than relying on cached discovery results from
earlier launches. During startup (until its first solicited response or `SETTINGS`
frame), the server MUST NOT write unsolicited bytes to `stdout`.

#### Server Startup

Every server supporting `2027-03-30` MUST listen on `stdin` for a 24-byte HTTP/2 client
connection preface at two points only:

1. **Byte zero** (before any legacy JSON-RPC message arrives).
2. **Immediately after the first valid legacy JSON-RPC request** (after its trailing
   `LF`, `0x0A`, before any second legacy message arrives).

Once a second legacy JSON-RPC message arrives, the server stops listening for an HTTP/2
preface and MUST NOT switch to HTTP/2 afterward (multi-version servers remain on legacy
STDIO for the connection's lifetime).

How a server responds to legacy JSON-RPC requests depends on whether it also supports
older revisions:

- **`2027-03-30`-only servers:** MUST reject any legacy JSON-RPC request (including
  `server/discover` and `initialize`) with
  [`UnsupportedProtocolVersionError`][version-error] (`-32022`), listing `2027-03-30` in
  `error.data.supported`, and MUST NOT switch framing until a valid HTTP/2 preface
  arrives.
- **Multi-version servers (`2027-03-30` and earlier revisions):** Serve legacy STDIO
  requests for their supported older revisions and include `2027-03-30` in
  `supportedVersions` on `server/discover` (when `2026-07-28` is supported). Unsupported
  legacy requests (such as `initialize` when `2025-11-25` is unsupported) MUST be
  rejected with `-32022`, listing all supported versions in `error.data.supported`.

#### Client Startup

Clients take one of two startup paths depending on the revisions they support:

- **Direct HTTP/2 (`2027-03-30`-only clients):** A client supporting only `2027-03-30`
  SHOULD skip discovery and send the 24-byte HTTP/2 preface and `SETTINGS` frame first.
  It MUST enforce a bounded deadline for the server's complete initial `SETTINGS` frame:
  if non-HTTP/2 bytes arrive first, shut down the subprocess and report version
  incompatibility; if the deadline expires, shut down the subprocess and report a
  startup timeout.
- **Discovery probe (multi-version clients):** A client supporting both `2027-03-30` and
  an older revision SHOULD start by sending a legacy JSON-RPC `server/discover` request
  using `2026-07-28` rather than sending the HTTP/2 preface first, because preface bytes
  prevent same-pipe fallback to legacy STDIO. The client checks for mutually supported
  revisions in `supportedVersions` (on a `DiscoverResult`) or `error.data.supported` (on
  `-32022`), picking the newest (`2027-03-30`, then `2026-07-28`, then `2025-11-25`), or
  shuts down the subprocess and reports version incompatibility if none match.

```mermaid
flowchart TD
    Start{"Client supports<br/>older revisions?"}

    subgraph Existing["Existing legacy STDIO handshake (2026-07-28 / 2025-11-25)"]
        Discover["Send server/discover (2026-07-28)"] --> Outcome{"Discovery outcome"}
        Outcome -->|"2026-07-28 (newest mutual)"| LegacyStateless["Continue stateless legacy STDIO<br/>(2026-07-28)"]
        Outcome -->|"2025-11-25 eligible:<br/>2025-11-25, other error, or timeout"| Init["Fallback: send initialize (2025-11-25)"]
        Init -->|"Valid InitializeResult"| LegacyStateful["Send notifications/initialized<br/>(locked to 2025-11-25)"]
    end

    subgraph HTTP2["New: HTTP/2 over STDIO (2027-03-30)"]
        Preface["Client sends 24-byte HTTP/2 preface + SETTINGS"] --> Settings["Server sends SETTINGS; both acknowledge"]
        Settings --> Active["Run MCP over HTTP/2 (2027-03-30)"]
    end

    Fail["Shut down subprocess & report failure"]

    Start -->|"Yes (multi-version)"| Discover
    Start -->|"No (2027-03-30 only)"| Preface
    Outcome -->|"2027-03-30 (result or -32022)"| Preface
    Outcome -->|"Incompatible, other modern error,<br/>or timeout (no 2025-11-25)"| Fail
    Init -->|"Error or timeout"| Fail
    Preface -->|"Non-HTTP/2 bytes or timeout"| Fail

    style Existing fill:transparent,stroke:#6b7280,stroke-dasharray:5 5
    style HTTP2 fill:transparent,stroke:#2563eb,stroke-width:2px
```

There is no separate upgrade RPC. Advertising `2027-03-30` in `supportedVersions` (on a
`DiscoverResult`) or `error.data.supported` (on `-32022`) in response to the first valid
legacy JSON-RPC request commits the server to accepting the HTTP/2 preface immediately
after that request, and sending the preface commits the switch.

#### Switching from Legacy STDIO to HTTP/2

1. **Client readiness:** Before sending any byte of the HTTP/2 preface, the client MUST
   finish consuming the response to its initial discovery probe and MUST NOT send a
   second legacy JSON-RPC message first. After sending the preface, the client MUST
   enforce a bounded deadline for the server's initial `SETTINGS` frame.
2. **Server handoff and preface check:** The server MUST flush the pending legacy
   JSON-RPC response (including its trailing `LF` byte) before switching parsers and
   preserve buffered or partial bytes across handoff. At byte zero or immediately after
   the first valid legacy JSON-RPC request, when buffered bytes could still match either
   JSON-RPC or the 24-byte preface, the server MUST wait for enough bytes (within a
   bounded read timeout) and validate the complete 24-byte preface before sending
   `SETTINGS`; if bytes match neither, the server MUST close `stdout` and exit.
3. **One-way switch:** Once the client sends any byte of the preface, clients and
   servers MUST NOT return to legacy STDIO on those pipes (the server MAY only finish
   flushing legacy responses already pending before the switch). Any preface error,
   truncation, EOF, or HTTP/2 startup failure ends the connection (the client shuts down
   the subprocess; the server closes `stdout` and exits).

#### Fallback to `2025-11-25`

When `server/discover` fails or times out, multi-version clients follow the existing
`2026-07-28` STDIO fallback rules ([`stdio.mdx` Backward Compatibility][stdio-compat]):

- **`-32022` (`UnsupportedProtocolVersionError`):** Clients MUST NOT fall back to
  `initialize`. Check `error.data.supported` and select the newest mutually supported
  revision (upgrading to HTTP/2 if `2027-03-30` is listed); if none match, shut down the
  subprocess and report version incompatibility.
- **Other recognized modern errors** (`-32020`,
  `MissingRequiredClientCapabilityError`): Clients MUST NOT fall back to `initialize`;
  shut down the subprocess and report startup incompatibility.
- **Any other error or discovery timeout:** Clients supporting `2025-11-25` fall back to
  the stateful `initialize` handshake (reusing the running process when possible, or
  restarting with bounded retries if the server exited). Clients without `2025-11-25`
  support shut down the subprocess and report startup failure.
- **Startup-only upgrade:** Servers only listen for an HTTP/2 preface at byte zero or
  immediately after the first valid legacy JSON-RPC request (the startup
  `server/discover` probe). Once a second legacy JSON-RPC message is sent (for example,
  continuing on `2026-07-28` or falling back to `2025-11-25` `initialize`), both peers
  stay on legacy STDIO for the connection's lifetime: the client MUST NOT send an HTTP/2
  preface afterward, and the server MUST treat unexpected preface bytes as a framing
  error and MUST NOT switch.
- **No standardized override:** This SEP does not standardize an environment variable or
  flag to force legacy STDIO or direct HTTP/2; any diagnostic or `initialize`-first
  override is implementation-defined.

## Rationale

### Why HTTP/2

HTTP/2 over STDIO is the only evaluated option that keeps inherited pipes, carries HTTP
semantics, and multiplexes concurrent streams on one subprocess connection. Plain
HTTP/1.1 blocks later responses behind long-lived streams on a single pipe pair. Unix
sockets and Windows named pipes expose local endpoints that other same-user processes
can connect to and add platform and container deployment costs. LSP-style headers add
framing without HTTP status codes, streaming bodies, or flow control. See
[Compare HTTP over STDIO communication channels](https://github.com/modelcontextprotocol/transports-wg/blob/main/proposals/http-over-stdio/communication-channel-decision.md) for
the full evaluation.

The WG also considered HTTP/3 over QUIC (Oct 9, 2026 meeting) and rejected it. QUIC
mandates TLS with no cleartext option, and requiring TLS certificate provisioning for
local subprocess communication would be a major barrier to adoption. Local `stdin` and
`stdout` pipes already provide a reliable, ordered byte stream without TCP, and adding
QUIC introduces unnecessary transport machinery and native library dependencies (such as
`MsQuic`), even though stream-multiplexing efforts such as IETF QUIC-Mux exist.

### Why `POST http://mcp.stdio.invalid/`

HTTP/2 requires a scheme, method, and non-empty path on every request ([RFC 9113 Section
8.3.1][rfc9113-8.3.1]), and standard HTTP libraries expect a hostname in the request
URL. Pinning `POST http://mcp.stdio.invalid/` keeps every client and server aligned:

- **`http` scheme:** Accurately signals cleartext HTTP/2 (no TLS) and works in every
  standard HTTP/2 library without custom scheme hooks. Using `https` would trigger TLS
  code paths, and custom schemes (such as `mcp+stdio`) break standard URL-based HTTP
  clients.
- **`mcp.stdio.invalid` host:** [RFC 6761 Section 6.4][rfc6761-6.4] reserves `.invalid`
  to fail DNS resolution (`NXDOMAIN`) everywhere. Unlike `localhost`,
  `mcp.stdio.invalid` cannot be confused with a local TCP server in logs or proxy rules,
  and a buggy client that falls back to TCP fails closed instead of connecting to local
  port 80. Unlike invented names such as `stdio` or `mcp.stdio`, `.invalid` never leaks
  DNS queries or collides with corporate search domains.
- **`/` path:** A dedicated subprocess pipe hosts only one MCP server, so `/` is the
  smallest valid HTTP/2 path.

### Why Negotiation Instead of `stdio-v2`

- **Automatic negotiation over manual configuration:** In the Oct 16, 2026 WG meeting,
  participants leaned toward automatic startup negotiation over an explicit `stdio-v2`
  transport name (recorded in
  [Record HTTP over STDIO negotiation decision](https://github.com/modelcontextprotocol/transports-wg/pull/61)).
  Requiring users to edit client configurations stalls adoption, increases the risk of
  misconfiguring older servers with `stdio-v2`, and makes it harder to retire legacy
  STDIO later.
- **Reusing `server/discover` and `-32022`:** Following that discussion, the WG designed
  [Propose HTTP over STDIO negotiation](https://github.com/modelcontextprotocol/transports-wg/pull/66).
  Multi-version servers advertise `2027-03-30` in `server/discover` (`supportedVersions`),
  and `2027-03-30`-only servers simply reject any legacy JSON-RPC request with `-32022`
  listing `2027-03-30` in `error.data.supported`. This avoids both a new upgrade RPC and
  a special `2026-07-28` bootstrap handler on `2027-03-30`-only servers.

### Negotiation Safety Choices

- **Reusing `2026-07-28` fallback instead of overlapping startup RPCs:** Relying on the
  existing single-timeout `server/discover` fallback in `stdio.mdx` keeps HTTP/2
  negotiation scoped to the preface switch and avoids adding overlapping startup RPC
  state machines to every SDK.
- **One-way switching:** Returning from binary HTTP/2 framing to newline-delimited
  JSON-RPC on raw pipes would create ambiguous parser states. Making the switch
  irreversible keeps framing transitions clean.
- **Startup-only upgrade:** Requiring servers to listen for the HTTP/2 preface only at
  byte zero and immediately after the first valid legacy JSON-RPC request keeps the
  server parser simple (a single check after the first request before handing off
  permanently to legacy STDIO) and avoids mid-session framing switches or stateful
  session teardown.

## Backward Compatibility

Interoperability across `2027-03-30`, `2026-07-28`, and `2025-11-25` — including direct
HTTP/2 startup, discovery-based upgrades, fallback to stateful `2025-11-25`, and
incompatibility reporting — follows the rules in
[Startup Negotiation](#startup-negotiation).

### Client Configurations and Legacy Mapping

Existing `stdio` client configurations remain valid without user edits. Legacy STDIO
framing, metadata, and `notifications/cancelled` rules remain documented in `SEP-3498`'s
`stdio` section and in the Backward Compatibility sections of `basic/transports/stdio.mdx`
and `basic/patterns/cancellation.mdx` for revisions `2026-07-28` and earlier.

### Migration and Deprecation Path

1. **Automatic migration:** Multi-version clients probe with `server/discover` and
   upgrade compatible servers to HTTP/2 over STDIO automatically.
2. **Direct startup:** Clients that drop older protocol revisions skip legacy discovery
   and send the HTTP/2 client preface immediately.
3. **Future deprecation:** Once ecosystem adoption matures, legacy STDIO and the startup
   `-32022` probe response can enter MCP's formal deprecation timeline. This SEP enables
   future deprecation without deprecating legacy STDIO immediately.

## Security Implications

- **Connection access model:** Inherited `stdin` and `stdout` pipes expose no listening
  network port or shared filesystem socket. This preserves legacy STDIO's connection
  access model.
- **HTTP/2 resource limits:** Implementations SHOULD bound
  `SETTINGS_MAX_CONCURRENT_STREAMS`, `SETTINGS_MAX_HEADER_LIST_SIZE`,
  `SETTINGS_HEADER_TABLE_SIZE`, per-stream receive buffers, and startup deadlines. These
  limits protect peers against misbehaving local processes, unbounded stream creation,
  HPACK memory growth, slow-consumer buffer growth, and oversized Base64 `mcp-param-*`
  headers.
- **Headers, `Origin`, and proxy bridging:** Inherited pipes do not establish a browser
  or network HTTP client identity, and browser-oriented `Origin` checks do not apply.
  Proxies that bridge HTTP/2 over STDIO to network HTTP endpoints MUST NOT forward
  `mcp.stdio.invalid` unchanged as a network origin. Those proxies MUST enforce network
  authentication and `Origin` validation independently.
- **Local authentication:** As noted in Out of Scope, this SEP does not support HTTP
  authentication (`Authorization` headers or OAuth) on `stdio` pipes.

## Reference Implementation

Before this SEP reaches Accepted status, multi-SDK prototypes must prove two things:
language HTTP/2 stacks can adopt raw `stdin` and `stdout` pipes, and servers can
preserve buffered bytes across parser handoff. Active prototyping tracks across the
Transport WG include:

- **C# / .NET:** Prototype by Stephen Halter (`.NET` HTTP/2 handler over
  `stdin`/`stdout` pipes and startup negotiation validation).
- **TypeScript:** Prototype by Kryspin Ziemski targeting Node.js, Bun, and Deno with
  workflow test cases.
- **Go:** Prototyping in the Go SDK (Debanshu Das).
- **Python and Rust:** Initial channel prototypes by Marcelo Trylesinski (`Kludex`,
  Python) and Kryspin Ziemski (Rust).

_(Links to prototype repositories and test results will be added as each prototype
validates the specification in this SEP.)_

### Conformance Plan

Before this SEP reaches Final status, conformance tests and a `sep-XXXX.yaml`
traceability file must cover:

1. **Direct HTTP/2 startup:** Prior-knowledge connection against a `2027-03-30` server,
   incompatibility reporting against a legacy server returning JSON, and startup timeout
   reporting when no `SETTINGS` frame arrives.
2. **Server startup:** A `2027-03-30`-only server rejecting any legacy JSON-RPC request
   (including `server/discover` and `initialize`) with `-32022` listing `2027-03-30` in
   `error.data.supported`, and accepting both direct and post-`-32022` HTTP/2 prefaces.
3. **Wire fixture and header checks:** The annotated `tools/call` example as a positive
   fixture, plus method (`405`), path (`404`), and scheme or host (`400`) rejection,
   `HeaderMismatch` (`-32020`), and verifying that JSON-RPC payload errors fail only
   their stream rather than closing the HTTP/2 connection.
4. **Framing switch and parser handoff:** Upgrade after `DiscoverResult` (multi-version
   server) and after `-32022` (`2027-03-30`-only server), including fragmented prefaces
   and coalesced reads.
5. **Concurrency:** Concurrent short requests completing alongside an active
   `subscriptions/listen` stream without starving stream slots.
6. **Completion versus cancellation:** Normal response and graceful
   `SubscriptionsListenResult` completion (`END_STREAM`), client `RST_STREAM`
   (`CANCEL`), and rejection of legacy `notifications/cancelled` over HTTP/2.
7. **Legacy fallback:** Unrecognized discovery errors (`-32601`, `-32602`), discovery
   timeout fallback, `-32022` upgrade and incompatibility handling without fallback,
   other modern-error non-fallback (`-32020`), and rejecting HTTP/2 prefaces once a
   second legacy JSON-RPC message has been sent.
8. **Lifecycle and failures:** Graceful shutdown via `stdin` EOF, `stdout` and `stderr`
   draining, server `GOAWAY` `last_stream_id` and `REFUSED_STREAM` retry safety,
   unexpected EOF, and malformed preface rejection.
9. **`stderr` isolation:** Verifying that UTF-8 `stderr` output during startup
   negotiation and HTTP/2 operation does not interfere with protocol traffic or trigger
   false errors.

[rfc2119]: https://www.rfc-editor.org/rfc/rfc2119.html
[rfc6761-6.4]: https://www.rfc-editor.org/rfc/rfc6761.html#section-6.4
[rfc8174]: https://www.rfc-editor.org/rfc/rfc8174.html
[rfc9113]: https://www.rfc-editor.org/rfc/rfc9113.html
[rfc9113-3.4]: https://www.rfc-editor.org/rfc/rfc9113.html#section-3.4
[rfc9113-6.4]: https://www.rfc-editor.org/rfc/rfc9113.html#section-6.4
[rfc9113-6.5.2]: https://www.rfc-editor.org/rfc/rfc9113.html#section-6.5.2
[rfc9113-8.3.1]: https://www.rfc-editor.org/rfc/rfc9113.html#section-8.3.1
[rfc9113-8.7]: https://www.rfc-editor.org/rfc/rfc9113.html#section-8.7
[sep-3498]: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3498
[http-spec]: https://github.com/modelcontextprotocol/modelcontextprotocol/blob/046fa30efd374370afb87ef830bd788eac5f217e/docs/specification/draft/basic/transports/streamable-http.mdx
[http-header-rules]: https://github.com/modelcontextprotocol/modelcontextprotocol/blob/046fa30efd374370afb87ef830bd788eac5f217e/docs/specification/draft/basic/transports/streamable-http.mdx#request-metadata
[stdio-compat]: https://github.com/modelcontextprotocol/modelcontextprotocol/blob/046fa30efd374370afb87ef830bd788eac5f217e/docs/specification/draft/basic/transports/stdio.mdx#backward-compatibility
[subscriptions-spec]: https://github.com/modelcontextprotocol/modelcontextprotocol/blob/046fa30efd374370afb87ef830bd788eac5f217e/docs/specification/draft/basic/patterns/subscriptions.mdx
[version-error]: https://modelcontextprotocol.io/specification/2026-07-28/schema#unsupportedprotocolversionerror
