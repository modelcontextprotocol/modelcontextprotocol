# SEP-3635: File Uploads and Downloads Extension

- **Status**: Draft
- **Type**: Extensions Track
- **Created**: 2026-12-08
- **Author(s)**: Den Delimarsky (@localden)
- **Sponsor**: Den Delimarsky (@localden)
- **Extension Identifier**: `io.modelcontextprotocol/files`
- **PR**: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3635

## Abstract

This SEP proposes an extension that lets clients upload files to tools and download files from them over HTTP, outside model context and JSON-RPC messages. Small uploads can also go inline in the tool call.

## Motivation

Tools that take a file often make the model output it as base64. With URL mode elicitation, the user has to upload the file on a web page, even if the client already has it.

A tool that returns a private file usually sends it over JSON-RPC or puts a signed URL where the model can see it.

## Specification

This SEP proposes the [extension specification](https://github.com/modelcontextprotocol/experimental-ext-file-uploads/blob/8a859b8f268926fe4beb84d78565e7cc6f9fa617/specification/draft/file-uploads.md) as of commit `8a859b8`. For an upload over HTTP:

1. The client calls the tool with the file's metadata, in an argument the server marked with `x-mcp-file`.
2. The server rejects the call or returns an `upload_required` result with a target to send the file to.
3. The client uploads the file and retries the call.
4. The server checks that the file arrived, then runs the tool.

For a download, the client fetches the file from a target that the tool lists in the `_meta` of its result.

The [File Uploads Working Group](https://modelcontextprotocol.io/community/working-groups/file-uploads) maintains the extension, with Den Delimarsky (@localden) as Extension Maintainer. When this SEP is accepted, the extension moves from Experimental to Beta, as [SEP-3392](https://modelcontextprotocol.io/seps/3392-extension-lifecycle) describes.

## Rationale

[SEP-2356](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2356) sent files inline, and [SEP-2631](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2631) uploaded them before the tool call. Here the tool call comes first, so the server can check the whole call before any HTTP upload.

The server asks for uploads in a new result type, because [`input_required`](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr) only allows elicitation, sampling and roots requests. The new type needs SDK support that [SEP-3371](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3371) doesn't require.

Some services can't use signed URLs, so a target on the server's own origin can use the client's MCP credential instead. Chunked and resumable uploads wait for a standard.

The main [open questions](https://github.com/modelcontextprotocol/experimental-ext-file-uploads/blob/8a859b8f268926fe4beb84d78565e7cc6f9fa617/specification/draft/file-uploads.md#open-questions) are how clients find file arguments that a gateway hides behind one generic tool, and how tools return download targets.

## Backward Compatibility

The extension is optional and needs no core changes. Clients without it can't fill in an `x-mcp-file` argument correctly. For those clients, servers should omit the tool or offer a variant that takes the file another way.

## Security Implications

A malicious server can make the client send a request, or a file, from the client's network to any public address. User approval doesn't prevent this: uploads are approved before the target is known, and downloads need none. Hosts should restrict targets to an allowlist where an operator can provide one. Whether to require one is still open. The specification covers the [other risks](https://github.com/modelcontextprotocol/experimental-ext-file-uploads/blob/8a859b8f268926fe4beb84d78565e7cc6f9fa617/specification/draft/file-uploads.md#security-implications).

## Reference Implementation

[experimental-ext-file-uploads#16](https://github.com/modelcontextprotocol/experimental-ext-file-uploads/pull/16) proposes conformance tests with a test client and server. A TypeScript SDK branch and a reference server are planned.
