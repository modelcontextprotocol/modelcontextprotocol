# SEP-3676: Unified Typed Tool Results

- **Status**: Draft
- **Type**: Standards Track
- **Created**: 2026-12-15
- **Author(s)**: Kyle Rubenok (@krubenok)
- **Sponsor**: Kurtis Van Gent (@kurtisvg), on behalf of the Core Primitives Working Group
- **PR**: [#3676](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3676)

## Abstract

This SEP replaces `content` and `structuredContent` on `tools/call` responses with a single JSON return value (`result`) paired with a runtime JSON Schema (`resultSchema`), and makes `outputSchema` required on every tool in `tools/list`. Chat hosts, programmatic callers, and MCP Apps all read the same domain value instead of choosing between duplicated fields or parsing text mirrors to recover structured data. Presentation-only UI state stays separate in `_meta`.

## Motivation

Today, a tool that returns both human-readable text and structured data has to duplicate its payload across `content` and `structuredContent`. Take a deployment tool that puts a summary table in `content` and full records in `structuredContent`. A chat host that reads only the table loses the IDs needed for a rollback, while a host that reads both pays twice in tokens for the same fields. Worse, an MCP Apps host can accidentally leak widget state into model context when presentation data and domain data share the result payload.

Programmatic Tool Calling (PTC), sometimes called code mode, runs into a related problem. Generated wrappers need a predictable return type before calling a tool, which means `tools/list` must advertise one. They also need runtime type information for dynamic tools: if a SQL query returns an empty array, the caller still needs the column schema to work with the result.

On December 14, 2026, the Core Primitives Working Group approved the [problem statement](https://github.com/modelcontextprotocol/core-primitives-wg/pull/2) and voted to advance [Kurtis Van Gent's design](https://github.com/modelcontextprotocol/core-primitives-wg/pull/3).

## Specification

These rules apply to a future protocol revision adopting this SEP. Method names, input parameters, JSON-RPC envelopes, and the existing version selection mechanism stay unchanged. The requirement keywords `MUST`, `MUST NOT`, `SHOULD`, and `MAY` follow BCP 14.

### Scope

This SEP covers tools advertised through `tools/list` and completed calls returned by `tools/call`. Task-augmented calls, task receipts, and task result retrieval are out of scope; separate work will define how tasks map to typed return values.

Deprecated sampling is also excluded. The requirements below do not apply to tool definitions in `sampling/createMessage` or to replay through `ToolResultContent`, so implementations can adopt typed results without implementing sampling.

### Discovery and completion

1. Every `Tool` in `tools/list` MUST include an object-valued `outputSchema` using JSON Schema 2020-12. The root schema MAY describe any JSON value rather than only objects. Authors SHOULD declare the most specific stable shape available, using `{}` for genuinely dynamic data and `{"type": "null"}` for side-effect-only tools. `inputSchema` keeps its object root.
2. Every terminal `CallToolResult` MUST include `result`, which can be any JSON value including `null`, and `resultSchema`, which MUST be a JSON Schema object. It MUST omit `content` and `structuredContent`. Omitting `isError` means `false`. Existing result metadata and discriminators remain unchanged. If a call pauses to request more input, this rule applies only to the final completed result.
3. `outputSchema` describes the values the tool can return on success. `resultSchema` describes the value returned by this call. A successful `result` MUST satisfy both schemas.
   - **Fixed type.** Repeat `outputSchema` inline or reference it by its absolute `$id`.
   - **Union.** If exactly one branch matches the value, the server SHOULD use that branch as `resultSchema`. If several `anyOf` branches match, the server can keep the union.
   - **Dynamic data.** When `outputSchema` is `{}`, the server MAY supply a more specific `resultSchema` or repeat `{}`. For example, a query can describe its columns even when it returns no rows.
4. On execution failure, including rejected tool arguments or business-rule errors, the server MUST return `isError: true`, a string error message in `result`, and `resultSchema` set to `{"type": "string"}`. Calling an unknown tool MUST return JSON-RPC error `-32602`. Transport, authentication, and other protocol errors continue to use their existing channels.

### Schema changes

In the protocol TypeScript schema, `Tool.outputSchema` becomes required, `CallToolResult` replaces `content` and `structuredContent` with `result` and `resultSchema`, and deprecated `CreateMessageRequestParams.tools` switches to `SamplingTool` so sampling keeps `outputSchema` optional:

```ts
export interface Tool extends BaseMetadata, Icons {
  description?: string;
  inputSchema: { $schema?: string; type: "object"; [key: string]: unknown };
  outputSchema: { $schema?: string; [key: string]: unknown };
  annotations?: ToolAnnotations;
  _meta?: MetaObject;
}

export interface CallToolResult extends Result {
  result: unknown;
  resultSchema: { $schema?: string; [key: string]: unknown };
  isError?: boolean;
}

export interface SamplingTool extends Omit<Tool, "outputSchema"> {
  outputSchema?: { $schema?: string; [key: string]: unknown };
}
```

Here is an example `tools/list` entry for a dynamic SQL tool, followed by a `tools/call` response that returns no rows:

```json
{
  "name": "query",
  "inputSchema": {
    "type": "object",
    "properties": { "sql": { "type": "string" } },
    "required": ["sql"]
  },
  "outputSchema": {}
}
```

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "result": {
    "result": [],
    "resultSchema": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": { "id": { "type": "integer" } },
        "required": ["id"]
      }
    }
  }
}
```

If the caller passes invalid arguments, the same tool returns an execution error:

```json
{
  "jsonrpc": "2.0",
  "id": 8,
  "result": {
    "isError": true,
    "result": "Expected a read-only query",
    "resultSchema": { "type": "string" }
  }
}
```

### Validation and references

Clients MUST reject malformed terminal envelopes. Before delivering a successful result, clients MUST validate the returned value against both the `outputSchema` saved for this call and the response's `resultSchema`. When both resolve to the same schema, one validation suffices. Clients do not need to prove that every value allowed by `resultSchema` would also satisfy `outputSchema`.

On execution errors, clients MUST verify the string error shape and skip validating against `outputSchema`.

If the client does not yet have a tool's definition, it MUST fetch it before invoking the tool, then pin that snapshot across pagination, requests for more input, and `tools/list` updates. Clients SHOULD invalidate generated stubs when a tool's schema changes, and MUST NOT automatically retry a side-effecting call to recover from a validation failure.

Validators MUST resolve all `$ref` targets offline and reject unresolved references. Every validator MUST preload an immutable registry of five built-in identifiers from the active protocol revision for use in input, output, and runtime schemas:

- `urn:mcp:image` and `urn:mcp:audio` resolve to `ImageContent` and `AudioContent`.
- `urn:mcp:resource-link` and `urn:mcp:embedded-resource` resolve to `ResourceLink` and `EmbeddedResource`.
- `urn:mcp:content-block` accepts a plain string, legacy `TextContent`, or any of the four types above.

The union in `urn:mcp:content-block` is closed for each negotiated protocol revision. Where a schema requires `urn:mcp:content-block`, servers MUST NOT return any other block type. If either schema excludes an item, clients MUST reject the entire result, even when the array also contains usable text.

For mixed results, use `{"type": "array", "items": {"$ref": "urn:mcp:content-block"}}`. A runtime tuple can narrow that with `prefixItems`, a matching `minItems`, and `items: false`; for an empty tuple, use `maxItems: 0`.

To return `["Summary", {"type": "example/chart", "values": [1, 2]}]`, a tool can declare the following `outputSchema` and repeat it as `resultSchema`. The custom branch uses a distinct `type` so a malformed image cannot match it. Declaring the chart only in `resultSchema` cannot widen an advertised array of built-in blocks.

```json
{
  "type": "array",
  "items": {
    "anyOf": [
      { "$ref": "urn:mcp:content-block" },
      {
        "type": "object",
        "properties": {
          "type": { "const": "example/chart" },
          "values": { "type": "array", "items": { "type": "number" } }
        },
        "required": ["type", "values"]
      }
    ]
  }
}
```

A tool's absolute `outputSchema` `$id` is scoped to that tool's own invocations. For example, if a tool declares `"$id": "urn:example:report"`, its runtime `resultSchema` can reference `{"$ref": "urn:example:report#/$defs/Rows"}`. If a tool's `outputSchema` does not declare an absolute `$id`, `resultSchema` has no address to reference and MUST repeat the schema inline instead. A bare `{"$ref": "#"}` refers to `resultSchema` itself and MUST NOT be used as a shortcut to `outputSchema`. Repeating an identical schema inline is allowed, and validators MUST reject conflicting `$id` bindings.

### Delivery

Tool results MUST omit `annotations.audience`. This applies to the result envelope and to MCP content blocks anywhere in the returned value, including resource links and embedded resources. Application fields named `audience` and the annotation rules for standalone resources and prompts are unchanged. Hosts MUST keep `_meta` out of model context and program return values. Domain fields belong in `result`, while presentation-only widget state belongs in `_meta["io.modelcontextprotocol/ui"]`. MCP Apps hosts deliver the result and any UI metadata to an authorized iframe via the `ui/notifications/tool-result` notification defined by the [MCP Apps specification (`ext-apps`)](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx). The extension governs when hosts send the notification and how they structure UI metadata.

Delivery depends on the host environment:

- **Direct chat.** Present the value or error message subject to host redaction and size policies. When `result` is a string, hosts SHOULD present the decoded text directly to the model. This includes execution error messages. Hosts MAY use a different representation when required by host policy. For nested images and audio, extract attachments at paths identified by the schema and replace their encoded payloads with references.
- **Programmatic Tool Calling.** Return the native value directly, surface execution errors as catchable exceptions, and expose only explicit program output such as `emit(value)` under host policy.

A host that cannot render a valid custom item can display it as JSON. If the host omits the item from the display, it SHOULD flag the omission locally with the item's position and type. Programs still receive the complete validated value with host metadata removed. Hosts should never repeat a tool call just to recover from a display limitation.

A tool that returns a build log can declare `outputSchema` as `{"type": "string"}`. A server SDK can infer this schema from a handler that returns a string and supply both required schemas for the author. The completed call includes these fields on the wire.

```json
{
  "result": "Build failed.\nMissing file: main.ts",
  "resultSchema": { "type": "string" }
}
```

A chat host or an SDK that prepares model input passes the following two lines as the tool output. Encoding the string again would add quotation marks and turn the line break into a literal `\n`.

```text
Build failed.
Missing file: main.ts
```

In both environments, hosts resolve resource links through the originating server and keep protocol errors in the host rather than passing them into tool output.

Stub generators derive static types from discovery schemas. They map primitives to native types, required and optional properties to record fields, arrays to lists, fixed-prefix arrays to tuples, and `anyOf`/`oneOf` alternatives to unions. When a conditional or recursive schema cannot be represented statically, generators fall back to TypeScript `unknown` or Python `Any`, while runtime validation still enforces the full schema. SDKs MAY also offer an opt-in raw helper that returns `result` and `resultSchema` together.

## Rationale

Earlier proposals left fundamental ambiguities in place. [SEP-2106](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2106) allows richer shapes but still forces callers to choose between `content` and `structuredContent`. [Visibility guidance](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2200) and [negotiated variants](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3279) still require servers to guess how a caller will use the response. Returning a single value lets the same caller chain tool outputs, render them, or save them without guessing up front.

Including `resultSchema` on every call adds bytes to fixed-shape responses, but it preserves type information for dynamic tools and empty results. Local `$ref` pointers into `outputSchema` offset the wire overhead for large schemas, at the cost of requiring clients to hold discovery state until the call finishes.

## Backward Compatibility

This is a breaking change to `tools/list` and `tools/call`. Following the [multiple-version support model in SEP-2575 (Stateless MCP)](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2575-stateless-mcp.md#supporting-multiple-versions), the negotiated protocol revision determines which tool definitions and results peers send and accept. For stateless requests, the client identifies the revision in `io.modelcontextprotocol/protocolVersion` metadata. Implementations MUST NOT infer support for typed results from an empty schema.

SDKs should retain support for legacy tool definitions and results for as long as they support the corresponding protocol revisions. An SDK supporting both generations selects the encoder, decoder, and validation rules for the negotiated revision.

- **Earlier revisions.** `tools/list` keeps `outputSchema` optional. Completed `tools/call` responses use `content` and, where supported, optional `structuredContent`.
- **Adopting revision.** `tools/list` requires `outputSchema`. Completed `tools/call` responses require `result` and `resultSchema`. Legacy and mixed responses are invalid in this revision.

When migrating an existing tool to the new revision, servers SHOULD move any private UI state out of the result before exposing domain fields. From there, a tool can promote reviewed domain fields from `structuredContent`, unwrap a single text block into a plain string, or return a mixed `urn:mcp:content-block` array. Execution failures flatten to safe error strings. Legacy adapters that lack a usable schema can either expose an unknown value with a documented conversion or decline PTC.

Existing sampling implementations keep their current tool definitions and `ToolResultContent` format. Because `sampling/createMessage` previously reused the `Tool` type, the schema introduces `SamplingTool` so `outputSchema` stays optional for sampling while becoming required in `tools/list`.

## Security Implications

Clients and hosts MUST treat both schemas and tool results as untrusted input. Validators SHOULD bound schema compilation, recursion depth, regular expression evaluation, media size, and decoded byte counts, and MUST block both network lookups and attempts to shadow the built-in URN registry. Implementations MUST scope caches to server identity, authorization context, protocol revision, and tool definition. Hosts MUST validate results before rendering, SHOULD keep secrets out of error strings, and MUST NOT treat a schema match as authority to open a URI, execute text, or invoke another tool.

## Reference Implementation

- [TypeScript SDK prototype and run instructions](https://github.com/krubenok/typescript-sdk/tree/sep/unified-typed-tool-results/packages/server/test/typed-results)
- [Draft server scenario](https://github.com/krubenok/conformance/blob/sep/unified-typed-tool-results/src/scenarios/server/typed-results.ts), [draft client scenario](https://github.com/krubenok/conformance/blob/sep/unified-typed-tool-results/src/scenarios/client/typed-results.ts) and [requirement mapping](https://github.com/krubenok/conformance/blob/sep/unified-typed-tool-results/src/seps/sep-3676.yaml)

## Ambiguities resolved in this draft

The WG [voted to advance the proposal](https://github.com/modelcontextprotocol/core-primitives-wg/pull/3#issuecomment-7716598258). The choices below explain how this draft interprets or extends that design. They remain subject to SEP review.

### Which schema applies when a listing changes?

The WG design allows a runtime `$ref` to point into the advertised `outputSchema` and requires validation against both schemas, but leaves the lifetime of that reference unspecified. This draft requires discovery before invocation and pins the tool definition until the call completes. If a listing changes while a call is in flight, the client validates that call against its original definition and regenerates stubs for later calls. Scoping identifiers to the server, authorization context, protocol revision, and tool prevents another listing from redefining a reference.

### What counts as a schema and how far must a union narrow?

The WG design allows full JSON Schema 2020-12 but types both schema fields as objects. This draft follows those field types. Root schemas must be objects, using `{}` for an unconstrained result, while boolean schemas such as `items: false` remain valid nested inside them. When multiple `anyOf` branches match, the server can keep the union in `resultSchema`. Clients validate the returned value against both schemas without trying to prove that one schema is a subtype of the other.

### Which protocol messages change?

The WG design replaces both legacy result fields without specifying a rollout mechanism. The [version-based transition](#backward-compatibility) lets one SDK serve peers on different revisions while keeping a single result format per revision.

Under [Multi Round-Trip Requests (SEP-2322)](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2322-MRTR.md#ephemeral-tool-workflow), a server can return `resultType: "input_required"` to request more input before completing a tool call. Only the completed `CallToolResult` carries `result` and `resultSchema`.

The [task question from WG review](https://github.com/modelcontextprotocol/core-primitives-wg/pull/3#discussion_r4831887089), including how to describe an eventual return type, is deferred in full.

### Does the runtime schema enable sampling replay?

The WG design cites replay without a tool listing as one reason to include a runtime schema, though a `$ref` into that listing would still fail to resolve. [SEP-2577](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2577) deprecated sampling in `2026-07-28`, including `ToolResultContent`, and the [deprecation registry](https://modelcontextprotocol.io/specification/draft/deprecated) retains it only until at least the first revision released on or after July 28, 2027. This draft excludes sampling replay and adds no conversion requirement. Runtime schemas still earn their keep by identifying union branches and describing dynamic results like empty query responses.

### How does a caller distinguish an unknown tool from a failed execution?

The WG design assigns an unknown tool to JSON-RPC error `-32602`, whereas the existing conformance example server wrapped it in a text block with `isError: true`. This draft follows the WG design and tests the distinction. A known tool rejecting its arguments returns a string execution error that a PTC wrapper can expose as a catchable exception, while a missing tool stays on the host's protocol error path.

### Which media identifiers and legacy blocks are accepted?

The WG design proposes five offline `urn:mcp:*` identifiers and describes the text branch of a mixed array as either a string or legacy `TextContent`. This draft accepts both to ease incremental migration, and keeps the five identifiers in an immutable, revision-specific registry for the prototype. Formal URN namespace registration remains an open release question.

[Issue #3624](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3624) describes clients losing valid text alongside an unfamiliar block. Declaring custom alternatives at discovery lets a program rely on the advertised type and array positions. Silently dropping an item could discard a receipt or warning.

## Open Questions

- Does [SEP-2596 (Feature Lifecycle and Deprecation)](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2596-spec-feature-lifecycle-and-deprecation.md) require a deprecation window before a new revision can replace `content` and `structuredContent`, given that SDKs continue to support those fields for earlier revisions?
- Should servers be allowed to omit `resultSchema` when it adds no information? On success, omission could mean “use the saved `outputSchema`.” On execution failure, `isError: true` could imply the string schema. This would save bytes for fixed results but require clients to infer the schema from context. The current draft requires `resultSchema` in both cases.
- Should MCP register the `urn:mcp:` namespace or switch to identifiers under an MCP-owned HTTPS domain before release?
- How should hosts identify nested media when matching conditional branches disagree about a field's meaning?
- Do string-only execution errors lose machine-readable retry information that callers need?
- How should MCP Apps migrate private state out of tool results without exposing it during the transition?

## Follow-up outside this SEP

A host can present a string directly without telling the server how the tool was called. Asking a tool that normally returns structured data to produce compact text is a separate question. The [Secure Parameters proposal](https://github.com/modelcontextprotocol/core-primitives-wg/pull/5) explores how a host could express that preference outside model-controlled arguments. This SEP defines no such preference.
