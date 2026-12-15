# SEP-0000: Unified Typed Tool Results

- **Status**:
- **Type**: Standards Track
- **Created**: 2026-12-15
- **Author(s)**: Kyle Rubenok (@krubenok)
- **Sponsor**: None
- **PR**: Pending upstream submission

## Abstract

Give every tool one JSON return value. Advertise its contract in `tools/list` and describe each actual value in `tools/call`. A chat host can render it, a program can consume it directly, and an app can combine it with private presentation state. No caller has to parse a text mirror to recover data.

## Motivation

A deployment tool returns a short table in `content` and records in `structuredContent`. A chat host reading just the table loses the IDs needed for a rollback. A host reading both pays twice for the same fields. An Apps host may even expose widget state intended only for the user. In Programmatic Tool Calling (PTC, also known as code mode), a generated function needs a predictable return type before invocation. After an empty SQL query it may also need the column types, which cannot be inferred from an empty array.

The Core Primitives WG approved the [problem statement](https://github.com/modelcontextprotocol/core-primitives-wg/pull/2) and voted to advance [Kurtis Van Gent's design](https://github.com/modelcontextprotocol/core-primitives-wg/pull/3) on December 14, 2026. That vote supports drafting. A named sponsor is still needed.

## Specification

These rules apply to a future protocol revision adopting this SEP. Method names, input parameters, JSON-RPC envelopes and the existing version selection mechanism stay unchanged. Capitalized requirements use BCP 14.

### Discovery and completion

1. Every Tool MUST include an object-valued `outputSchema` using JSON Schema 2020-12. The root schema describes any JSON value. Authors SHOULD declare the most specific stable shape available. Use `{}` for genuinely dynamic data and `{"type":"null"}` for side effects. Input schemas retain their object root.
2. Every terminal CallToolResult MUST contain both `result` (a JSON value, including null) and `resultSchema` (a schema object), and omit `content` and `structuredContent`. Absence of `isError` means false. Existing result metadata and discriminators are preserved. An intermediate input request or task receipt is outside this rule. Apply it to the completed tool value.
3. On success the value MUST validate against both schemas. For a fixed type repeat the advertised schema inline or by reference. For a union the server SHOULD identify the selected branch when unambiguous. For dynamic data the runtime schema may be more precise or remain `{}`. This is instance validation, with no general schema containment test.
4. On execution failure (including rejected tool arguments or a business rule), the server MUST return `isError: true`, a string message and exactly `resultSchema: {"type":"string"}`. An unknown tool MUST produce JSON-RPC error -32602. Existing transport, authentication and protocol failures retain their existing channels.

For example, one entry in `tools/list` and a complete response to a call returning no rows are shown below.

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

The same call with invalid arguments can return the following response.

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

Clients MUST reject malformed terminal envelopes and validate successful values against both the discovery snapshot for this call and the runtime schema before delivery. On execution errors clients MUST check the string error shape and skip the success schema. If discovery is missing, obtain the definition before calling. Pin it across pagination, continuations and list changes. Invalidate generated stubs on schema changes. Never automatically repeat a side effect to repair a validation failure.

Validators MUST resolve references offline and reject unresolved references. Preload these five identifiers for input, output and runtime schemas using the corresponding revision's definitions. The registry is immutable. A tool's absolute output schema `$id` is available only to its own invocation. For example, a declared `urn:example:report` can be referenced as `{"$ref":"urn:example:report#/$defs/Rows"}`. A bare root `{"$ref":"#"}` refers to itself and is invalid as a shortcut. Inline repetition of an identical schema is allowed. Reject conflicting bindings.

- `urn:mcp:image` and `urn:mcp:audio` resolve to ImageContent and AudioContent.
- `urn:mcp:resource-link` and `urn:mcp:embedded-resource` resolve to ResourceLink and EmbeddedResource.
- `urn:mcp:content-block` accepts a plain string, legacy TextContent or any of the four above. Use `{"type":"array","items":{"$ref":"urn:mcp:content-block"}}` for mixed results. A runtime tuple can specify `prefixItems`, matching `minItems` and `items:false`. For an empty tuple use `maxItems:0`.

### Delivery

Tool results no longer define an audience annotation. Hosts MUST keep `_meta` out of model and program return values and ignore audience hints for tool routing. Unrelated resource and prompt annotations are unchanged. Domain fields belong in the value. Presentation-only widget state belongs in `_meta["io.modelcontextprotocol/ui"]`. Apps can deliver both to the authorized iframe. Its internal metadata format remains with MCP Apps.

In direct chat present the value or error subject to host redaction and size policy. A lossless table is possible. Extract nested image and audio attachments at schema-identified paths, replacing encoded payloads with references. In PTC return the native value, expose execution errors as catchable exceptions, and surface only explicit output such as `emit(value)` under host policy. Resolve resource links through the originating server. Keep protocol errors in the host.

Generate stubs from discovery. Map primitives to native types, required and optional properties to corresponding record fields, arrays to lists, fixed prefix arrays to tuples and alternatives to unions. Fall back to TypeScript `unknown` or Python `Any` where a conditional or recursive schema cannot be represented. Runtime constraints still apply. An opt-in raw helper can expose the value and runtime schema together.

## Rationale

[SEP-2106](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2106) allows richer shapes but leaves callers choosing between fields. [Visibility guidance](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2200) and [negotiated variants](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3279) still require predicting downstream use. One value supports chaining, display and saving in the same program. A per-call schema costs bytes for fixed results but preserves information for dynamic and empty values. Local references amortize large definitions at the cost of requiring discovery state.

## Backward Compatibility

This breaks both discovery and calls. Deploy by protocol revision, retaining the old encoder and decoder for older peers. Do not infer support from an empty schema. On migration, explicitly select reviewed domain data from structuredContent, unwrap a single text block to a string, or use the mixed array above. Move private data before exposing any fields. Flatten execution failures to safe messages. A legacy adapter lacking a usable schema can expose an unknown value with a documented conversion or decline PTC. Preserve existing sampling ToolResultContent during its deprecation period pending the replay decision below.

## Security Implications

Treat schemas and results as untrusted. Bound compilation, recursion, regular expression work, media size and decoded bytes. Scope caches to server identity, authorization, revision and tool definition. Prevent registry shadowing and network lookups. Validate before rendering and keep secrets out of error strings. A schema match grants no authority to open a URI, execute text or invoke another tool.

## Reference Implementation

- [TypeScript SDK prototype and run instructions](https://github.com/krubenok/typescript-sdk/tree/sep/unified-typed-tool-results/packages/server/test/typed-results)
- [Draft server scenario](https://github.com/krubenok/conformance/blob/sep/unified-typed-tool-results/src/scenarios/server/typed-results.ts) and [requirement mapping](https://github.com/krubenok/conformance/blob/sep/unified-typed-tool-results/src/seps/sep-0000.yaml)

## Open Questions

- Should a call without discovery require inline schemas? A reference into a past listing cannot be resolved in detached sampling replay. Should replay carry a schema bundle, inline the resolved schema, or retain the deprecated format?
- Does the rollout require a deprecation window or a capability bridge? Which task result and continuation paths should preserve the original schema snapshot?
- Should boolean schema roots be legal given the WG's object type? How should ambiguous union matches and nested media in conditional branches be presented?
- Should the identifiers use an owned HTTPS namespace pending URN registration? Should mixed blocks retain TextContent as well as strings?
- Is a standardized compact rendering needed ([WG #8](https://github.com/modelcontextprotocol/core-primitives-wg/pull/8))? PTC preference signaling was referred to [Secure Params](https://github.com/modelcontextprotocol/core-primitives-wg/pull/5). Neither is required here.
- Do string-only failures lose essential machine-readable retry information? How should Apps migrate private state and legacy audience annotations without exposing it?
