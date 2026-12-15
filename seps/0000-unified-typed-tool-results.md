# SEP-0000: Unified Typed Tool Results

- **Status**:
- **Type**: Standards Track
- **Created**: 2026-12-15
- **Author(s)**: Kyle Rubenok (@krubenok)
- **Sponsor**: Kurtis Van Gent (@kurtisvg), on behalf of the Core Primitives Working Group
- **PR**: Pending upstream submission

## Abstract

Give each ordinary `tools/call` invocation one JSON return value. Advertise its contract in `tools/list` and describe each actual value in `tools/call`. A chat host can render it, a program can consume it directly, and an app can combine it with private presentation state. No caller has to parse a text mirror to recover data.

## Motivation

A deployment tool returns a short table in `content` and records in `structuredContent`. A chat host reading just the table loses the IDs needed for a rollback. A host reading both pays twice for the same fields. An Apps host may even expose widget state intended only for the user. In Programmatic Tool Calling (PTC, also known as code mode), a generated function needs a predictable return type before invocation. After an empty SQL query it may also need the column types, which cannot be inferred from an empty array.

The Core Primitives WG approved the [problem statement](https://github.com/modelcontextprotocol/core-primitives-wg/pull/2) and voted to advance [Kurtis Van Gent's design](https://github.com/modelcontextprotocol/core-primitives-wg/pull/3) on December 14, 2026.

## Specification

These rules apply to a future protocol revision adopting this SEP. Method names, input parameters, JSON-RPC envelopes and the existing version selection mechanism stay unchanged. Capitalized requirements use BCP 14.

### Scope

This SEP covers tools advertised through `tools/list` and completed calls through `tools/call`. Task-augmented calls, task receipts and retrieval of task results are deferred to separate work. This SEP defines no mapping between a task and a typed return value.

Deprecated sampling does not support this typed-result contract. The requirements below do not apply to tool definitions in `sampling/createMessage` or to replay through `ToolResultContent`. Implementations can adopt typed results without implementing sampling.

### Discovery and completion

1. Every Tool in `tools/list` MUST include an object-valued `outputSchema` using JSON Schema 2020-12. The root schema describes any JSON value. Authors SHOULD declare the most specific stable shape available. Use `{}` for genuinely dynamic data and `{"type":"null"}` for side effects. Input schemas retain their object root.
2. Every terminal CallToolResult MUST contain both `result` (a JSON value, including null) and `resultSchema` (a schema object), and omit `content` and `structuredContent`. Absence of `isError` means false. Existing result metadata and discriminators are preserved. When a call requests more input, apply this rule only to the completed value.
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

Clients MUST reject malformed terminal envelopes and validate successful values against both the discovery snapshot for this call and the runtime schema before delivery. On execution errors clients MUST check the string error shape and skip the success schema. If discovery is missing, obtain the definition before calling. Pin it across pagination, requests for more input and list changes. Invalidate generated stubs on schema changes. Never automatically repeat a side effect to repair a validation failure.

Validators MUST resolve references offline and reject unresolved references. Preload these five identifiers for input, output and runtime schemas using the corresponding revision's definitions. The registry is immutable. A tool's absolute output schema `$id` is available only to its own invocation. For example, a declared `urn:example:report` can be referenced as `{"$ref":"urn:example:report#/$defs/Rows"}`. A bare root `{"$ref":"#"}` refers to itself and is invalid as a shortcut. Inline repetition of an identical schema is allowed. Reject conflicting bindings.

- `urn:mcp:image` and `urn:mcp:audio` resolve to ImageContent and AudioContent.
- `urn:mcp:resource-link` and `urn:mcp:embedded-resource` resolve to ResourceLink and EmbeddedResource.
- `urn:mcp:content-block` accepts a plain string, legacy TextContent or any of the four above. Use `{"type":"array","items":{"$ref":"urn:mcp:content-block"}}` for mixed results. A runtime tuple can specify `prefixItems`, matching `minItems` and `items:false`. For an empty tuple use `maxItems:0`.

### Delivery

Tool results no longer define an audience annotation. Hosts MUST keep `_meta` out of model and program return values and ignore audience hints for tool routing. Unrelated resource and prompt annotations are unchanged. Domain fields belong in the value. Presentation-only widget state belongs in `_meta["io.modelcontextprotocol/ui"]`. Apps can deliver both to the authorized iframe. Its internal metadata format remains with MCP Apps.

In direct chat present the value or error subject to host redaction and size policy. Extract nested image and audio attachments at schema-identified paths, replacing encoded payloads with references. In PTC return the native value, expose execution errors as catchable exceptions, and surface only explicit output such as `emit(value)` under host policy. Resolve resource links through the originating server. Keep protocol errors in the host.

Generate stubs from discovery. Map primitives to native types, required and optional properties to corresponding record fields, arrays to lists, fixed prefix arrays to tuples and alternatives to unions. Fall back to TypeScript `unknown` or Python `Any` where a conditional or recursive schema cannot be represented. Runtime constraints still apply. An opt-in raw helper can expose the value and runtime schema together.

## Rationale

[SEP-2106](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2106) allows richer shapes but leaves callers choosing between fields. [Visibility guidance](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2200) and [negotiated variants](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3279) still require predicting downstream use. One value supports chaining, display and saving in the same program. A per-call schema costs bytes for fixed results but preserves information for dynamic and empty values. Local references amortize large definitions at the cost of requiring discovery state.

## Backward Compatibility

This breaks both discovery and calls. Deploy by protocol revision, retaining the old encoder and decoder for older peers. Do not infer support from an empty schema. On migration, explicitly select reviewed domain data from structuredContent, unwrap a single text block to a string, or use the mixed array above. Move private data before exposing any fields. Flatten execution failures to safe messages. A legacy adapter lacking a usable schema can expose an unknown value with a documented conversion or decline PTC. Existing sampling implementations keep their current tool definitions and `ToolResultContent` format. Because `sampling/createMessage` currently reuses the `Tool` type, schema generators need to preserve optional `outputSchema` there when making it required for discovery.

## Security Implications

Treat schemas and results as untrusted. Bound compilation, recursion, regular expression work, media size and decoded bytes. Scope caches to server identity, authorization, revision and tool definition. Prevent registry shadowing and network lookups. Validate before rendering and keep secrets out of error strings. A schema match grants no authority to open a URI, execute text or invoke another tool.

## Reference Implementation

- [TypeScript SDK prototype and run instructions](https://github.com/krubenok/typescript-sdk/tree/sep/unified-typed-tool-results/packages/server/test/typed-results)
- [Draft server scenario](https://github.com/krubenok/conformance/blob/sep/unified-typed-tool-results/src/scenarios/server/typed-results.ts) and [requirement mapping](https://github.com/krubenok/conformance/blob/sep/unified-typed-tool-results/src/seps/sep-0000.yaml)

## Ambiguities resolved in this draft

The WG [voted to advance the proposal](https://github.com/modelcontextprotocol/core-primitives-wg/pull/3#issuecomment-7716598258). The choices below explain how this draft interprets or extends that design. They remain subject to SEP review.

### Which schema applies when a listing changes?

The WG allows a runtime `$ref` to point into the advertised `outputSchema` and requires validation against both schemas. It leaves the lifetime of that reference unspecified. This draft requires discovery before invocation and pins the tool definition until completion. If a listing changes while a call is in flight, validate that call against its original definition and regenerate stubs for later calls. Scope identifiers to the server, authorization context, protocol revision and tool so another listing cannot redefine a reference.

### What counts as a schema and how far must a union narrow?

The WG allows full JSON Schema 2020-12 but types the two schema fields as objects. This draft follows the field types. Boolean schemas remain valid inside them, such as `items: false`, while a root schema uses an object. Use `{}` for an unconstrained result. When several `anyOf` branches match, the server can retain the union. Clients validate the instance against both schemas without trying to prove that one schema is a subtype of the other.

### Which protocol messages change?

The WG replaces both legacy result fields without specifying a rollout mechanism. This draft selects the envelope by protocol revision. An older peer continues to receive the existing shape. A request for more input can arrive before the tool has produced its value. Only the completed result carries the typed value. The [task question in WG review](https://github.com/modelcontextprotocol/core-primitives-wg/pull/3#discussion_r4831887089) is deferred in full, including how to describe an eventual return type.

### Does the runtime schema enable sampling replay?

The WG cites replay without a tool listing as a reason to include a runtime schema. A reference into that listing would still be unresolved. [SEP-2577](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2577) deprecated sampling in `2026-07-28`, including `ToolResultContent`. The [deprecation registry](https://modelcontextprotocol.io/specification/draft/deprecated) retains it until at least the first revision released on or after July 28, 2027. This draft excludes sampling replay and introduces no conversion requirement. Runtime schemas still identify union branches and describe dynamic results such as empty query responses.

### How does a caller distinguish an unknown tool from a failed execution?

The WG explicitly assigns an unknown tool to JSON-RPC error `-32602`. The existing conformance example server wrapped that error in a text block with `isError: true`. This draft follows the WG and tests the distinction. A known tool rejecting its arguments returns a string execution error, which a PTC wrapper can expose as a catchable exception. A missing tool stays on the host's protocol error path.

### Which media identifiers and legacy blocks are accepted?

The WG proposes five offline `urn:mcp:*` identifiers and describes the text branch of a mixed array as a string or legacy TextContent. This draft accepts both to support incremental migration. It keeps the five identifiers in an immutable, revision-specific registry for the prototype. Namespace registration remains a release question.

### Where does audience removal apply?

The WG summary proposes removing audience annotations, while its routing section focuses on tool results. This draft limits the change to tool-result routing. Prompts and resources retain their annotations. UI-only state stays in Apps metadata, outside both the program return value and model context.

## Open Questions

- What deprecation window is needed before the new revision can drop the legacy result fields?
- Should MCP register the URN namespace or use identifiers under an MCP-owned HTTPS domain before release?
- How should hosts identify nested media when matching conditional branches disagree about a field's meaning?
- Do string-only failures lose essential machine-readable retry information? How should Apps migrate private state without exposing it?

## Follow-up outside this SEP

Defer [compact model-facing representations](https://github.com/modelcontextprotocol/core-primitives-wg/pull/8) to a separate discussion. The [Secure Parameters work](https://github.com/modelcontextprotocol/core-primitives-wg/pull/5) may offer a way for a host to communicate presentation preferences outside model-controlled tool arguments. This SEP defines no rendering format or preference signal.
