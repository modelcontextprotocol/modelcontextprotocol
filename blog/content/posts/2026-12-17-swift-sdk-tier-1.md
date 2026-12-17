---
title: The Official Swift SDK for MCP Reaches Tier 1
date: "2026-12-17T09:00:00+00:00"
publishDate: "2026-12-17T09:00:00+00:00"
slug: swift-sdk-tier-1
description: The official Swift SDK for the Model Context Protocol is now a Tier 1 SDK under the MCP SDK tiering system, with full support for the 2026-07-28 MCP specification and a 100% conformance pass rate across both scored spec versions.
author:
  - Andrey Velichkevich (Swift SDK Maintainer)
  - Can Arik (Swift SDK Maintainer)
  - David Soria Parra (Lead Maintainer)
  - Jean-Matthieu Schaffhauser (Swift SDK Maintainer)
  - Varun Kumar (Swift SDK Maintainer)
tags:
  - mcp
  - sdk
  - release
  - swift
images:
  - /posts/images/swift-sdk-tier-1/social-card.png
---

<video autoplay loop muted playsinline width="1600" height="1000" poster="/posts/images/swift-sdk-tier-1/swift-island-poster.jpg" style="max-width: 100%; height: auto" aria-label="Animation of a small floating island. A creek runs from a snowy mountain over three waterfalls into a clear pond, past a log cabin with the MCP logo on its gable and a log fence. Clouds drift past the mountain and the trees sway in the wind. Six orange swifts take off from the cabin roof and fly a wide circle around the island. One of them passes close to the viewer. Then they all land on the roof again. At the top right are the words Model Context Protocol and Swift SDK.">
  <source media="(prefers-reduced-motion: no-preference)" src="/posts/images/swift-sdk-tier-1/swift-island-av1.mp4" type='video/mp4; codecs="av01.0.09M.10"'>
  <source media="(prefers-reduced-motion: no-preference)" src="/posts/images/swift-sdk-tier-1/swift-island.mp4" type='video/mp4; codecs="avc1.64002A"'>
  <source src="/posts/images/swift-sdk-tier-1/swift-island-still.mp4" type="video/mp4">
  <img src="/posts/images/swift-sdk-tier-1/swift-island-poster.jpg" width="1600" height="1000" loading="lazy" style="max-width: 100%; height: auto" alt="Animation of a small floating island. A creek runs from a snowy mountain over three waterfalls into a clear pond, past a log cabin with the MCP logo on its gable and a log fence. Clouds drift past the mountain and the trees sway in the wind. Six orange swifts take off from the cabin roof and fly a wide circle around the island. One of them passes close to the viewer. Then they all land on the roof again. At the top right are the words Model Context Protocol and Swift SDK.">
</video>

[The Swift SDK for MCP](https://github.com/modelcontextprotocol/swift-sdk) is now
[a Tier 1 SDK](https://modelcontextprotocol.io/community/sdk-tiers), as defined in our SDK tiering
system. That puts Swift in good company, alongside the TypeScript, Python, C#, Go, Rust, and Ruby SDKs.

For anyone building MCP servers or clients in Swift, Tier 1 means full support. The SDK covers every
feature of the spec that isn't experimental and has a 100% pass rate in our conformance tests. This
also means that we'll support each new spec version by the day it's released. If you report an issue,
we'll look at it within two business days, and the team will fix critical bugs within a week.

Reaching Tier 1 coincides with [the SDK's 1.0 release](https://www.swift.org/blog/swift-sdk-for-mcp-reaches-1.0/),
which includes [the Foundation Models integration](https://developer.apple.com/documentation/foundationmodels).

The SDK is open source, maintained in collaboration with Apple, and runs on Linux and all of
Apple's platforms, including macOS, iOS, iPadOS, tvOS, watchOS, and visionOS.

## Full support for the 2026-07-28 specification

[Version 1.0.0](https://github.com/modelcontextprotocol/swift-sdk/releases/tag/1.0.0) of
the Swift SDK fully supports [the 2026-07-28 MCP specification](https://blog.modelcontextprotocol.io/posts/2026-07-28/):

- **Stateless lifecycle ([SEP-2575](https://modelcontextprotocol.io/seps/2575-stateless-mcp)).** `server/discover`,
  per-request `_meta` for protocol version and capabilities, and `subscriptions/listen` are supported.
  `StatelessHTTPServerTransport` serves sessionless HTTP and plugs into whichever HTTP server framework you already use.
- **Multi round-trip requests ([SEP-2322](https://modelcontextprotocol.io/seps/2322-MRTR)).** Servers can
  return an `input_required` result, and clients answer it with their sampling, elicitation, and roots handlers.
  For clients on earlier spec versions, the server sends sampling, elicitation, or roots requests instead,
  so the same handler works for old and new clients alike.
- **Cache hints ([SEP-2549](https://modelcontextprotocol.io/seps/2549-TTL-for-list-results)) and standard request headers ([SEP-2243](https://modelcontextprotocol.io/seps/2243-http-standardization)).** Your server
  can tell clients how long a result stays fresh. The client sends the `Mcp-Method`, `Mcp-Name`, and
  `Mcp-Param-*` headers, so a gateway can route requests without parsing JSON, and the server checks that they match the body.
- **Extensions.** The SDK supports the Tasks extension ([SEP-2663](https://modelcontextprotocol.io/seps/2663-tasks-extension))
  and the older tasks from the 2025-11-25 spec. It also implements the Skills extension
  ([SEP-2640](https://modelcontextprotocol.io/seps/2640-skills-extension)), Server Cards
  ([SEP-2127](https://modelcontextprotocol.io/seps/2127-mcp-server-cards)), and MCP Apps
  ([SEP-1865](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp)),
  except for the View-Host bridge. Tasks, Skills, and Server Cards are still in Beta - their wire format can change in a minor release.
- **Authorization.** `HTTPClientTransport` supports OAuth 2.1 with discovery, Client ID Metadata
  Documents (CIMD), and Dynamic Client Registration (DCR). It also supports
  [client credentials](https://modelcontextprotocol.io/extensions/auth/oauth-client-credentials),
  [Enterprise-Managed Authorization (EMA)](https://modelcontextprotocol.io/extensions/auth/enterprise-managed-authorization),
  and two experimental extensions: [Workload Identity Federation](https://github.com/modelcontextprotocol/ext-auth/blob/main/specification/experimental/workload-identity-federation.mdx), which uses JWT bearer grants,
  and [Demonstrating Proof of Possession (DPoP)](https://github.com/modelcontextprotocol/ext-auth/blob/main/specification/experimental/dpop.mdx).
- **Deprecations ([SEP-2577](https://modelcontextprotocol.io/seps/2577-deprecate-roots-sampling-and-logging)).** Roots,
  Sampling, and Logging are marked deprecated but keep working on every spec version that has them.

The same server code works for old and new clients. Existing clients on 2024-11-05 through 2025-11-25
keep working over stdio and Streamable HTTP, while 2026-07-28 clients use the stateless path.
Over HTTP, use one `Server` per session for older clients, as in the
[HTTP example](https://github.com/modelcontextprotocol/swift-sdk/blob/main/Examples/http-server/main.swift).
We left out the older HTTP+SSE transport, because [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
replaced it in March of 2025. The SDK doesn't validate tool arguments against your input schema, so check them in your handlers.

## The journey to Tier 1

The Swift SDK began as a community-led project that [Mattt](https://github.com/mattt) started
in February of 2025, and its maintainers carried it to version 0.12. This October,
a group of us at Apple joined as maintainers and took on the work of getting it to 1.0 and Tier 1.
We built on their code, a lot of which is still in the SDK today, and wrote most of what's new in
this release. Here's what we focused on:

- **Conformance.** The SDK [passes every server and client test that counts toward Tier 1](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3652)
  in the [MCP conformance suite](https://github.com/modelcontextprotocol/conformance),
  for both 2025-11-25 and 2026-07-28. We run the suite in CI on macOS and Linux.
- **Interoperability.** CI also tests the Swift client and server against the Go and Python SDKs on
  both spec versions, and against the TypeScript SDK for tasks and MCP Apps on 2025-11-25.
- **Documentation.** Every public declaration has a doc comment. The DocC build treats warnings as errors.
  [Our repository](https://github.com/modelcontextprotocol/swift-sdk) has a quick start, guides, and runnable examples.
- **Support and stability.** The SDK follows [semantic versioning](https://github.com/modelcontextprotocol/swift-sdk/blob/main/VERSIONING.md),
  and CI compares the public API with the latest release, so we don't break your code by accident.
- **Platforms.** The SDK also builds for Mac Catalyst, and on Linux you can build static binaries with the
  [Static Linux SDK](https://www.swift.org/documentation/articles/static-linux-getting-started.html). There's no Windows support for now.

Next, we're planning to add the [Events extension](https://modelcontextprotocol.io/extensions/events/overview),
so agents can react to things like a new email or a push to a repo, and the View-Host bridge,
so you can show [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) inside your own app.
The next MCP spec is planned for [March 30, 2027](https://blog.modelcontextprotocol.io/posts/mcp-release-cycle/) – we look forward to supporting it from day one.

## Get started

You'll need Swift 6.2.3 or later, which comes with Xcode 26.2. For Apple platforms, set your
minimum versions in `Package.swift` to macOS 15 and iOS 18 or later, for example `platforms: [.macOS("15.0"), .iOS("18.0")]`.

Add the package to your `Package.swift`:

```swift
.package(url: "https://github.com/modelcontextprotocol/swift-sdk.git", from: "1.0.0")
```

Then add the library to your target:

```swift
.product(name: "MCP", package: "swift-sdk")
```

Here is a complete server with one tool, running over stdio:

```swift
import MCP

let server = Server(name: "hello-server", version: "1.0.0")

await server.addTool(
    Tool(
        name: "greet",
        description: "Greets someone by name",
        inputSchema: [
            "type": "object",
            "properties": ["name": ["type": "string", "description": "Who to greet"]],
            "required": ["name"],
        ])
) {
    arguments, _ in
    let name = arguments["name"]?.stringValue ?? "world"
    return .text("Hello, \(name)!")
}

try await server.start(transport: StdioTransport())
try await server.waitUntilFinished()
```

If you are moving from a 0.x release, you'll need to change your code.
The [migration guide](https://github.com/modelcontextprotocol/swift-sdk/blob/main/docs/migration.md)
lists every change since 0.12.1. If you support systems older than macOS 15 or iOS 18, you will have to stay on 0.12.

## Give us your feedback

If something doesn't work the way you expect, let us know in our
[issue tracker](https://github.com/modelcontextprotocol/swift-sdk/issues). And if you'd like to
help out, the [contribution guide](https://github.com/modelcontextprotocol/swift-sdk/blob/main/CONTRIBUTING.md)
is a good place to start.

## Acknowledgments

The Swift SDK for MCP is maintained by [Jean-Matthieu Schaffhauser](https://github.com/jeanmatthieu),
[Andrey Velichkevich](https://github.com/andreyvelich), [Varun Kumar](https://github.com/varun06),
[Can Arik](https://github.com/canarik), and [Akhil Choran Balan](https://github.com/akhilcb),
together with the broader MCP community. Huge shout-out to everyone who made this release possible!

Special thanks to [Mattt](https://github.com/mattt), who started the project in February of 2025,
and to [Ehsan Azish](https://github.com/EhsanAzish80) for his great contributions to the 1.0 release.
Thanks also to former maintainers [Carl Peaslee](https://github.com/carlpeaslee),
[Maksym Mova](https://github.com/movetz), and [Stephen Tallent](https://github.com/stallent), to
[Dave MacLachlan](https://github.com/dmaclach) and [Anuj Yamdagni](https://github.com/AnujYamdagni)
for their help with performance investigations, and to [Felix Weinberger](https://github.com/felixweinberger)
and [Paul Carleton](https://github.com/pcarleton) for reviewing the Tier 1 assessment.
