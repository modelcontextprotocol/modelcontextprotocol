# SEP-2848: Out-of-Band Approval for Tool Calls

- **Status**: draft
- **Type**: Extensions Track
- **Created**: 2026-06-02
- **Author(s)**: Karl McGuinness
- **Sponsor**: None (seeking sponsor)
- **Working Group**: MCP Fine-Grained Authorization WG (proposed)
- **Extension Maintainers**: TBD (required before review per SEP-2133)
- **PR**: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2848

## Abstract

This SEP proposes out-of-band approval, an optional interaction of the Actionable Denials extension proposed by [SEP-2643](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2643) (`io.modelcontextprotocol/actionable-denials`). It lets an MCP server gate a tool call on an out-of-band approval without keeping the original request open. When the server's authorization decision is a denial that is _requestable_ (something can still approve it) and the request declared the Tasks extension, the server creates a task ([SEP-2663](./2663-tasks-extension.md)) at once and returns it in place of the tool result; a request that did not declare the Tasks extension gets a `-32021` error. It collects any input the approval needs on that task, submits the approval request to its approval backend, and keeps the task `working` while the backend decides out of band. On approval the server re-evaluates policy, claims execution once, executes the tool, and makes the result available through `tasks/get`, with a machine-readable disposition that says whether the tool ran. Out-of-band means that the approval decision is made outside the MCP exchange, by whoever the deployment designates through its approval backend, and never through the client. This differs from Actionable Denials' remediation at a URL and from URL-mode elicitation, where the user completes the remedy at a URL that the client presents. This interaction can collect input that way (see Task Input), but not the decision itself.

The approval protocol runs between the server and its approval backend and never crosses the MCP wire: the client holds a task ID, and every authorization artifact stays on the server. The approval is bound to the exact call that will run, including the arguments the tool will receive and the revisions of the objects it acts on. The backend is pluggable, with the OpenID AuthZEN Access Request and Approval Profile (ARAP) as a worked example (see Example Binding: AuthZEN ARAP). It defines no capability of its own: a server that offers it declares Actionable Denials and the Tasks extension, Actionable Denials' `task` remediation hint signals it, and Actionable Denials makes these rules normative for any server that uses the interaction.

## Motivation

A requestable denial is resolved by whatever the deployment designates, often not a human,
and sometimes several resolvers in sequence (see Use cases). What is constant is that the
decision
happens **out of band and asynchronously**, and may outlive the request, the connection,
and the process that made the call. MCP already has asynchronous execution (tasks,
SEP-2663), connection-level authorization (OAuth 2.1), and externalized per-call policy;
what is missing is the binding that says a call is denied now but approvable later by
something else, and ties that pending decision to a durable task. The input paths tied to
the original request do not survive a disconnect, so without this binding a server facing a
requestable
denial either fails the call and loses the workflow, or blocks until something times out.
This SEP defines the binding and the narrow, MCP-observable behavior around it.

### Use cases

The MCP-facing shape is identical across resolvers:

- **Human reviewer** approves out of band, possibly the next day (for example
  `wire_transfer` above a threshold).
- **Supervising agent or orchestrator** approves programmatically in seconds.
- **Automated policy or risk engine** clears once a condition or grant provisions.
- **External ITSM or IGA system** decides by its own, possibly automated, rules.
- **Four-eyes or break-glass**: a second principal authorizes a sensitive operation.

When no human is present on the client side, the agent itself answers submission input
against the backend's schema on the task (see Task Input).

## Specification

### Relationship to Existing Specifications

Out-of-band approval composes these specifications and defines the binding between them:

- **[Tasks extension](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md) (SEP-2663, `io.modelcontextprotocol/tasks`)** supplies the durable, pollable task, its methods and its statuses.
- **[SEP-2322 (Multi Round-Trip Requests)](./2322-MRTR.md)** supplies the `inputRequests` and `inputResponses` that an `input_required` task and `tasks/update` carry.
- **SEP-2133 (Extensions)** supplies the extension and capability framing.
- **[Actionable Denials](https://github.com/modelcontextprotocol/ext-auth/pull/43) (`io.modelcontextprotocol/actionable-denials`, which continues [SEP-2643](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2643))** is the extension this specification belongs to. It supplies the denial envelope, `io.modelcontextprotocol/authorization` (see Denial Envelope), and the `task` remediation hint that signals this interaction.
- **An approval backend** supplies the approval lifecycle under the contract in Submission and Recovery; ARAP, with a service or adapter that supplies the guarantees the profile does not define, is one backend that provides it (see Example Binding: AuthZEN ARAP).

The MCP server is the Policy Enforcement Point (PEP) and the only party that speaks the approval protocol; the client speaks ordinary MCP. This specification does not redefine the constructs of the authorization decision point or the backend, such as the requestable-denial signal, binding material, the durable handle, and the approval input to re-evaluation.

### Server-Side Flow (Informative)

Non-normative. The only MCP messages are between Client and Server; everything to the right of the server is internal to the PEP and never crosses the MCP boundary.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as MCP Server (PEP)
    participant P as Authorization decision
    participant A as Approval backend

    C->>S: tools/call
    S->>P: authorization check
    P-->>S: deny, requestable
    S->>S: create task (call binding, submission key)
    S-->>C: CreateTaskResult (working, or input_required)
    opt Input the backend needs
        C->>S: tasks/get
        S-->>C: input_required, with inputRequests
        C->>S: tasks/update (inputResponses)
    end
    S->>S: record submission (body, last-acceptance time)
    S->>A: submit approval request (submission key)
    A-->>S: durable handle (stored on the task)
    S->>A: status query
    Note over P,A: Out-of-band resolution<br/>(human, agent, policy, or external system)
    A-->>S: callback (prompts a status read)
    S->>A: status query
    A-->>S: granted, with approval material
    S->>P: re-evaluate with the approval
    P-->>S: allow
    S->>S: checks, execution claim, start record, invoke tool
    C->>S: tasks/get
    S-->>C: completed task with CallToolResult and disposition
```

### Requirements

Out-of-band approval is OPTIONAL. Actionable Denials requires a server that uses this interaction to resolve a denied `tools/call` to follow this specification. Such a server:

- MUST implement Actionable Denials (`io.modelcontextprotocol/actionable-denials`)
- MUST also support the Tasks extension (`io.modelcontextprotocol/tasks`)
- uses out-of-band approval only for `tools/call`, under protocol revision 2026-07-28

### Capability

Out-of-band approval is part of Actionable Denials and defines no capability of its own. A server that offers it declares Actionable Denials and the Tasks extension in its `extensions` capability:

```json
{
  "capabilities": {
    "extensions": {
      "io.modelcontextprotocol/tasks": {},
      "io.modelcontextprotocol/actionable-denials": {}
    }
  }
}
```

Because there is no separate capability, a client cannot learn in advance that a server offers out-of-band approval; it learns per call, from the result. Out-of-band approval defines no client capability either. A server returns an approval task only to a request that declared the Tasks extension (see Handling a Tool Call).

**Wire reference.** Out-of-band approval uses these `_meta` keys:

| Key                                                 | Value                                                                                                               | Where                                                                                                 | An unrecognized value                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `io.modelcontextprotocol/tool-approval-disposition` | string: `approved-executed`, `approved-not-executed`, `denied-not-executed`, `execution-error` or `outcome-unknown` | the `CallToolResult` in the `result` of every completed approval task (see Lifecycle and Task Status) | an approval-aware client treats the operation as possibly executed (see Retry in Lifecycle and Task Status) |
| `io.modelcontextprotocol/tool-approval-joined`      | `true`                                                                                                              | the `CreateTaskResult` of a call that joined an existing task (see Handling a Tool Call)              | none defined; the key appears only in that response                                                         |
| `io.modelcontextprotocol/authorization`             | the Actionable Denials envelope                                                                                     | see Denial Envelope                                                                                   | as Actionable Denials specifies                                                                             |

### Terminology

- **Requestable denial**: an authorization denial that something can still approve, for a call that is eligible for approval and that the server resolves through out-of-band approval (see Eligibility in Call Binding).
- **Approval task**: a task that a server creates under out-of-band approval for a requestable denial.
- **Originating authorization context**, **effective arguments** and **pinned object**: parts of the call binding (see Call Binding).
- **Pending**: said of a task that is neither terminal nor execution-claimed.
- **Awaiting approval**: said of a pending task that re-evaluation has not allowed without an approval, whether or not its approval request has been granted (see Completion).
- **Execution claim**: the atomic transition that authorizes execution; the **start record** is the durable record, written before dispatch, that an invocation has begun (see Completion).
- **Terminal denial**: a completed task whose call was denied before the claim; it carries `isError`, a denial envelope, and the disposition `denied-not-executed`.
- **Fenced**: permanently barred from execution and from submission.
- **Deployment**: the server together with the approval backend and any adapter it relies on. A requirement on a deployment binds them together, and the deployment owns the guarantees that depend on them.
- **Approval-aware client**: a client that interprets `io.modelcontextprotocol/tool-approval-disposition` (see Lifecycle and Task Status).

### Handling a Tool Call

Task creation is server-directed (SEP-2663): the client only declares the Tasks extension, and the server decides per request whether to return a `CreateTaskResult`. The server processes each `tools/call` in this order:

1. **Validate.** It authenticates the caller. For a call to an approval-capable tool, it then checks the `arguments` for duplicate member names and captures the call binding, resolving the effective arguments and pinned objects once (see Call Binding).
2. **Match.** It looks for a non-terminal approval task that matches the call (see Comparisons in Call Binding), and MUST find any such task that exists. If it finds one, it MUST NOT evaluate or execute the call as a new one, and MUST answer it: if the request declared the Tasks extension, with a `CreateTaskResult` that reflects the task's state when it matched, and otherwise with the `-32021` error described below. A call that matches and declared the Tasks extension _joins_ the task, and the joining call's `CreateTaskResult` MUST carry a `statusMessage` that says so, for example "This call matched an existing transfer request. No second transfer was scheduled.", and `io.modelcontextprotocol/tool-approval-joined: true` in its `_meta`. The marker belongs to that response only; the shared task's status and result stay accurate for every observer.
3. **Evaluate.** Otherwise it evaluates the call afresh against its authorization policy.

**The atomic step.** For an approval-capable tool, the server MUST make the match and take the action that evaluation selects in one atomic step, serialized with every other such step on the same match key (the fields that the matching row of Comparisons gives), while independent calls proceed concurrently; a transaction or a conditional write suffices, and no particular lock is required. If the match succeeds within that step, the server answers as step 2 requires and takes no new action. Otherwise the step records what evaluation selected: for an allowed call, its acceptance for execution, which closes the overlap with a live task (a call made after a matching task has ended is still not idempotent); under branch 3 below, a new approval task holding the call binding, the call's declared capabilities and a submission key.

The server MUST NOT execute a tool on a requestable denial alone. When the decision for a new call is "deny", it answers as follows:

1. If the denial is **not** requestable, the server returns the normal denied tool result: a `CallToolResult` with `isError: true` describing the denial, with the denial envelope that Actionable Denials specifies.
2. If the denial **is** requestable and the request did not declare the Tasks extension, the server MUST return a `-32021` (Missing Required Client Capability) error whose `data.requiredCapabilities` names `io.modelcontextprotocol/tasks` under `extensions`, in the form the Tasks extension specifies, and MUST NOT create a task or submit an approval request. The error reports a missing capability, not a denial, so it carries no envelope and does not use `-31403`. Because the server uses out-of-band approval for this call, it returns this error rather than an `undisclosed` result; a denial that the server does not resolve through out-of-band approval follows Actionable Denials alone and can carry `undisclosed`.
3. If the denial **is** requestable and the request declared the Tasks extension, the server creates the task in the atomic step, unless the backend needs input that the client cannot provide (see Input capabilities in Task Input) or a creation limit applies (see Approval-request amplification in Security Implications). It returns a `CreateTaskResult` (`resultType: "task"`) built from one snapshot of the task, under the same status and envelope rules as any other result for it: `input_required` when the backend needs input before it accepts the request, and otherwise `working`; in either case with the denial envelope and a human-readable `statusMessage` (see Untrusted model-facing text in Security Implications). As the Tasks extension specifies, the client reads outstanding `inputRequests` from `tasks/get` or `notifications/tasks`, not from the `CreateTaskResult`.

### Lifecycle and Task Status

The backend resolves the approval request into a terminal state (granted, denied, expired, cancelled, or failed), and a grant triggers the server's re-evaluation (see Completion). The table below maps every outcome to a task status, a denial envelope (see Denial Envelope) and the disposition, `io.modelcontextprotocol/tool-approval-disposition`: a string that MUST be present in the `_meta` of the `CallToolResult` in the `result` field of every completed approval task, and that is not set on a `failed` or `cancelled` task. This table is authoritative for each outcome; other sections say only how a task reaches it. Causes that produce the same response share a row, and the backend's events (a denial, an expiry or a cancellation) apply only to a task awaiting approval.

| Situation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Task status                                               | Denial envelope          | Disposition             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------ | ----------------------- |
| Pending: awaiting input, submission, a decision or re-evaluation after `retry`, or a check that was transiently inconclusive                                                                                                                                                                                                                                                                                                                                                                 | `working`, or `input_required` while input is outstanding | `available`, `task` hint | none yet                |
| Execution claimed, result not yet stored; the tool may have run                                                                                                                                                                                                                                                                                                                                                                                                                              | `working`                                                 | none                     | none yet                |
| The tool was authorized and executed once                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `completed`                                               | none                     | `approved-executed`     |
| The tool was invoked and failed; a side effect may have occurred, unless the body states that a pinned condition refused the effect                                                                                                                                                                                                                                                                                                                                                          | `completed`, `isError`                                    | none                     | `execution-error`       |
| Execution was authorized, but the invocation never started before the execution deadline, so no side effect occurred                                                                                                                                                                                                                                                                                                                                                                         | `completed`, `isError`                                    | none                     | `approved-not-executed` |
| The invocation began (a start record exists), but its outcome is unknown at the execution deadline; the tool may have run, and its effects may still occur                                                                                                                                                                                                                                                                                                                                   | `completed`, `isError`                                    | none                     | `outcome-unknown`       |
| Denied by the backend, by re-evaluation after a grant (`deny` or `none`), or by a final denial that ends the task before a grant (see Completion)                                                                                                                                                                                                                                                                                                                                            | `completed`, `isError`                                    | `unavailable`            | `denied-not-executed`   |
| Any other denial: the approval was insufficient (`request`), a denial that ends the task before a grant and is not final (see Completion), a check at execution failed definitively (principal, credential, changed tool, pinned object or meaning), another task's claim had already consumed the approval, the request or the approval expired or the pending deadline passed, the backend cancelled the request before the claim, or the client declined or cannot provide required input | `completed`, `isError`                                    | `undisclosed`            | `denied-not-executed`   |
| Before the execution claim: a JSON-RPC protocol error; for a task awaiting approval, a definitive submission failure or no stored handle at the submission's last-acceptance time; or a non-transient backend or infrastructure failure that Transient failures does not keep pending (see Failure for the `error` it carries)                                                                                                                                                               | `failed` (carries the SEP-2663 `error` object)            | none                     | not set                 |
| Client cancellation wins before the execution claim (by `tasks/cancel` or by cancelling a call before its response; see Cancellation)                                                                                                                                                                                                                                                                                                                                                        | `cancelled`                                               | none                     | not set                 |

`denied-not-executed` means that the call was denied before the claim, so the tool did not run. In the values that begin with `approved-`, approved means that the server authorized execution; it does not imply an out-of-band grant, since a task that re-evaluation allows before a grant runs without one (see Completion). Future versions of this specification may define more values.

**What the body says.** The denied-versus-executed distinction MUST also be stated in the `CallToolResult` body, not only in `_meta`: the `content` MUST state whether the tool was invoked and whether its effect occurred, did not occur, or may have occurred with the outcome unknown, and it MAY also appear in `structuredContent` where the tool's `outputSchema` permits, so that the model behind a client that implements only the Tasks extension can read it. For `execution-error` and `outcome-unknown`, the `content` MUST also tell the model not to repeat the call automatically unless repeating it is independently known to be safe. The body, the disposition and the envelope MUST agree.

**Retry.** An approval-aware client MUST NOT retry an operation automatically when its disposition is `execution-error` or `outcome-unknown`, because its side effect may have occurred, unless repeating the operation is independently known to be safe. An approval-aware client that does not recognize a disposition value MUST treat the operation as possibly executed and MUST NOT retry it automatically. `approved-not-executed` reports what happened to this call; it does not invite the client to repeat it.

**Precedence.** When a check that immediately precedes the claim fails definitively for the same pass in which the backend or the re-evaluation denies the call, the envelope carries `undisclosed`.

**Finality.** Once a task is terminal (`completed`, `failed`, or `cancelled`), it is final, permanently fenced against execution, and MUST NOT be reopened; a terminal task MUST NOT change to `failed`, which would erase its disposition. Only a winning cancel transition makes a task `cancelled`; when the backend cancels the request of a task awaiting approval, before the claim, the task completes as a terminal denial. A backend event that arrives after the execution claim or after the task is terminal, including the backend's report of a cancellation that the server requested, MUST NOT change the task.

**Failure.** A task MUST enter `failed` only before an execution claim; any failure after the claim MUST be a `completed` `CallToolResult` with `approved-not-executed`, `execution-error` or `outcome-unknown`, so that a possible side effect is never hidden behind `failed`. A `failed` task also cancels its approval request (see Cleanup in Submission and Recovery). Unlike a denial, `failed` reports no authorization outcome, so it places no restriction on calling again. When the server completes a task as `failed` for an internal, submission or infrastructure failure, the task's `error` carries `-32603` (Internal error); when the underlying request itself met a JSON-RPC error before the execution claim, the task carries that error, as the Tasks extension requires.

**Transient failures.** If the server cannot reach its authorization decision point or the backend, to submit, to deliver an answer or to read status, or a check at execution fails for a transient reason, the task stays pending rather than entering `failed`: the server tries again with bounded exponential backoff and jitter until the pending deadline (see Deadlines and Retention), after which the task completes as a terminal denial for expiry. A submission of a task awaiting approval that has no stored handle at its last-acceptance time instead completes the task as `failed` (see Recovery in Submission and Recovery).

#### Denial Envelope

The server includes the Actionable Denials envelope under `io.modelcontextprotocol/authorization`; while a task is pending, it carries `reason: "insufficient_authorization"`.

- **Meaning.** The envelope asserts that the operation has not been performed: a `working` or `input_required` task with the envelope has not been execution-claimed, and a `working` task without it has been claimed, so the tool may already have run.
- **Placement.** While the task is pending, the envelope goes in the `_meta` of the `CreateTaskResult`, of each `tasks/get` result and of each `notifications/tasks` notification; the server MUST repeat it on every such result and notification, so that a client resuming after a restart with only the `taskId` can still tell that the call has not been carried out. On a terminal denial, it goes only in the `_meta` of the `CallToolResult` in the task's `result` field.
- **Remediation and hints.** The lifecycle table gives the `remediation` and any `task` hint. A `task` hint appears only while the task is pending, and a terminal denial carries no hints: there, `unavailable` tells the client not to retry the call, and `undisclosed` says that a remedy may exist that the result's `content` describes.
- **Removal at the claim.** The execution claim is the point at which, in Actionable Denials' terms, the server begins carrying out the request. From the claim onward the server MUST NOT include the envelope in any `CreateTaskResult`, `tasks/get` result or `notifications/tasks` notification for the task, and SHOULD send a `notifications/tasks` notification to subscribers when it claims, so that they learn the envelope is gone. The envelope MUST NOT appear on an `execution-error` or `outcome-unknown` result, where the server cannot assert that the operation was not performed.

Out-of-band approval does not emit the optional `authorizationContextId` of Actionable Denials; the `taskId` already correlates the denial with its resolution.

### Task Input

The approval request may need input before or during the approval, such as a justification, a ticket reference, or fields of the backend's submission schema and forms. The server collects all of it on the task, as outstanding `inputRequests` (SEP-2322) on an `input_required` task, not through a standalone `elicitation/create`, which SEP-2260 disallows. The client answers with `inputResponses` via `tasks/update`. A client that cannot handle an outstanding input request MUST leave its key unanswered, and can answer the others; `decline` and `cancel` keep their meaning in MCP elicitation. Before it acknowledges the `tasks/update`, the server MUST durably record each answer with its _input key_, the `inputRequests` key under which the task asked for it, so that recovery can finish delivery without asking again. For input that the backend requests, the server keeps a durable mapping from each input key to the backend's outstanding request; how the backend identifies that request is up to the deployment. Answers to keys that are not outstanding follow the Tasks extension. The task returns to `working` once no answer remains outstanding.

- **Before submission.** The server MUST NOT submit the approval request until the input that the backend requires before it accepts the request is complete. Answers that the client gives through `inputResponses` become part of the recorded submission body; input entered on a form that the backend hosts stays with the backend, which reports its completion (see the backend contract in Submission and Recovery). For a `url`-mode input request, the server MUST confirm with the backend that the input is complete; while an interaction that the user answered with `accept` is incomplete, it does not submit and can request the input again under a new key.
- **During the workflow.** When the backend requests more input, the task becomes `input_required` again, and the server delivers each `accept` answer to the backend, correlated to the outstanding request and identified as requester input. On recovery, while the task awaits approval, it delivers again, through the same mapping, each recorded `accept` answer to input that the backend requested after submission, unless the backend's status shows that answer as accepted; the backend applies each answer at most once (see Submission and Recovery).
- **Declined input.** If the client answers required input with `decline` or `cancel`, the server completes the pending task as a terminal denial and applies Cleanup (see Submission and Recovery). Recording such an answer and completing the task MUST be one durable atomic operation, which succeeds only while the task is pending and the input key is outstanding and competes with the execution claim like every other transition out of the pending state; the server acknowledges the `tasks/update` only after it, and never delivers a `decline` or `cancel` to the backend. The body says that the input was declined.

**Input capabilities.** The call that created the task decides which input the server may request, and the server records its capabilities alongside the call binding. The server MUST NOT request input of a kind that the creating call did not declare (SEP-2322). For example, it MUST NOT include an `elicitation/create` request unless that call declared the `elicitation` capability for that mode (`elicitation.form` or `elicitation.url`). The capabilities declared on a `tasks/get`, or on a `subscriptions/listen` that requests task status notifications, decide only whether the caller can poll or subscribe: such a request that does not declare the Tasks extension gets the `-32021` error that the Tasks extension requires, and a successful poll, or a notification sent on a subscription, reports every outstanding input request recorded on the task, whatever that poll or subscription declares. Taking in-task input capabilities from the creating call, and reporting outstanding input to every poll and subscription, await confirmation from the core and Tasks maintainers (see Differences from Core MCP and Tasks). When the backend requires input that the client cannot provide through any request kind the call declared:

- **Before the task is created**, the server MUST NOT create a task or submit the approval request. It returns a `CallToolResult` with `isError: true` that says which input is missing, with `remediation: "undisclosed"` in the envelope, as Actionable Denials requires when the client lacks the capability the remedy needs.
- **Once the task exists**, the server MUST NOT set the task to `input_required`. It completes the task as a terminal denial whose body states that required input could not be collected.

How the backend's request schema maps onto `inputRequests` is implementation-specific.

### Call Binding

The `taskId` refers to a pending decision; it is never a grant. The server captures the call binding when it validates the call and never changes it. Execution runs from the binding, not from a fresh client call, and authority is re-derived at execution against it (see Completion). The binding holds:

- the tool name;
- the complete tool arguments, stored in full because execution runs from them long after the call (see Durable sensitive state in Security Implications). When this specification compares arguments, it compares them as JSON values: object member order does not matter, array order does, an absent member differs from a member whose value is `null`, and numbers compare by exact decimal value, so `1` and `1.0` are equal and the server MUST parse numbers without merging two distinct values. For an approval-capable tool, the server MUST answer a call whose `arguments` contain duplicate member names with a tool result with `isError: true`, detecting them where the request first enters a trusted parser, before parsing collapses them. Duplicate protocol-level members that make the request ambiguous, such as two `name` members in `params`, instead get `-32600` (Invalid Request);
- the **effective arguments**: the server validates the arguments under the tool handler's actual argument rules, resolves any default that changes the effect, and captures the values the handler will receive. It renders the effective arguments to the approver and dispatches from them. If the handler would round a value that the call gave (for example, `9007199254740993`) or independently recompute a default that changes the action, the call is not eligible for approval unless the implementation can preserve the reviewed value;
- the **pinned objects**: every server-side subject or resource that determines who or what the call acts on, and every server-side object whose content determines the approved effect, whether the arguments name it (`publish_draft(A)`) or the server resolves it (`publish_current_draft()` acts on whichever draft is current, and a role grant can act on whichever account is currently selected). For each, the binding holds the object's identity and, when its content determines the effect (as for an invoice whose amount or payee can change), the revision that the approver is shown. Both are resolved once, using values that can never later denote a different object or, for a pinned revision, different content (an immutable revision ID, or an identity together with a content digest);
- the **originating authorization context**: the issuer-qualified subject of the requester principal, the authenticated client identifier within its registration authority, and the ordered chain of issuer-qualified delegation identities. The server uses these components, not the presented token, for task creation, matching and task access, and all three must match; a token refresh preserves the context when they stay equal, and a new client registration is a different caller. The context verifiably identifies the principal on whose behalf the call is made only when it can be authenticated as such: a workload acting for itself qualifies only when its registration establishes that it acts for no other user, a gateway acting for several users only when it supplies a verifiable identity for the user it acts for, and a caller-supplied label establishes nothing. Agents that share all three values share task access.

**Eligibility.** A denial is requestable only when the call is eligible for approval, and the server MUST treat a denial of an ineligible call as not requestable, with `remediation: "undisclosed"`. A call is ineligible when its tool cannot preserve the identities, and any pinned revisions, of its pinned objects through invocation, or cannot receive each argument value exactly as the call gave it, apart from defaults that the server resolves and renders, or when its originating authorization context does not verifiably identify the principal on whose behalf it is made. An _approval-capable_ tool is one whose calls the server can answer with an approval task. If a tool's configuration changes, the server still serves the tool's existing tasks and applies Completion's checks before any claim.

**Comparisons.** Two decisions compare a call or a grant with a task's call binding (and, for a grant, with the task's submission). For each, the server MUST compare the fields that this table gives, and the comparison succeeds exactly when every field agrees, except that a grant passes exactly when both facts in its row hold:

| Decision                                                   | Fields compared                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Matching a call to a task (step 2 of Handling a Tool Call) | the call's originating authorization context, tool, arguments, effective arguments, and pinned object identities and revisions, as captured in its binding, with those of the task                                                                                                                                         |
| Using a grant at the claim (The approval, in Completion)   | two facts: trusted evidence ties the grant to the request submitted under the task's submission key; and the backend's grant semantics authorize this exact bound invocation, including the originating authorization context, tool, effective arguments, and pinned object identities and revisions of the task's binding |

A grant can authorize more than the bound invocation: a grant with a 100 USD ceiling, issued on the request for a submitted 80 USD transfer, authorizes that transfer. The ceiling alone cannot establish that anyone approved this transfer.

A `tasks/update` carries no tool or arguments, so for it the server instead authorizes the caller against the `taskId`.

**What the approver sees.** The approval request MUST show the tool, its effective arguments, and the identity of each pinned object, with its revision where one is pinned. The deployment MUST ensure that every renderer distinguishes the effective arguments, pinned object identities and revisions, and requester input from its own text, marks requester-influenced values as unverified, and escapes control, bidirectional, and invisible characters for display. This includes input entered directly on a backend form. Requester-supplied input is attacker-influenced text: a model can describe a large transfer as routine. The bound values used for execution remain exact. The server MAY redact secrets from the binding for display if the approver can still tell what will run. If the server already retains a disclosable `outcome-unknown` result for an identical call in the same originating authorization context, the approval request SHOULD say so.

The server MUST NOT surface the backend's binding material or API endpoints to the client. A user-facing form page MAY reach the user through a `url`-mode `elicitation/create` input request, under [MCP's rules for URL elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation#safe-url-handling).

### Submission and Recovery

**Approval backend contract.** Out-of-band approval depends only on this abstract contract:

| The backend                                                                                                                                                                                                                       | When                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| accepts an approval request idempotently under a server-supplied submission key, and returns a durable handle                                                                                                                     | always                               |
| enforces each submission's last-acceptance time: a submission after it, or under a key with a cancellation record, creates no request                                                                                             | always, itself or through an adapter |
| resolves the request out of band (granted, denied, expired, cancelled, or failed), and bounds the approval by an expiry                                                                                                           | always                               |
| on a grant, returns approval material for re-evaluation, an approval identifier that is unique within the backend and stays the same across status reads and handles, and the submission key under which the request was created  | always                               |
| answers an authoritative status query for a handle, reporting the request's state, any approval material, and anything in the next row                                                                                            | always                               |
| reports requests for more input, retry-after hints and changes to its deadline                                                                                                                                                    | where it has them                    |
| accepts answers correlated to the outstanding request, applies at most one answer to each input request it makes, however often an answer is delivered, and reports in its authoritative status whether it has accepted an answer | when it requests input               |
| reports whether the requester has completed a form page                                                                                                                                                                           | when it supplies one                 |

A conforming deployment MUST ensure that repeating the same submission under its key yields one approval request and the same handle until the submission's last-acceptance time, and that the backend, or an adapter in front of it, applies at most one answer to each input request it makes, however often an answer is delivered. A backend can provide both natively or through an adapter, and idempotent submission also through a service-enforced unique field with atomic create-or-return semantics. The server, not the backend, performs the re-evaluation, so the server's authorization decision stays authoritative. The backend MAY support cancellation by handle, and the backend or an adapter MAY support cancellation by submission key, which affects only requests created under that key.

**Submission.** The task is the first durable record of the call. The atomic step that creates it MUST record a fresh, opaque, high-entropy submission key, which identifies the task's one submission. A conforming deployment MUST give each submission an absolute _last-acceptance time_, after which the backend, or an adapter in front of it, accepts no submission under its key, retaining the key and any cancellation record for it (the backend's or adapter's record that the server cancelled requests under that key) through that time. Before it contacts the backend, the server MUST record on the task the exact submission body and requester context needed to reproduce an equivalent request, and the submission's last-acceptance time. It chooses that time when it records the submission, within any bound it sets on pending deadlines, and it submits only under the task's key. Until it stores a handle, the server MUST keep the pending deadline of a task awaiting approval no earlier than that last-acceptance time. The server MUST persist the returned handle with the task, and MUST bind a backend handle to at most one task.

**Recovery.** The server MUST NOT submit, or submit again, the approval request of a task that is not awaiting approval; such a task's request is cancelled under Cleanup once the task ends or claims. A task awaiting approval, with a recorded submission and no stored handle, is recovered by submitting again under the same key, which returns the original handle; if it still has no stored handle at that submission's last-acceptance time, it completes as `failed`, even if its pending deadline has also passed, and before then a transient submission failure keeps it pending. A submission failure is _definitive_ when the backend explicitly and permanently rejects the submission, or when a local invariant fails, such as a returned handle that is already bound to another task; a definitive failure of the submission of a task awaiting approval also completes the task as `failed`. Any other failure, such as a timeout or a delivery whose outcome is unknown, is transient: the server submits again under the same key until the last-acceptance time, waiting for any retry delay that a throttling or unavailable response supplies.

**Cleanup.** When a task ends before the execution claim, or makes the execution claim without an approval, the server MUST cancel any approval request that may still be open, by each route the backend supports: by handle whenever it has one, and by submission key for every request the backend accepted under that key before the last-acceptance time, including one accepted after the first cancellation attempt. It MUST NOT cancel, by either route, a request whose handle is bound to another task; this takes precedence over the routes above. The server MUST NOT start this cleanup while the task is pending, so that a cancellation it requested cannot change the task (see Finality in Lifecycle and Task Status). The local fence prevents execution even if cleanup fails, and a later grant for a terminal task MUST NOT revive it.

**Tracking.** While a task is awaiting approval, the server tracks the approval by reading the backend's status source, by polling it or when an authenticated callback prompts it (see Callback authenticity in Security Implications). When it stores the handle of a task awaiting approval, and when it recovers a task awaiting approval that has one, the server MUST query the backend's authoritative status. Whenever it re-evaluates after a grant, the server MUST recover the approval material from protected storage or from the backend's status source while the approval is valid.

**Shared state and deadlines.** The records these rules depend on (tasks with their submission keys and handles, claims, start records, joins, response commitments, handled call cancellations, and consumed approval identifiers) MUST be visible, with the atomicity the rules require, to every server instance that can answer for them. A consumed approval identifier is kept at least until its approval expires. Any instance can drive a task's submission, recovery, cleanup and deadlines, and every timer these rules rely on MUST fire even if the instance that set it stops. Each deadline MUST hold at the moment the transition it governs takes effect, allowing for clock uncertainty and for any delay between checking the deadline and committing the transition; a record, cleanup or permission that lasts until a deadline MUST NOT end before that deadline has passed under the same accounting.

### Completion: Re-Evaluate, Then Execute

When the approval request of a task awaiting approval is granted, the server MUST re-evaluate authorization with the approval as an input, against the call binding and current policy, so that the decision is authoritative when it is enforced. An approval is an input to a new, server-internal decision, not a standing grant. For audit, a server can record which policy version produced each decision. At the claim it evaluates current policy. The re-evaluation has one of four outcomes:

- **allow**: proceed to execution.
- **retry** (the approval is valid but a backing grant has not been provisioned, or a transient hold applies): the task stays `working`. The server waits for the backend's retry-after hint, or uses bounded exponential backoff with jitter, then re-evaluates, and MUST stop once the approval expires. The server MUST NOT complete the task as a denial solely because re-evaluation returned `retry`. If the task is still awaiting successful re-evaluation when the pending deadline is reached, the server MUST complete it as a terminal denial for expiry.
- **request** (this approval does not suffice, but a fresh approval request might): the task completes as a terminal denial whose body says that the approval obtained was insufficient. A task represents one approval request and at most one tool invocation.
- **deny or none**: the task completes as a terminal denial.

When the server re-evaluates the bound call before a grant, for example because authorization changed while it collected input, it resolves the same task, according to whether the task still depends on an approval:

- **While the task awaits approval**, a requestable denial leaves it waiting. If the call is now allowed, the server sets the task `working`, withdrawing any outstanding input request, and the task proceeds to the checks below without an approval. If the denial is no longer requestable, the task completes as a terminal denial.
- **Once the task has proceeded without an approval**, it no longer awaits approval and never returns to it. The server keeps its backend handle only for Cleanup, does not track or read the backend's status for it, and a later backend event for its approval request does not change it. If a later evaluation before the claim, such as the one that replaces an allow decision that has grown too old, does not allow the call, the task completes as a terminal denial, even when that denial is requestable.

A terminal denial here carries `remediation: "unavailable"` when the denial is final and `undisclosed` otherwise. A decision point that cannot be reached follows Transient failures in Lifecycle and Task Status.

An approval does not substitute for caller authentication. Immediately before the claim, the server makes these checks:

1. **Authorization inputs.** Every other authorization input MUST be re-read for these checks, not carried over from the original call: whether that caller is still a valid principal, the subject and resource state, risk and environmental attributes, the downstream credential, and policy. If the claim uses a grant that the backend can revoke, these checks MUST obtain current evidence that the grant is still valid, for example by reading the backend's status; an inconclusive read follows Transient failures in Lifecycle and Task Status.
2. **The call binding.** The server MUST validate the call binding in these checks; if the tool implementation, its schema or the authorization mapping changed in a way that could alter what the call does or how it is authorized while the task was pending, it MUST evaluate against that change or fail closed.
3. **The approval.** For a task with an approval, these checks MUST establish, from the backend's trusted state or from integrity-protected approval material, that the grant passes the comparison that Comparisons, in Call Binding, gives for a grant; the bound values need not all appear literally in the grant, and a returned handle is not by itself such evidence. They take the approval's identifier from the same source.
4. **Pinned objects.** For each pinned object, these checks MUST confirm that the object still resolves as bound and, where a revision is pinned, is at that revision.
5. **Outcome.** If every check passes, the server claims (see Claim and start record). If a check fails definitively, the server MUST complete the task as a terminal denial without executing. A failure that Transient failures in Lifecycle and Task Status keeps pending, including an unreachable decision point or status source, an inconclusive read of a revocable grant (item 1), and a check that is inconclusive because a service it depends on, such as an identity service, is transiently unavailable, leaves the task pending. Any other non-transient backend or infrastructure failure completes the task as `failed` (see Failure in Lifecycle and Task Status). Any other failed or inconclusive check counts as a definitive failure.

**Downstream credentials.** A task's _credential bound_ is the approval's expiry; for a task without an approval, it is the pending deadline until the claim and the execution deadline from the claim. The server MUST NOT obtain or refresh a downstream credential after the credential bound, and MUST bound any authorization-decision or downstream-response cache it keeps by the credential bound, except the task's retained terminal result. The server obtains any downstream credential itself, from the originating authorization context, and any earlier credential or policy expiry still applies. A credential obtained before the credential bound MAY be used to finish an invocation claimed before that bound.

**Claim and start record.** The server MUST execute the approved tool at most once per task, and execution MUST be guarded so that a crash cannot execute a side effect twice: the server MUST NOT begin an invocation except by having the worker that holds the execution claim's claim token durably write the start record. The server MUST perform each of these two transitions atomically, as a compare-and-set on the task and, for a task with an approval, on the approval's identifier, and only as this table shows:

|                    | Execution claim                                                                                                                                                                                                                                                                                                           | Start record                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who may perform it | a worker, once the checks above pass                                                                                                                                                                                                                                                                                      | only the worker that holds the claim's claim token                                                                                                                                |
| What must be true  | the task is not claimed, cancelled or terminal; any approval has not expired; the pending deadline has not passed; the allow decision is no older than the server's maximum decision age, a finite server-configured bound; and, for a task with an approval, no claim of any task has consumed the approval's identifier | the task is not terminal, its execution deadline has not passed, and no start record exists                                                                                       |
| What it writes     | the claim and its claim token, the task's execution deadline, and, for a task with an approval, the consumption of the approval's identifier, in the same atomic step and visible to every task                                                                                                                           | the start record, durably, before dispatch                                                                                                                                        |
| If it loses        | a cancellation or expiry that precedes the claim wins (see Cancellation); with an allow decision that is too old, the server re-evaluates before it claims; if a claim of another task has consumed the approval's identifier, the task completes as a terminal denial whose body says that the approval was already used | the worker abandons the invocation; writing the start record competes with completing the task as `approved-not-executed` at the execution deadline, and exactly one of them wins |

Every other transition out of the pending state (denial, cancellation, expiry or failure) is the same kind of compare-and-set and competes with the claim, so exactly one of them or the claim wins. The claim is the irrevocable authorization-enforcement point, and it does not make the task terminal: its status stays `working` until the final result is stored. A server SHOULD keep the interval between the checks and the claim short, because a revocation within it goes unnoticed.

**Invocation.** Once the claim succeeds, the server invokes the tool at most once and MUST carry through an invocation it has begun, even if the approval expires during it. After the claim the server MUST NOT resolve a pinned object again: it MUST invoke the tool with the effective arguments, against the pinned identities and revisions, or have them enforced as conditions where the effect occurs, so that a later change to which object is current, or to its content, cannot change what runs. If such a condition refuses the effect, the task completes `execution-error`, with a body that states that the tool was invoked, which condition failed (a pinned object could no longer be used, or its pinned revision no longer matched), and that the effect did not occur, for example: "The tool was invoked. The transfer was refused because the invoice revision changed. No transfer occurred." Where the tool supports it, the server SHOULD also enforce the execution deadline as a condition where the effect occurs. If the server cannot determine whether invocation or the side effect completed, it MUST NOT re-invoke.

**At the execution deadline.** The claim sets the _execution deadline_, by which the invocation must begin and its outcome be known. Recovery never begins an invocation: for a task recovered after its claim, the server accepts a result from the worker that claimed it until the execution deadline. An invocation still running then continues, subject to any deadline condition enforced where the effect occurs, but its result does not change a task that is already terminal. At the deadline, the server completes the task according to what it has:

| The server has                     | The task completes as                                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| a known result                     | that result, which takes precedence                                                                                   |
| a start record and no known result | `outcome-unknown`, and its body says: "The tool may already have run. Its effects may still occur after this result." |
| a claim only, with no start record | `approved-not-executed`, with `isError: true` and no envelope                                                         |

An invocation that fails because a downstream credential could not be refreshed completes `execution-error` if the server knows its outcome, and `outcome-unknown` otherwise.

### Cancellation

A `tasks/cancel` request attempts the same kind of atomic transition as the execution claim, from the pending state to `cancelled`. Only a winning transition moves the task to `cancelled` and durably fences it against execution; if the execution claim already won or the task is already terminal, the cancel is a no-op. A winning cancel also cancels the approval request (see Cleanup in Submission and Recovery), but the local fence, not backend cancellation, guarantees that the tool does not run. Per SEP-2663, `notifications/cancelled` MUST NOT be used to cancel a task. The server MUST NOT both execute the tool and report `cancelled`.

A server SHOULD attempt the cancel transition before it acknowledges `tasks/cancel`. An authorized `tasks/cancel` for a known task receives the normal empty acknowledgement even when the execution claim has already won, so an approval-aware client SHOULD observe the terminal status before discarding the task ID, and read the outcome from its status and disposition.

**Cancelling a call before its response.** A `tools/call` can be cancelled while its response is outstanding, by the transport signals that core MCP defines: `notifications/cancelled` on stdio, and on Streamable HTTP a disconnect that the server observes on the outstanding request, whoever caused it. _Response commitment_ is the server's durable decision, made when the complete `CreateTaskResult` is ready and immediately before it hands that response to the transport, to send it to that `tools/call`; creating or joining a task does not by itself commit a response. A crash after the atomic step creates or joins a task for the call, whether before commitment or between commitment and delivery, is a lost response (see Recovering the result in Limitations). The server MUST serialize its handling of such a cancellation with every atomic step of Handling a Tool Call on the call's match key and with every response commitment for the task. If the cancellation wins before the atomic step creates or joins a task for the call, the call neither creates nor joins a task, and the server submits nothing for it. If it arrives after the call created or joined a task but before that call's commitment, the server never commits that call, and that call's `CreateTaskResult` no longer counts as outstanding. If, then, no other call's `CreateTaskResult` for the task has been committed or is still outstanding, the server attempts the cancel transition on the task, which no client holds. Otherwise the cancellation affects only that request: only `tasks/cancel` cancels the task, so a client that merely stopped waiting does not cancel work that another caller may be observing.

### Deadlines and Retention

**Pending deadline.** For a task awaiting approval, the _pending deadline_ is the backend's request deadline before a grant and the approval's expiry after it, and, while the task has neither, for example while it collects input, a finite deadline that the server sets. Once re-evaluation allows a task without an approval, its pending deadline is a finite deadline that the server sets. A server SHOULD bound the longest pending deadline it accepts so that pending tasks do not accumulate without limit; if the backend sets or extends a deadline beyond that bound, the server's bound applies. If the pending deadline passes before the execution claim, or the approval request or the approval of a task awaiting approval expires before then, the server MUST stop honoring the approval and durably fence the task against a late approval or callback. The task then completes as a terminal denial whose body notes the expiry, unless Recovery in Submission and Recovery completes it as `failed` because its submission has no stored handle at the last-acceptance time.

**Retention.** The server MUST extend `ttlMs` when needed so that `createdAt` plus `ttlMs` covers the earliest expiry that this table permits for the task's phase, where _result retention_ is how long the server keeps a terminal result retrievable:

| Phase             | Earliest permitted expiry                          |
| ----------------- | -------------------------------------------------- |
| Pending           | the current pending deadline plus result retention |
| Execution-claimed | the execution deadline plus result retention       |
| Terminal          | the time of terminalization plus result retention  |

The server MUST NOT delete a task before its expiry, or an execution-claimed task before it is terminal; after that, the server MAY delete it. A `ttlMs` of `null` means unlimited (SEP-2663) and satisfies every bound. The creation-time `ttlMs` is provisional, because the backend often sets or extends its deadlines after submission: when the server learns of a later pending deadline, it MUST extend `ttlMs` (reported on `tasks/get` and `notifications/tasks`).

### Client Behavior

The client carries only the server-generated `taskId`, and the server MUST NOT require it to read, store, or forward any authorization artifact. A client that implements only the Tasks extension learns whether the tool ran from the `CallToolResult` body; an approval-aware client can also read it from the disposition (see Lifecycle and Task Status).

When a task completes as a terminal denial because its pending deadline passed, the client MUST NOT automatically repeat the call. The caller MAY explicitly initiate a new call with the same arguments. The server evaluates that call afresh. Actionable Denials defines when a repeated call is a retry.

An approval-aware client SHOULD count one operation per `taskId`, even when two of its calls receive the same task (see the joined marker in Handling a Tool Call); a winning `tasks/cancel` on that task affects every caller observing it. An approval-aware client SHOULD persist task IDs durably, as the Tasks extension recommends, because repeating the call does not reliably find the original task (see Recovering the result in Limitations).

### Differences from Core MCP and Tasks

Out-of-band approval differs from core MCP and the Tasks extension in these places; each rule is stated where it applies. The two rows on in-task input await confirmation by the core and Tasks maintainers.

| Core MCP or Tasks extension                                                                                                                             | Out-of-band approval                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A task whose request ends in a JSON-RPC error uses `failed`, and a server MAY mark a task `failed` at any point after its TTL elapses                   | Only before the execution claim; after it, every outcome is a `completed` `CallToolResult`, and a terminal task never changes to `failed` (see Lifecycle and Task Status)                                                                                                    |
| A server chooses `ttlMs` and may change it                                                                                                              | `ttlMs` covers the earliest expiry for the task's phase, extended as deadlines move (see Deadlines and Retention)                                                                                                                                                            |
| A server MAY use task IDs as bearer tokens, and SHOULD return `-32602` for an invalid or nonexistent `taskId` on `tasks/update` and `tasks/cancel`      | Every task method is authorized against the originating authorization context, and the server MUST answer an unknown task and another caller's task with the same `-32602` (see Security Implications)                                                                       |
| A client may discard a task's state as soon as it sends `tasks/cancel`                                                                                  | An approval-aware client should observe the terminal status first, because the acknowledgement does not say whether execution already won (see Cancellation)                                                                                                                 |
| A `CreateTaskResult` carries the seed state for a task the request created                                                                              | A call that matches a non-terminal task receives a `CreateTaskResult` for that existing task (see Handling a Tool Call)                                                                                                                                                      |
| A client cancels a task with `tasks/cancel`, never with `notifications/cancelled`                                                                       | Cancelling a call before its response is committed, when no other call's response for the task is committed or outstanding, also attempts to cancel the task, which no client holds (see Cancellation)                                                                       |
| A server does not infer a client's capabilities from prior requests (core), and sends no input request of a kind the client has not declared (SEP-2322) | Proposed departure: the call that created the task decides which new in-task input the server may issue later (see Input capabilities in Task Input)                                                                                                                         |
| The same SEP-2322 rule, for a `tasks/get` result or a `notifications/tasks` notification                                                                | Open interpretation: returning input that is already outstanding does not count as issuing it again, so every successful poll and notification reports it, whatever the poll, or the subscription carrying the notification, declares (see Input capabilities in Task Input) |

### End-to-End Example

The examples omit the SEP-2575 per-request metadata (protocol version, client information, and client capabilities) that a real request carries.

The client, having declared `io.modelcontextprotocol/tasks` in its per-request capabilities, calls a tool:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "wire_transfer",
    "arguments": { "to": "acct-991", "amount": 50000 }
  }
}
```

The server's decision is a requestable denial. The server creates a task, returns it instead of the tool result, and submits the approval request:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "resultType": "task",
    "taskId": "786512e2-9e0d-44bd-8f29-789f320fe840",
    "status": "working",
    "statusMessage": "This call requires approval.",
    "createdAt": "2026-06-02T10:30:00Z",
    "lastUpdatedAt": "2026-06-02T10:30:00Z",
    "ttlMs": 604800000,
    "pollIntervalMs": 15000,
    "_meta": {
      "io.modelcontextprotocol/authorization": {
        "reason": "insufficient_authorization",
        "remediation": "available",
        "remediationHints": [{ "type": "task" }]
      }
    }
  }
}
```

While the approval is pending, `tasks/get` returns the same `working` task with the envelope. After the approval is granted, the server re-evaluates and claims execution; from then on `tasks/get` returns a `working` task without the envelope. Once the tool has run, `tasks/get` returns the completed task:

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "result": {
    "resultType": "complete",
    "taskId": "786512e2-9e0d-44bd-8f29-789f320fe840",
    "status": "completed",
    "createdAt": "2026-06-02T10:30:00Z",
    "lastUpdatedAt": "2026-06-03T09:05:00Z",
    "ttlMs": 604800000,
    "result": {
      "resultType": "complete",
      "content": [
        { "type": "text", "text": "Transfer of $50,000 to acct-991 completed." }
      ],
      "isError": false,
      "_meta": {
        "io.modelcontextprotocol/tool-approval-disposition": "approved-executed"
      }
    }
  }
}
```

Had the approval been denied, the task would complete with `isError: true`, an envelope with `remediation: "unavailable"`, the disposition `denied-not-executed`, and a body stating that the tool did not run. So a client observes three things: a `working` task with the envelope has not run; a `working` task without it has been claimed, so the tool may have run; and a `completed` task carries a disposition that says whether the tool ran (see Lifecycle and Task Status).

When the backend needs a justification before it accepts the request, and the call also declared `elicitation.form`, the server creates the task `input_required` instead, and the client reads the input request with `tasks/get`:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "resultType": "complete",
    "taskId": "786512e2-9e0d-44bd-8f29-789f320fe840",
    "status": "input_required",
    "createdAt": "2026-06-02T10:30:00Z",
    "lastUpdatedAt": "2026-06-02T10:30:00Z",
    "ttlMs": 604800000,
    "pollIntervalMs": 15000,
    "inputRequests": {
      "justification": {
        "method": "elicitation/create",
        "params": {
          "mode": "form",
          "message": "Why is this transfer needed?",
          "requestedSchema": {
            "type": "object",
            "properties": {
              "reason": { "type": "string" }
            },
            "required": ["reason"]
          }
        }
      }
    },
    "_meta": {
      "io.modelcontextprotocol/authorization": {
        "reason": "insufficient_authorization",
        "remediation": "available",
        "remediationHints": [{ "type": "task" }]
      }
    }
  }
}
```

The client answers with `tasks/update`. The server records the answer before it acknowledges; it then submits the approval request with the justification, and the task returns to `working`:

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tasks/update",
  "params": {
    "taskId": "786512e2-9e0d-44bd-8f29-789f320fe840",
    "inputResponses": {
      "justification": {
        "action": "accept",
        "content": { "reason": "Quarterly supplier payment" }
      }
    }
  }
}
```

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "resultType": "complete"
  }
}
```

## Example Binding: AuthZEN ARAP (Non-Normative)

This table maps the approval-backend contract onto the OpenID AuthZEN Access Request and Approval Profile (ARAP). The ARAP constructs stay inside the PEP; the client sees only the task.

| Contract                                | AuthZEN ARAP construct                                                                                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| requestable denial                      | a decision carrying `context.access_request`                                                                                                                                                                        |
| submission, under the submission key    | an Access Request to the Access Request Service, with the `Idempotency-Key` header                                                                                                                                  |
| durable handle; authoritative status    | the ARAP Task Handle; the Task Status Endpoint                                                                                                                                                                      |
| binding material, never sent to clients | `binding_token`, `evaluation_id`, the `approval` object and the access-request endpoints                                                                                                                            |
| re-evaluation with the approval         | an Access Evaluation with the `approval` object at `context.approval`: `decision: true` allows; `decision: false` with `next_action` `retry` keeps the task `working`, and `request` or `none` is a terminal denial |
| approval identifier                     | `approval.id` in the Approval Result                                                                                                                                                                                |
| submission schema and forms             | `request_schema_url`, `form_url` (a user-facing page), `request_catalogs_url`                                                                                                                                       |
| cancellation by handle                  | `links.cancel` in the Task Handle, when the service supports PEP-initiated cancellation                                                                                                                             |
| not defined by ARAP                     | a form-completion signal, cancellation by submission key, and enforcement of each submission's last-acceptance time, which need a guarantee from the service or an adapter                                          |
| input during the workflow               | none: ARAP collects input before submission, through `request_schema_url` and `form_url`                                                                                                                            |
| backend terminal states                 | `denied`, `expired`, and a `cancelled` that the PEP did not request map to `denied-not-executed` for a task awaiting approval; `failed` to the `failed` task; `partial` is bulk-only and does not apply             |

Mapping a `tools/call` to an AuthZEN decision is the job of a separate profile, the draft AuthZEN MCP profile (COAZ).

The concrete ARAP flow, everything internal to the PEP except the client-facing MCP messages:

```mermaid
sequenceDiagram
    participant C as Client
    participant S as MCP Server (PEP)
    participant P as AuthZEN PDP
    participant A as Access Request Service

    C->>S: tools/call
    S->>P: Access Evaluation (COAZ mapping)
    P-->>S: deny + context.access_request (requestable)
    S->>S: create task (call binding, Idempotency-Key)
    S-->>C: CreateTaskResult (working)
    S->>A: submit Access Request (Idempotency-Key, binding_token)
    A-->>S: Task Handle (stored on the MCP task)
    Note over P,A: Out-of-band approval workflow
    A-->>S: callback (prompts a status read)
    S->>A: Task Status Endpoint
    A-->>S: approved, with the approval object
    S->>P: Access Evaluation (context.approval)
    P-->>S: decision: true (allow)
    S->>S: checks, execution claim, start record, invoke tool
    C->>S: tasks/get
    S-->>C: completed task with result
```

## Rationale

**Server-directed creation makes the client simple.** Under SEP-2663 a tasks client already handles a `CreateTaskResult` for any call and the server decides when to return one, so an approval-gated server needs no new result shape and no per-tool opt-in.

**Build on tasks, stay backend-agnostic.** Tasks already gives a durable state machine with polling, cancellation, input, and retention, and an approval workflow is a long-running task over it. Because approval is brokered server-side and surfaced only as task status, the MCP contract is identical whichever party or backend decides. The SEP encodes "decided out of band," not "human in the loop."

**Why task-first.** The server already needs a durable record before it submits an approval request, so that a crash cannot strand an approval or submit it twice; an earlier revision of this SEP recorded a separate submission intent for that. Making the task itself that record gives a client one ID, from the first reply, for input, cancellation, and the outcome. It also removes a protocol phase: the server no longer turns a client-held `requestState` continuation and a separate intent into a task, so the protocol no longer has to define what a second presentation of the same continuation means or which task it gets. Input then follows the Tasks extension's own rules (input keys unique to the task, partial updates, stale answers ignored), and cancellation, a change in authorization while input is collected, and a failed submission all act on the task the client already holds. Backend submission still needs an idempotency key, recovery under that key, and cleanup, because a crash can still fall between the backend accepting a submission and the server storing its handle. The costs are real: approval input requires `tasks/update`, so a client that tracks tasks and answers synchronous elicitation, but cannot answer `tasks/update`, cannot complete an approval that needs input; a client that loses the first reply can rejoin the task by repeating the call only while the task is live and the call's full match key still agrees, so only a persisted task ID recovers a side-effecting operation reliably; the two in-task capability questions (see Limitations) decide whether input that the backend needs before it accepts the request can be collected at all; and a task exists before the backend has accepted the request, so a definitive rejection, or reaching the submission's last-acceptance time without a handle, ends it as `failed`.

**One approval request per task.** An earlier revision opened a new approval request on the same task when re-evaluation returned `request`, which needed handle generations and a bound on chains. A task now represents one approval request and at most one invocation; an insufficient approval ends it as a terminal denial, and the caller may explicitly make a new call, which the server evaluates afresh.

**A claim and a start record.** The execution claim is the single point where authorization is enforced; the start record, written before dispatch, proves that an invocation began. Together they let a server report `approved-not-executed` (the tool provably never started) separately from `outcome-unknown`, and let the removal of the denial envelope at the claim tell a client that the tool may have run.

**Bind what runs, not only the call's tool, arguments, and caller.** Matching those does not stop an approval from authorizing a different effect when the handler resolves defaults, when the server resolves which object the call acts on (`publish_current_draft()`, or a role grant to whichever account is currently selected), or when an object's content changes while the task is pending. The binding therefore holds the effective arguments, the identity of every subject or resource that determines who or what the call acts on, and the revision of each object whose content determines the effect. A grant counts only when it was issued on this task's own request and authorizes this exact invocation. For audit, a server can record which policy version produced each decision; at the claim it evaluates current policy.

**Why part of Actionable Denials.** Actionable Denials already defines a `task` remediation hint for a denial decided out of band, and its earlier text left the management of the pending decision outside its scope. Any server that models a denial as a task needs the same guarantees: the binding, recovery, and at most one invocation per task. Defining them as Actionable Denials' task interaction gives a server that offers approval tasks one place to find the full contract, keeps the main Actionable Denials page short for servers that use only URL or credential remedies, and avoids a separate capability. The cost is discovery: a client learns per call, from the result, that a server uses out-of-band approval. The wire-observable surface remains: a required `io.modelcontextprotocol/tool-approval-disposition` `_meta` field, the `io.modelcontextprotocol/tool-approval-joined` marker, the denied-versus-executed distinction in the `CallToolResult` body, and authorization artifacts that MUST NOT cross the wire.

## Limitations and Open Questions

- **Capabilities for in-task input.** The core schema forbids a server to infer capabilities from prior requests, and SEP-2322 forbids input requests of a kind the client has not declared. This proposal makes two behaviors for the core and Tasks maintainers to confirm (see Input capabilities in Task Input, and Differences from Core MCP and Tasks). First, it issues new in-task input under the creating `tools/call`'s declaration, a proposed departure from the core rule. Second, it reports input that is already outstanding to any successful poll or subscription; the Tasks complete-snapshot rule settles only what a snapshot contains, so the question is whether returning an existing input request in a task snapshot counts as issuing it under the poll's capabilities (or, for `notifications/tasks`, the subscription's).
- **Changes to Actionable Denials.** This proposal changes Actionable Denials in ways that are not yet agreed with its authors and the owning group. Its Out-of-Band Approval section makes this interaction's rules normative for any server that uses it ("Support for out-of-band approval is OPTIONAL. A server that uses this interaction to resolve a denied `tools/call` MUST follow _Out-of-Band Approval_."); the envelope stops once the server begins carrying out the request, including on `notifications/tasks` and any later `CreateTaskResult` (see Removal at the claim in Denial Envelope); a `tools/call` whose remedy needs `io.modelcontextprotocol/tasks` and that did not declare it gets `-32021` when the server uses out-of-band approval for that call, and otherwise an `undisclosed` result (see Handling a Tool Call); and a retry is defined by its cause (see Client Behavior). The linked Actionable Denials draft does not contain these changes yet; until they are agreed, the parts of this SEP that cite them are provisional.
- **Clients that do not return to a task.** All approval input is collected on the task, so a client that never returns to an `input_required` task cannot complete an approval that needs input.
- **Recovering the result.** Task access is bound to the originating authorization context, and SEP-2663 removed `tasks/list` (SEP-2567 removed sessions), so only the originating caller can recover a task's result, and only a persisted `taskId` does so reliably. Repeating the call joins the original task only while that task is live and the call's full match key still agrees (see Comparisons in Call Binding). If anything in the key has changed, such as which draft is current for `publish_current_draft()`, the server evaluates a new call, which can start a second operation. A caller that lost the `taskId`, for example because its `CreateTaskResult` was lost in transit, therefore cannot safely use repetition to find a side-effecting operation, and once the task has ended it cannot observe the result, although the tool's effect may still occur.
- **No general request idempotency in MCP.** Matching follows the call, not the caller's intent: two independently intended calls with the same match key join one task, a repeat whose key resolves differently (a client-local nonce in the arguments, or a different current draft) does not join, and while a directly accepted call is still running, a later identical call can independently enter approval. None of this permits a lookup to miss a live task that matches exactly. The at-most-once guarantee is therefore per task; a non-idempotent tool can still run more than once through distinct tasks. A general key belongs in the core protocol or the Tasks extension, and out-of-band approval should adopt one if it is added.
- **Backends without idempotent submission** are out of scope for this version (see Submission and Recovery).
- **Requests a backend cannot cancel.** When the server never stored a request's handle and nothing can cancel by submission key, or when the backend cannot cancel at all or cleanup fails, the local fence still prevents execution, but an approver may see an obsolete prompt.
- **Placement of the generic semantics.** The execution-outcome values (`execution-error`, `outcome-unknown`) could move into the main Actionable Denials page or the Tasks extension, leaving the approval-specific values here.
- **Scope of Actionable Denials.** Whether Actionable Denials takes on this interaction is for its authors and the owning group to decide: any server adopting its `task` hint would commit to the binding, recovery, and at-most-once-per-task guarantees here.

## Backward Compatibility

Additive for new tools and servers: a tasks client that does not implement out-of-band approval still observes a valid task lifecycle and a final `completed`, `failed`, or `cancelled` task, and learns whether the tool ran from the `CallToolResult` body, with no new wire format. For an existing tool that previously returned a synchronous denial, enabling approval gating does change the observed `tools/call` response set: a `CreateTaskResult`, which may start `input_required`, or `-32021` (the code that the Tasks extension, 2026-07-28, assigns; SEP-2663 lists `-32003`) for a request that did not declare `io.modelcontextprotocol/tasks`, where a plain denial used to appear. It is a behavior change for upgraders, not purely additive. Out-of-band approval adds no capability, so a server that already declares Actionable Denials and the Tasks extension can adopt it tool by tool. A client that implements only the Tasks extension can also observe the departures listed in Differences from Core MCP and Tasks.

## Reference Implementation

Required before Final (this introduces observable protocol behavior). Per SEP-2133 an Extension SEP also needs at least one official-SDK reference implementation, and named Extension Maintainers, before review; both are open prerequisites here. Planned: an MCP server fronting an approval backend (for example the AuthZEN ARAP, with a service or adapter for the guarantees the profile does not define) that creates a task for approval-gated calls, collects input on the task, and re-evaluates before execution, with a human-resolved and an automatically-resolved path; and a client built only on `io.modelcontextprotocol/tasks`, to show it interoperates with no approval-specific code.

A conformance scenario plus a `sep-NNNN.yaml` traceability file is required for Final, covering these MCP-observable statements:

- a requestable denial from a request that declared the Tasks extension returns a task without executing the tool, unless a creation limit applies or the backend needs input that the call's declared capabilities cannot request, each of which gets an immediate denial and no task; one from a request that did not declare the Tasks extension returns `-32021` and creates no task;
- approval resumes execution at most once;
- a terminal denial is a `completed` task whose `CallToolResult` body (not only `_meta`) marks it `denied-not-executed`, distinct from an execution error;
- a changed call (tool, arguments, caller, or pinned object identity or revision) requires a new approval; for example, a changed draft revision prevents publishing different content, and switching the selected account while approval is pending never redirects a role grant;
- two matching calls join one live task, and the second response carries the joined marker;
- one approval exposed under two handles wins exactly one claim;
- a `decline` that the server has durably accepted, followed at once by a crash, never reaches answer redelivery or execution;
- a crash after the backend accepts a submission recovers the same approval request by submitting again under the same key before the submission's last-acceptance time, and reaching that time without a stored handle completes the task as `failed`;
- cancellation and the execution claim have one winner, and a cancelled or expired task cannot later execute;
- a claim that still has no start record at the execution deadline completes `approved-not-executed` (before that deadline the claim holder may still start), distinguishable from a start record with no known result at the deadline (`outcome-unknown`);
- a claimed task carries no denial envelope, and `failed` occurs only before the claim;
- an unknown task and another caller's task get the same `-32602`;
- result retrieval does not expose backend artifacts;
- submission input flows through the task input channel.

## Security Implications

- **Task access control.** Task IDs are unguessable single-task handles. Before giving any response that depends on whether a task exists, the server MUST authenticate the caller, check the request's Tasks capability, and authorize the caller against the task's originating authorization context. On `tasks/get`, `tasks/update` and `tasks/cancel`, it MUST answer an unknown `taskId`, and any caller other than the originating one, with the same `-32602` (Invalid params) error. On a `subscriptions/listen` that requests task status notifications, it MUST apply that check to each requested task ID before acknowledging it and before each `notifications/tasks` sent for it, and leave out of the acknowledgement every ID that fails the check and every unknown ID.
- **Client-visible content.** The server MUST NOT include approver identity, or the approver's comments and reasons, in any field sent to the client, including nested results, errors, input requests, notifications and `_meta`; it can still give its own authorized explanation of the denial or remedy. It MUST NOT leak other approval contents through `statusMessage`.
- **Confused deputy.** An approval applies only within the originally evaluated scope; the server MUST NOT let a client steer execution to a different operation.
- **Callback authenticity.** A backend callback MUST be authenticated, and it MUST NOT change task state by itself: it only prompts the server to read the backend's authoritative status.
- **Untrusted model-facing text.** `statusMessage` and every other string the server writes for the model, including the `content` of a terminal result, are a prompt-injection surface and MUST NOT carry unsanitized text from untrusted sources. A `working` or `input_required` task MUST NOT be presented to the model as a completed action.
- **Approval-request amplification.** Approval fatigue is a known bypass. Deployments MUST rate-limit approval-task creation per caller and SHOULD bound outstanding pending tasks, returning, in place of a task, a non-requestable denial with `remediation: "undisclosed"` when a limit is reached so that the agent does not retry in a loop. They MUST also pace per caller every submission attempt that can create an approval request: any attempt under a submission key for which the server has stored no handle, including a recovery attempt, since the backend may never have received an earlier one. A task whose attempt waits for pacing stays pending, subject to its deadlines. The server records a submission, and chooses its last-acceptance time, only when pacing permits its first attempt.
- **Out-of-band resolution.** Authenticating whoever decides, checking their eligibility, and enforcing separation of duties are the backend's responsibility, outside MCP.
- **Durable sensitive state.** The submission body, requester context, complete tool arguments, any stored approval material, and any stored grant from which downstream credentials are derived may hold credentials, payment details, PII, and approval-binding artifacts. The server MUST protect these records for confidentiality and integrity, scope access to the owning task, keep them out of ordinary logs, and delete them when the task expires. It SHOULD NOT persist bearer credentials inside arguments; where unavoidable, they MUST be encrypted and held for the minimum lifetime.

## References

- [SEP-2663: Tasks Extension](./2663-tasks-extension.md) and the [Tasks extension, 2026-07-28](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md)
- [SEP-2322: Multi Round-Trip Requests](./2322-MRTR.md)
- [SEP-2133: Extensions](./2133-extensions.md)
- [SEP-2575: Stateless MCP](./2575-stateless-mcp.md)
- [SEP-2567: Sessionless MCP](./2567-sessionless-mcp.md)
- [SEP-2260: Associate server requests with client requests](./2260-Require-Server-requests-to-be-associated-with-Client-requests.md)
- [SEP-2643: Structured Authorization Denials](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2643), continued as [Actionable Denials](https://github.com/modelcontextprotocol/ext-auth/pull/43) (`io.modelcontextprotocol/actionable-denials`), the extension this SEP adds out-of-band approval to
- [OpenID AuthZEN Access Request and Approval Profile](https://openid.github.io/authzen/authzen-access-request-approval-profile-1_0.html) (the example backend binding)
- [OpenID AuthZEN Authorization API 1.0](https://openid.github.io/authzen/)
