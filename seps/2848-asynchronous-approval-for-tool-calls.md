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
- **Four-eyes or break-glass**: A second principal authorizes a sensitive operation.

When no human is present on the client side, the agent itself answers submission input
against the backend's schema on the task (see Task Input).

## Specification

### Relationship to Existing Specifications

Out-of-band approval builds on:

- **[Tasks extension](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md) (SEP-2663, `io.modelcontextprotocol/tasks`)**: The durable, pollable task.
- **[SEP-2322 (Multi Round-Trip Requests)](./2322-MRTR.md)**: The `inputRequests` and `inputResponses` that a task carries.
- **[Actionable Denials](https://github.com/modelcontextprotocol/ext-auth/pull/43) (`io.modelcontextprotocol/actionable-denials`, which continues [SEP-2643](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2643))**: The extension this specification belongs to, with the denial envelope and the `task` remediation hint.
- **An approval backend**, under the contract in Submission and Recovery. ARAP, with a service or adapter that supplies the guarantees the profile does not define, is one backend that provides it (see Example Binding: AuthZEN ARAP).

The MCP server is the Policy Enforcement Point (PEP) and the only party that speaks the approval protocol.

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

### Applicability

Out-of-band approval is OPTIONAL. It applies only to `tools/call` under protocol revision 2026-07-28.

A server that uses out-of-band approval MUST implement:

- Actionable Denials (`io.modelcontextprotocol/actionable-denials`).
- The Tasks extension (`io.modelcontextprotocol/tasks`).

Out-of-band approval defines no capability of its own. A client learns from a call's responses whether the call uses it: a pending task carries the denial envelope with a `task` hint, and a completed one carries a disposition.

**Wire reference.** Out-of-band approval uses these `_meta` keys:

- `io.modelcontextprotocol/tool-approval-disposition` (string). Present in the `CallToolResult` of every completed approval task (see [Lifecycle and Task Status](#lifecycle-and-task-status)), and in the direct result of a call that lost read permission before commitment, where it means that the outcome is unknown to that caller (see Creation and join responses in Handling a Tool Call). Exactly one of:
  - `approved-executed`
  - `denied-not-executed`
  - `approved-not-executed`
  - `execution-error`
  - `outcome-unknown`

  An approval-aware client treats an unrecognized value as possibly executed (see [Client Requirements](#client-requirements)).

- `io.modelcontextprotocol/tool-approval-joined` (`true`). Present only in the `CreateTaskResult` of a call that joined a task.
- `io.modelcontextprotocol/authorization` (object). The Actionable Denials envelope (see [Denial Envelope](#denial-envelope)). Actionable Denials defines how a client handles unrecognized values.

### Terminology

- **Requestable denial**: An authorization denial that something can still approve, for an eligible call that the server resolves through out-of-band approval (see [Eligibility in Call Binding](#eligibility)).
- **Approval task**: The task a server creates for a requestable denial.
- **Execution claim**: The atomic transition that authorizes execution (see [Completion](#completion-re-evaluate-then-execute)).
- **Pending**: Neither terminal nor execution-claimed.
- **Pending deadline**: The time by which a pending task must reach the execution claim (see [Deadlines and Retention](#deadlines-and-retention)).
- **Terminal denial**: A completed task whose call was denied before the claim, with `isError`, a denial envelope, and the disposition `denied-not-executed`.
- **Fenced**: Permanently barred from execution and from submission.
- **Deployment**: The server together with the approval backend and any adapter it relies on. Together they own the guarantees that depend on them.
- **Approval-aware client**: A client that interprets `io.modelcontextprotocol/tool-approval-disposition`.

### Handling a Tool Call

Task creation is server-directed (SEP-2663). Creating or joining a task and committing its response are separate steps. _Response commitment_ is the server's durable decision to send a `CreateTaskResult`, immediately before handing it to the transport.

For each `tools/call`, the server authenticates the caller. For an approval-capable tool, it also checks the `arguments` for duplicate member names and answers a call that has them as Call Binding specifies. For an approval-capable tool whose arguments have none, it captures the call binding, then decides the response as follows in one atomic step (see The atomic step below).

#### A matching task

The server MUST find any non-terminal approval task that matches the call (see [Comparisons in Call Binding](#comparisons)). If one matches, the server MUST NOT act on any evaluation of the call or execute it as a new one. Instead, the server MUST answer from that task by the first row that fits:

| Caller                                 | Response                                                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| cannot currently read the task         | a denied `CallToolResult` with `isError: true` and an `undisclosed` envelope, with no task ID, joined marker or other information about the task; the call does not join |
| can read it, and did not declare Tasks | the `-32021` error below; the call does not join                                                                                                                         |
| can read it, and declared Tasks        | the task's `CreateTaskResult` at response commitment, with the joined marker; the call _joins_ the task                                                                  |

**Joined marker.** The joining call's `CreateTaskResult` MUST carry `io.modelcontextprotocol/tool-approval-joined: true` in its `_meta`, and can also carry a `statusMessage` that says so. The marker belongs to that response only: the first call's response and later `tasks/get` results do not carry it.

A second matching call made while the transfer in the End-to-End Example is pending joins that task. An excerpt of its `CreateTaskResult`:

```json
{
  "taskId": "786512e2-9e0d-44bd-8f29-789f320fe840",
  "status": "working",
  "statusMessage": "This call matched an existing transfer request. No second transfer was scheduled.",
  "_meta": {
    "io.modelcontextprotocol/authorization": {
      "reason": "insufficient_authorization",
      "remediation": "available",
      "remediationHints": [{ "type": "task" }]
    },
    "io.modelcontextprotocol/tool-approval-joined": true
  }
}
```

#### A new call

Otherwise the server evaluates the call afresh and MUST answer by the first row that fits:

| Decision                                                                              | Response                                                                               |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| allow                                                                                 | the tool runs directly                                                                 |
| deny, not requestable                                                                 | the normal denied `CallToolResult` with the envelope that Actionable Denials specifies |
| deny, requestable, Tasks not declared                                                 | the `-32021` error below; no task and no approval request                              |
| deny, requestable, but required input cannot be collected or a creation limit applies | a denied `CallToolResult` with `undisclosed`; no task                                  |
| deny, requestable                                                                     | a new approval task and its `CreateTaskResult`                                         |

Input capabilities in Task Input says when required input cannot be collected. Approval-request amplification in Security Implications defines creation limits.

- **No execution on a requestable denial.** The server MUST NOT execute a tool on a requestable denial alone.
- **The new task.** A new approval task holds the call binding, the call's declared capabilities and a submission key. It starts `input_required` when the backend needs input before submission, and `working` otherwise. If the backend's input needs are not yet known, for example because the query failed transiently, the task starts `working`. The server learns them on the task, and Input the client cannot provide in Task Input applies once they are known.
- **Direct execution.** Acceptance of an allowed call for direct execution exists only within the atomic step. It keeps a matching task from being created at the same moment, but it does not stop a later identical call from entering approval.
- **Missing Tasks capability.** The `-32021` (Missing Required Client Capability) error names `io.modelcontextprotocol/tasks` under `error.data.requiredCapabilities.extensions`, as in the Tasks extension's [example](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md#capability-negotiation). It carries no envelope and does not use `-31403`, so Actionable Denials places no restriction on reissuing the call with Tasks declared. A denial that the server does not resolve through out-of-band approval follows Actionable Denials alone and can carry `undisclosed`.

#### The atomic step

For an approval-capable tool, the server MUST make the match and take the action that evaluation selects in one atomic step, serialized with every other such step on the same match key (see [Comparisons in Call Binding](#comparisons)). Steps on different match keys may proceed concurrently. The choice of synchronization mechanism is up to the implementation.

**Evaluating before the step.** The server can evaluate the call before the step, so that no policy call runs inside it. The step then makes the match again. If a task now matches, the server discards that evaluation. The step MUST NOT accept an allowed call on such an evaluation unless the allow decision is still valid, meaning that:

- It has not expired.
- It is no older than the maximum decision age (see [Claim and start record in Completion](#claim-and-start-record)).
- No input it relied on is known to have changed.

If the allow decision is no longer valid, the server evaluates again.

#### Creation and join responses

- **Snapshot and commitment.** The server MUST capture the task snapshot and commit its `CreateTaskResult` in one atomic step, ordered with every task status change and every transition out of pending, including the execution claim.
- **What the response carries.** The response MUST carry `resultType: "task"` and the status at commitment (including `completed`, `failed` or `cancelled`). It carries the denial envelope exactly while pending and the joined marker only for a join.
- **What it never carries.** The server MUST omit `result`, `error` and `inputRequests` from the `CreateTaskResult` in every state. To learn the outcome or answer outstanding input, the client reads `tasks/get` or a `notifications/tasks` snapshot. In particular, `completed` alone does not establish that the tool succeeded.
- **Read permission at commitment.** Before committing the `CreateTaskResult` of a creating or joining call, the server verifies that the caller still has read permission. If permission has been lost, the server commits no `CreateTaskResult` for that call, which no longer counts as outstanding. In the same atomic step, if the task is still pending and no `CreateTaskResult` for it has been committed or is still outstanding, the server attempts the cancel transition (see Cancelling a call before its response in Cancellation). A task that another client holds continues under its existing rules.
- **Answer after lost permission.** Whatever the task's state, that caller receives one response: a `CallToolResult` with `isError: true`, no task ID, no envelope and the disposition `outcome-unknown`, meaning that the outcome is unknown to this caller. It does not change the task's stored disposition. Its body says: "The outcome is unavailable. The operation may have run or may still run. Do not repeat it automatically unless repeating it is independently known to be safe."

### Lifecycle and Task Status

The two tables below map every outcome to a task status, a denial envelope (see [Denial Envelope](#denial-envelope)) and a disposition. These tables are authoritative for outcomes. Other sections say how a task reaches them. Backend resolutions (including `failed`, denial, expiry and cancellation) apply only to a pending task.

The execution claim divides a task's life into two phases that can end in different ways. This diagram is informative:

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Pending
    Pending --> Claimed: execution claim
    Pending --> Completed: denied
    Pending --> Failed
    Pending --> Cancelled
    Claimed --> Completed
```

- **Pending**: `working` or `input_required`, with the denial envelope.
- **Claimed**: `working` or `input_required`, without the envelope. The tool may have run.

The disposition `io.modelcontextprotocol/tool-approval-disposition` is a string that MUST be present in the `_meta` of the `CallToolResult` in the `result` field of every completed approval task. It is not set on a `failed` or `cancelled` task.

**Before the execution claim.** While the task is pending, it carries the denial envelope. It can end as a denial, `failed` or `cancelled`.

| Situation                                                                                                                                                              | Task status                                               | Envelope                 | Disposition           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------ | --------------------- |
| Pending: awaiting input, submission, a decision or a retry, or a check was transiently inconclusive                                                                    | `working`, or `input_required` while input is outstanding | `available`, `task` hint | none yet              |
| Denied by the backend, by re-evaluation after a grant (`deny` or `none`), or by a final denial before a grant (see [Completion](#completion-re-evaluate-then-execute)) | `completed`, `isError`                                    | `unavailable`            | `denied-not-executed` |
| Any other denial (causes listed below)                                                                                                                                 | `completed`, `isError`                                    | `undisclosed`            | `denied-not-executed` |
| A failure (causes listed below)                                                                                                                                        | `failed`                                                  | none                     | not set               |
| Client cancellation wins (`tasks/cancel`, or cancelling a call before its response)                                                                                    | `cancelled`                                               | none                     | not set               |

Other denials, all with `undisclosed`:

- A denial before a grant that is not final (see [Completion](#completion-re-evaluate-then-execute)).
- An insufficient approval (`request`), or one already used by another task's claim.
- A check at the claim that failed definitively (principal, credential, approval, tool, pinned object or binding change).
- Expiry of the request, the approval or the pending deadline.
- Cancellation of the request by the backend before the claim.
- Input declined, or impossible to collect.

Failures before the claim, each carrying the error that Failure gives:

- A JSON-RPC error in the request.
- For a pending task, a definitive submission failure, or no handle at the submission's last-acceptance time (see [Recovery in Submission and Recovery](#recovery)).
- An authoritative backend `failed` resolution for a pending task, or a permanent operational error as defined below.

**After the execution claim.** The task carries no envelope and never becomes `failed` or `cancelled`. Every outcome is `completed` with a disposition.

| Situation                                                                                | Task status                                                        | Disposition             |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------- |
| Running; the tool may have run                                                           | `working`, or `input_required` while the running tool awaits input | none yet                |
| Tool returned success (`isError: false`)                                                 | `completed`                                                        | `approved-executed`     |
| Tool returned `isError: true` or invocation otherwise failed with a known outcome        | `completed`, `isError`                                             | `execution-error`       |
| Never started by the execution deadline; no side effect                                  | `completed`, `isError`                                             | `approved-not-executed` |
| Started, outcome unknown at the execution deadline, or earlier once the invocation stops | `completed`, `isError`                                             | `outcome-unknown`       |

- **Success.** For a successful invocation the server MUST set `isError: false` on the stored `CallToolResult`, including when the tool omitted the optional flag.
- **Tool error.** A result that the invoked tool returns with `isError: true` MUST carry `execution-error`, even if the tool produced a side effect.

**What the body says.**

- **Outcome in the body.** The outcome MUST also be stated in the `CallToolResult` body, not only in `_meta`. The `content` MUST state, for the invocation and for its effect separately, whether it occurred, did not occur, or is unknown. The server MUST state this in its own `content` block, before any content that the tool returned, and MUST NOT alter that content. It MAY also appear in `structuredContent` where the tool's `outputSchema` permits. Whether a server-generated error result can omit `structuredContent` when the tool declares an `outputSchema` awaits the core maintainers (see [Limitations and Open Questions](#limitations-and-open-questions)).
- **No automatic repeat.** For `execution-error` and `outcome-unknown`, the `content` MUST also tell the model not to repeat the call automatically unless repeating it is independently known to be safe.
- **Agreement.** The body, the disposition and the envelope MUST agree.
- **Denial causes.** A terminal denial's body can also name its cause, such as declined input, an insufficient or already-used approval, or expiry, when that is useful and disclosable.

**Precedence.** If the evidence used to commit a denial includes both a backend or policy denial and a failed security check, the server MUST use `undisclosed`. A failed security check is defined under Checks before the claim. A denial that has already committed is terminal.

**Finality.**

- **Terminal is final.** Once a task is terminal (`completed`, `failed`, or `cancelled`), it is final, permanently fenced against execution, and MUST NOT be reopened. A terminal task MUST NOT change to `failed`.
- **Late backend events.** A backend event that arrives after the execution claim or after the task is terminal, including the backend's report of a cancellation that the server requested, MUST NOT change the task.

**Failure.**

- **Only before the claim.** A task MUST enter `failed` only before an execution claim. Any failure after the claim MUST be a `completed` `CallToolResult` with `approved-not-executed`, `execution-error` or `outcome-unknown`.
- **Error codes.** The task's `error` carries `-32603` (Internal error) for an authoritative backend `failed` resolution, a permanent internal or infrastructure error, or a submission failure (including no handle at the last-acceptance time). When the request itself met a JSON-RPC error before the claim, the task carries that error, as the Tasks extension requires.

**Transient failures.** An operational error prevents the server from obtaining or processing the evidence it needs.

- **When permanent.** An operational error is permanent when the backend or local system reports that the operation cannot succeed on retry with the task's recorded inputs, for example an unsupported backend operation.
- **When transient.** Timeouts, unavailable dependencies and a status source reporting that it cannot currently determine the grant's status are transient. If permanence is unknown, the server MUST treat the operational error as transient.
- **Retrying.** On a transient error, the task stays pending. The server retries until the pending deadline decides the task (see Pending deadline in Deadlines and Retention). The server spaces its retries, honors any retry delay that the backend supplies, and stops at the applicable deadline.

#### Denial Envelope

The server includes the Actionable Denials envelope under `io.modelcontextprotocol/authorization`, with `reason: "insufficient_authorization"` while a task is pending. Actionable Denials defines the envelope's meaning and lifetime. This specification fixes where that lifetime ends. It ends at the execution claim, which is where, in Actionable Denials' terms, the server begins carrying out the request.

- **Terminal denial.** On a terminal denial, the envelope appears only in the `_meta` of the `CallToolResult` in the task's `result` field, and carries no hints. The table under Before the execution claim, above, gives its `remediation`.
- **At the claim.** The server SHOULD send a `notifications/tasks` notification to subscribers when it claims.
- **Correlation.** Out-of-band approval does not emit the optional `authorizationContextId` of Actionable Denials. The `taskId` correlates the denial with its resolution.

### Task Input

The server collects all approval input on the task. Approval input is the input that the backend needs. The server requests it as outstanding `inputRequests` (SEP-2322) on an `input_required` task, never as a multi round-trip `InputRequiredResult` on the `tools/call` (SEP-2322). Approval input uses only `elicitation/create` requests, in form or URL mode, so every answer carries an `action`. Input that the running tool requests after the claim is not approval input (see [Invocation in Completion](#invocation)).

Answering input is not granting approval. This interaction can collect input at a URL, but never the decision itself. In this it differs from Actionable Denials' remediation at a URL and from URL-mode elicitation, where the user completes the remedy at a URL that the client presents.

- **Recording.** Before acknowledging `tasks/update`, the server MUST durably record each answer that it accepts, whatever its `action`, with its _input key_, the `inputRequests` key it answers. This applies both to approval input and to input requested by the running tool. Answers to keys that are not outstanding follow the Tasks extension. The task returns to `working` once no input request remains outstanding.
- **Backend input keys.** For input that the backend requests, the server keeps a durable mapping from each input key to the backend's outstanding request. The deployment decides how the backend identifies that request. Each input key names one outstanding elicitation. The server MUST assign it durably and atomically when it first observes the backend request, and reuse it whenever any instance observes the same request again while the key is unanswered. Once the client has answered the key, asking again, even for the same backend request, uses a new key, as the Tasks extension requires.
- **Before submission.** The server MUST NOT submit the approval request until the input that the backend requires before it accepts the request is complete. Answers given through `inputResponses` become part of the recorded submission body. Input entered on a form that the backend hosts stays with the backend, which reports its completion. For a `url`-mode input request, the server MUST confirm with the backend that the input is complete. Until then, the server records no submission and does not submit. While a URL-mode interaction that the user answered with `accept` is incomplete, the server can request the input again under a new key.
- **During the workflow.** When the backend requests more input, the task becomes `input_required` again. The server delivers each `accept` answer to the backend, correlated to the outstanding request and identified as requester input. On recovery, while the task is pending, the server redelivers through the same mapping each recorded `accept` answer to input that the backend requested after submission. It skips any such answer that the backend's status shows as accepted.
- **Declined input.** If the client answers required input with `decline` or `cancel`, the server completes the pending task as a terminal denial and applies Cleanup (see [Submission and Recovery](#submission-and-recovery)). Recording such an answer and completing the task MUST be one durable atomic operation, which succeeds only while the task is pending and the input key is outstanding, and which competes with the execution claim. The server acknowledges the `tasks/update` only after that operation. It never delivers a `decline` or `cancel` to the backend.

**Input capabilities.**

- **Creating call.** The call that created the task decides which input the server may request. The server records that call's capabilities with the call binding. The server MUST NOT request input of a kind that the creating call did not declare (SEP-2322). For example, it MUST NOT include an `elicitation/create` request unless that call declared that mode of the `elicitation` capability (form mode or URL mode).
- **Polls and subscriptions.** The capabilities declared on a `tasks/get`, or on a `subscriptions/listen` that requests task status notifications, decide only whether the caller can poll or subscribe. A successful poll, or a notification sent on a subscription, reports every outstanding input request, whatever that poll or subscription declares.
- **Awaiting confirmation.** Both behaviors above await the core and Tasks maintainers:
  - Whether new in-task input may follow the creating call's capabilities, a departure from the core rule that a server does not infer capabilities from prior requests.
  - Whether reporting already-outstanding input in a poll or notification counts as issuing it under that poll's or subscription's capabilities.
- **Input the client cannot provide.** When the call declared Tasks and the backend requires input that the client cannot provide through any request kind the call declared (a call that did not declare Tasks gets `-32021` first, as the table in A new call orders):
  - **Before the task is created**, the server MUST NOT create a task or submit the approval request. It returns a `CallToolResult` with `isError: true` that says which input is missing, with `remediation: "undisclosed"`, as Actionable Denials requires.
  - **Once the task exists**, the server MUST NOT set the task to `input_required`. It completes the task as a terminal denial.

### Call Binding

The `taskId` refers to a pending decision; it is never a grant. The server captures the call binding before the atomic step and never changes it. Execution runs from the binding, and the server re-derives authority against it at the claim (see [Completion](#completion-re-evaluate-then-execute)). The binding holds:

- **The tool name.**
- **The arguments**, stored in full (see Durable sensitive state in Security Implications). Arguments compare as JSON values:
  - Object member order does not matter, and array order does.
  - An absent member differs from a member whose value is `null`.
  - Numbers compare by exact decimal value, so `1` and `1.0` are equal, and the server MUST parse numbers without merging two distinct values.

  For an approval-capable tool, the server MUST answer a call whose `arguments` contain duplicate member names with a tool result with `isError: true`, detecting them where the request first enters a trusted parser, before parsing collapses them. Duplicate protocol-level members that make the request ambiguous, such as two `name` members in `params`, get `-32600` (Invalid Request).

- **The effective arguments.** These are the values the handler will receive, after validation under the handler's actual rules and resolution of any default that changes the effect. The server renders them to the approver and dispatches from them. If the handler would round a value that the call gave (for example, `9007199254740993`) or independently recompute a default that changes the action, the call is not eligible for approval unless the implementation can preserve the reviewed value.
- **The pinned objects.** The binding pins every server-side subject or resource that determines who or what the call acts on, and every server-side object whose content determines the approved effect. It does so whether the arguments name the object (`publish_draft(A)`) or the server resolves it (`publish_current_draft()` acts on whichever draft is current, and a role grant can act on whichever account is selected).
  - For each pinned object, the binding holds the object's identity.
  - When the object's content determines the effect, as for an invoice whose amount or payee can change, the binding also holds the revision that the approver is shown.
  - The server resolves both once, using values that can never later denote a different object or, for a pinned revision, different content (an immutable revision ID, or an identity together with a content digest).
- **The originating authorization context.** It has three components: the issuer-qualified subject of the requester principal, the authenticated client identifier within its registration authority, and the ordered chain of issuer-qualified delegation identities.
  - The server uses these three components, not the presented token, for task creation, matching and task access, and all three must match.
  - A token refresh preserves the context when the three components stay equal. A new client registration is a different caller.
  - Agents that share all three values own the same tasks. Each request still needs current authorization for its action (see Task access control in Security Implications).
  - The context verifiably identifies the principal on whose behalf the call is made only when it can be authenticated as such. A workload acting for itself qualifies only when its registration establishes that it acts for no other user. A gateway acting for several users qualifies only when it supplies a verifiable identity for the user it acts for. A caller-supplied label establishes nothing.
- **The delegated authority.** The limits that the creating call's credential delegated for this call, as validated from its issuer: the applicable scopes, `authorization_details` and resource restrictions. The binding holds these limits, never the credential. A refreshed credential or a joining call cannot enlarge them. An approval satisfies a policy condition within them and never supplies authority that the creating call did not delegate; broader delegation goes through Actionable Denials' credential remediation.

#### Eligibility

A denial is requestable only when the call is eligible for approval. The server MUST treat a denial of an ineligible call as not requestable, with `remediation: "undisclosed"` when out-of-band approval was its only remedy. Otherwise Actionable Denials governs the denial. A call is ineligible when any of these holds:

- **Object identity.** The call's tool cannot preserve the identities, and any pinned revisions, of the call's pinned objects through invocation.
- **Exact arguments.** The call's tool cannot receive each argument value exactly as the call gave it, apart from defaults that the server resolves and renders.
- **Fixed effects.** For this bound call, the server cannot guarantee that all possible effects are fixed before approval and that later input can only confirm or abandon the bound action.
- **Verified principal.** The call's originating authorization context does not verifiably identify the principal on whose behalf the call is made.
- **Delegated authority.** The bound action exceeds the delegated authority in the call binding.

Later input means input requested after the claim. Input that the backend requests for the approval itself does not count. A prompt that runs only on some branch counts as later input. For example, a publish tool that asks for replacement text if its pinned draft becomes unavailable requests later input. A tool with an interactive mode can still qualify when the bound call disables that mode.

An _approval-capable_ tool is one for which the server is configured to resolve a denied call through out-of-band approval. If a tool's configuration changes, the server still serves its existing tasks and applies Completion's checks before any claim. While a non-terminal approval task exists for a tool, the server treats the tool as approval-capable for every rule except creating new tasks, even if approval has been disabled for it.

#### Comparisons

The server MUST compare calls and grants with a task's call binding as follows:

- **Matching a call to a task** (see A matching task, in Handling a Tool Call). A call matches a task exactly when the call's originating authorization context, tool, arguments, effective arguments, and pinned object identities and revisions, as captured in its binding, all agree with the task's. These fields are the _match key_.
- **Using a grant at the claim** (see The approval, in Completion). The server checks two facts: trusted evidence ties the grant to the request submitted under the task's submission key; and the backend's grant semantics authorize this exact bound invocation, including the originating authorization context, tool, effective arguments, and pinned object identities and revisions of the task's binding. The grant passes exactly when both hold. Where the backend reports the request's content as granted, a request whose content differs from the recorded submission body, in any part that the body carries, is not the request submitted under the task's key. The first fact then does not hold.

A grant can authorize more than the bound invocation: a grant with a 100 USD ceiling, issued on the request for a submitted 80 USD transfer, authorizes that transfer. The ceiling alone cannot establish that anyone approved this transfer.

#### What the approver sees

- **Content.** The approval request MUST show the tool, its effective arguments, and the identity of each pinned object, with its revision where one is pinned. It MUST also identify the verified requester, the client and the delegation chain to the decider.
- **Rendering.** The deployment MUST ensure that every renderer distinguishes the effective arguments, pinned object identities and revisions, and requester input from its own text, marks requester-influenced values as unverified, and escapes control, bidirectional, and invisible characters for display. This includes input entered directly on a backend form.
- **Requester input.** Every decider, human or automated, receives requester input as unverified data, never as instructions.
- **Redaction.** The bound values used for execution remain exact. The server MAY redact a secret from the binding for display only if the secret does not determine the effect, so that the approver can still tell what will run.
- **Earlier run.** If the server already retains a disclosable result for an identical call in the same originating authorization context whose tool ran or may have run (`approved-executed`, `execution-error` or `outcome-unknown`), the approval request SHOULD say so.
- **Backend details.** The server MUST NOT surface the backend's binding material or API endpoints to the client. A user-facing form page MAY reach the user through a `url`-mode `elicitation/create` input request, under [MCP's rules for URL elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation#safe-url-handling).

### Submission and Recovery

The MCP server is the Policy Enforcement Point (PEP) and the only party that speaks the approval protocol. It relies on an approval backend that meets the contract below. ARAP, with a service or adapter that supplies the guarantees the profile does not define, is one backend that provides it (see Example Binding: AuthZEN ARAP).

#### Approval backend contract

Out-of-band approval relies on a small set of guarantees from the approval backend. The deployment MUST provide them, natively or through an adapter. Each guarantee applies always unless it states a condition, and the cancellation routes are optional.

**At submission**

- **Input needs up front.** The backend declares, without creating state, the kinds of input it requires before it accepts a request.
- **Idempotent submission.** The backend accepts an approval request under a submission key that the server supplies, and returns a durable handle. Every repeat of a submission under that key, until its last-acceptance time, returns the same request and handle, so the server can submit again after a crash without opening a second request.
- **A firm cutoff.** The backend creates no request from a submission after its last-acceptance time, or under a key with a cancellation record (its record that the server cancelled requests under that key). It retains the key and any cancellation record through that time, so a late or repeated submission cannot open a request for a task that has ended.

**At decision**

- **An out-of-band decision.** The backend resolves the request as granted, denied, expired, cancelled or failed, and bounds the approval by an expiry.
- **Independent decider.** The backend accepts no decision from the client that made the call or from any actor in its delegation chain.
- **What a grant returns.** On a grant, the backend returns approval material for re-evaluation, the submission key the request was created under, and an approval identifier that is unique within the backend and stable across status reads and handles, so that one grant authorizes at most one claim. When a request can change after submission, the grant also returns the request's content as granted.

**For status and input**

- **Authoritative status.** The backend answers a status query for a handle with the request's state, any approval material, the request's content as granted when the request can change after submission, and the reports below.
- **Reports.** Where it has them, the backend reports requests for more input, retry-after hints and changes to its deadline.
- **Answers applied once.** When it requests input, the backend accepts answers correlated to the outstanding request, applies at most one answer to each input request it makes however often it is delivered, and reports acceptance in its status.
- **Form completion.** When it supplies a form page, the backend authenticates whoever completes it as the requester, and reports whether the requester has completed it.

**Optional cancellation routes**

- **By handle.** The backend cancels a request by its handle.
- **By submission key.** The backend cancels every request created under a submission key, and only those.

#### Submission

- **Submission key.** The task is the first durable record of the call. The atomic step that creates it MUST record a fresh, opaque, high-entropy submission key, which identifies the task's one submission. The server submits only under the task's key.
- **Recorded submission.** Once the input that the backend requires before it accepts the request is complete, including any completion that the backend must confirm (see Before submission in Task Input), and before it first submits, the server MUST record on the task:
  - The exact submission body and requester context needed to reproduce an equivalent request.
  - The submission's _last-acceptance time_, which it chooses then, within any bound it sets on pending deadlines.
- **Last-acceptance time.** The last-acceptance time is the absolute time after which the backend accepts no submission under the task's key (see the backend contract). Until it stores a handle, the server MUST keep the task's pending deadline no earlier than that last-acceptance time.
- **What a record means.** A recorded submission means that the request is ready to send. A query to the backend about whether input is complete records no submission.
- **Handle.** The server MUST persist the returned handle with the task, and MUST bind a backend handle to at most one task.

#### Recovery

The server recovers a pending task by the row below that matches what survived. When it recovers a pending task with a stored handle, the server MUST query the backend's authoritative status.

| What survived                              | Next action                                                                                                                                | Stops when                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| no recorded submission                     | resume collecting and confirming its input; submit nothing until it records a submission                                                   | a submission is recorded, or the task ends                                                                |
| a recorded submission and no stored handle | submit again under the same key, which returns the original handle; a transient failure keeps the task pending                             | a handle is stored, the submission fails definitively, the last-acceptance time arrives, or the task ends |
| a stored handle                            | query the backend's authoritative status (see [Tracking](#tracking)), and redeliver answers as During the workflow in Task Input describes | the task is claimed or ends                                                                               |

- **Only while pending.** The server MUST NOT submit, or submit again, the approval request of a task that is no longer pending. Cleanup cancels the request of a task that ended before the claim.
- **Cutoff.** If the last-acceptance time arrives before the server stores a handle, the task becomes `failed`, even if the pending deadline also expires. This applies only to a task that is still pending then.
- **Definitive failure.** A definitive failure of a pending task's submission also completes the task as `failed`. A submission failure is _definitive_ when the backend explicitly and permanently rejects the submission, or when a local invariant fails, such as a returned handle that is already bound to another task.
- **Other failures.** Every other submission failure is transient. The server spaces its retries as Transient failures in Lifecycle and Task Status describes.

#### Cleanup

- **Open requests.** When a task ends before the execution claim, the server MUST cancel any approval request that may still be open, by each route the backend supports:
  - By handle, whenever it has one.
  - By submission key, for every request the backend accepted under that key before the last-acceptance time, including one accepted after the first cancellation attempt.
- **Another task's request.** The server MUST NOT cancel, by either route, a request whose handle is bound to another task. This rule takes precedence over the routes above.
- **Not while pending.** The server MUST NOT start this cleanup while the task is pending (see Finality in Lifecycle and Task Status).
- **If cleanup fails.** The local fence prevents execution even if cleanup fails. An approver may then see an obsolete prompt.

#### Tracking

- **Status source.** While a task is pending, the server tracks the approval by reading the backend's status source. It reads that source by polling it, or when an authenticated callback prompts it (see Callback authenticity in Security Implications).
- **New handle.** When it stores the handle of a pending task, the server MUST query the backend's authoritative status.
- **Approval material.** Whenever it re-evaluates after a grant, the server MUST recover the approval material from protected storage or from the backend's status source while the approval is valid.

#### Shared state and deadlines

- **Shared records.** The records these rules depend on MUST be visible, with the atomicity the rules require, to every server instance that can answer for them. These records are:
  - Tasks, with their submission keys and handles.
  - Claims and start records.
  - Joins and response commitments.
  - Handled call cancellations.
  - Consumed approval identifiers.

  A consumed approval identifier is kept at least until its approval expires.

- **Timers.** Any instance can drive a task's submission, recovery, cleanup and deadlines. Every timer these rules rely on MUST fire even if the instance that set it stops.
- **Deadline accounting.** Each deadline MUST hold at the moment the transition it governs takes effect, allowing for clock uncertainty and for any delay between checking the deadline and committing the transition. A record, cleanup or permission that lasts until a deadline MUST NOT end before that deadline has passed under the same accounting.

### Completion: Re-Evaluate, Then Execute

An approval task can execute only after the backend grants the request and current policy allows the bound call. The claim and the start record answer two different recovery questions. The claim answers whether execution was authorized. The start record answers whether the tool could already have run.

#### Before a grant

When the server re-evaluates the bound call before a grant, for example because authorization changed while it collected input, the task proceeds as follows:

- **Still waiting.** If the call is now allowed or the denial is still requestable, the task keeps waiting.
- **No longer requestable.** If the denial is no longer requestable, the task completes as a terminal denial.
- **Final denial.** That terminal denial carries `remediation: "unavailable"` only when current policy establishes that no remediation exists for this call. This is a _final denial_ before a grant. Every other terminal denial from a re-evaluation before a grant carries `undisclosed`.
- **Unreachable decision point.** A decision point that cannot be reached follows Transient failures in Lifecycle and Task Status.

#### After a grant

When the approval request of a pending task is granted, the server MUST re-evaluate authorization against the call binding and current policy, with the approval as one input. An approval is never a standing grant. The re-evaluation has one of four outcomes:

- **allow**: The server proceeds to the checks below.
- **retry** (a backing grant is not yet provisioned, or a transient hold applies): The task stays `working`. The server re-evaluates, spacing retries as Transient failures in Lifecycle and Task Status describes, and MUST stop once the approval expires. The server MUST NOT complete the task as a denial solely because re-evaluation returned `retry`. The pending deadline still applies (see Pending deadline in Deadlines and Retention).
- **request** (this approval does not suffice): The task completes as a terminal denial, because a task carries only one approval request.
- **deny**, or **none** (a denial that offers no further action): The task completes as a terminal denial.

#### Checks before the claim

An approval does not substitute for caller authentication. Immediately before the claim, the server makes these checks:

1. **Authorization inputs.** Every other authorization input MUST be re-read, not carried over: whether the caller is still a valid principal, the subject and resource state, risk and environmental attributes, the downstream credential, and policy. If the claim uses a grant that the backend can revoke, these checks MUST obtain current evidence that the grant is still valid, for example by reading the backend's status. A failure to obtain a status response follows the operational error rules below. The bound action MUST also fall within the delegated authority in the call binding.
2. **The call binding.** The server MUST validate the call binding. It MUST also establish that the implementation it will invoke preserves the effect and the authorization semantics that the approver reviewed, for example by an immutable implementation revision or digest. A fresh policy `allow` does not establish this. If the server cannot establish it, the task completes as a terminal denial, and the changed action needs a new approval.
3. **The approval.** These checks MUST establish, from the backend's trusted state or from integrity-protected approval material, that the grant passes the grant comparison in Comparisons, in Call Binding. They take the approval's identifier from the same source. The bound values need not all appear literally in the grant. A returned handle is not by itself such evidence.
4. **Pinned objects.** For each pinned object, these checks MUST confirm that the object still resolves as bound and, where a revision is pinned, is at that revision.
5. **Outcome.** The server MUST use the first applicable rule for the evidence it has when it commits the transition.
   - **Failed security check.** If a security check fails definitively, the task completes as a terminal denial with `undisclosed`. A security check fails definitively when its evidence is conclusive and contradicts a required fact or lacks the required proof. Examples are a revoked grant, a grant for a different invocation, an action outside the delegated authority, and an implementation whose continuity the server cannot establish (item 2). A response reporting that the status cannot currently be determined is a transient operational error.
   - **Other policy decision.** If current policy gives a decision other than `allow`, apply the re-evaluation rules above.
   - **Operational error.** If an operational error prevented completion of a check, a permanent error makes the task `failed` with `-32603`. A transient error keeps it pending under Transient failures. An authoritative `failed` resolution from the approval backend also makes a pending task `failed` with `-32603`.
   - **Allow.** With a current `allow` and every required check satisfied, proceed to Claim and start record.

#### Claim and start record

The server MUST execute the approved tool at most once per task. Execution MUST be guarded so that a crash cannot execute a side effect twice: the server MUST NOT begin an invocation except by having the worker that holds the execution claim's claim token durably write the start record. The server MUST perform each of these two transitions atomically, as a compare-and-set on the task and on the approval's identifier, and only as follows:

- **Execution claim.**
  - **Worker.** A _worker_, a server process acting on the task, performs the claim once the checks above pass. The claim records a _claim token_ that identifies that worker.
  - **Requires.** The claim requires that:
    - The task is not claimed or terminal.
    - The approval has not expired.
    - The pending deadline has not passed.
    - The allow decision has not expired, is no older than the server's maximum decision age, a finite server-configured bound, and relied on no input that is known to have changed.
    - No claim of any task has consumed the approval's identifier.
  - **Writes.** The worker writes the claim and its claim token, the task's execution deadline, and the consumption of the approval's identifier, recorded with the backend that issued it so that identifiers from different backends never collide, and withdraws every outstanding approval-input key, in the same atomic step and visible to every task.
  - **Conflicts.** The claim loses to a cancellation or expiry that precedes it (see [Cancellation](#cancellation)). If a claim of another task has consumed the approval's identifier, the task completes as a terminal denial.
  - **Invalid decision.** With an allow decision that no longer meets these conditions, the server re-evaluates before it claims.
- **Start record.**
  - **Worker.** Only the worker that holds the claim's claim token writes the start record.
  - **Requires.** The write requires that the task is not terminal, its execution deadline has not passed, and no start record exists.
  - **Writes.** The worker writes the _start record_ durably, before dispatch. Because it precedes dispatch, a start record found after a crash means that the tool may have run, not that it did. That is why `outcome-unknown` exists.
  - **Conflicts.** Writing the start record competes with completing the task as `approved-not-executed` at the execution deadline, and exactly one of them wins. If the write loses, the worker abandons the invocation.
  - **Dispatch.** A worker that has written the start record but has not dispatched by the execution deadline MUST NOT dispatch.

Every other transition out of the pending state (denial, cancellation, expiry or failure) is the same kind of compare-and-set and competes with the claim, so exactly one of them or the claim wins.

The claim is the irrevocable authorization-enforcement point. The task's status stays `working`, or `input_required` while the running tool awaits input, until the final result is stored.

#### Downstream credentials

- **Source.** The server obtains any downstream credential itself, from the originating authorization context. It MUST NOT obtain a downstream credential that carries more than the delegated authority in the call binding. When the downstream resource differs from the MCP server, a trusted mapping of the delegated action, resource and limits decides this, not literal equality of audiences or scope strings.
- **After the approval expires.** The server MUST NOT obtain or refresh a downstream credential after the approval expires. A credential obtained before the approval expires MAY be used to finish an invocation claimed before then. Any earlier credential or policy expiry still applies.
- **Caches.** The server MUST bound any authorization-decision or downstream-response cache it keeps by the approval's expiry, except the task's retained terminal result.

#### Invocation

- **Carry through.** Once the claim succeeds, the server invokes the tool at most once and MUST carry through an invocation it has begun, even if the approval expires during it.
- **Bound values.** After the claim the server MUST NOT resolve a pinned object again: it MUST invoke the tool with the effective arguments, against the pinned identities and revisions, or have them enforced as conditions where the effect occurs.
- **Implementation continuity.** If the implementation changes after the claim and the server cannot establish that it preserves the reviewed effect and authorization semantics, the worker MUST NOT write the start record or dispatch, and the task completes `approved-not-executed` at the execution deadline.
- **Refused effect.** If such a condition refuses an effect, the task completes `execution-error`. Its body states:
  - That the tool was invoked.
  - Which condition failed (a pinned object could no longer be used, or its pinned revision no longer matched) and which effect it refused.
  - Whether each other effect of the invocation occurred or is unknown, by the server's evidence.
- **No-effect statements.** That `execution-error` body says that the invocation had no effect only when the server can establish it, for example: "The tool was invoked. The transfer was refused because the invoice revision changed. No transfer occurred."
- **Tool input.** The running tool MAY request input under Input capabilities in Task Input. That input MUST NOT determine the effect beyond the call binding; it can let the user confirm or abandon the bound invocation (see [Eligibility in Call Binding](#eligibility)), never choose a different object, revision or destination. The task becomes `input_required` without the denial envelope.
- **Answers to tool input.** The server MUST accept an answer to the running tool's input only while its key is outstanding, the task is non-terminal and the execution deadline has not passed. It MUST test those conditions and record the answer atomically. Answers go only to the invocation that requested them, including `decline` and `cancel`. Once all keys are answered, the live task returns to `working`. Re-running a handler with recorded answers counts as a new invocation. After the start record, the server therefore never re-runs a handler to deliver answers, and a tool that receives input only by being re-run cannot request input after the claim.
- **Abandoned invocation.** If the user abandons the bound invocation in answer to input from the running tool, the task completes with the tool's result, under the disposition that its `isError` gives. Because the task was already claimed, it completes neither `cancelled` nor `approved-not-executed`. The server's block states that the tool was invoked and, by its evidence, whether each effect occurred, did not occur, or is unknown, for example: "The tool was invoked. Nothing was published."
- **Deadline condition.** Where the tool supports it, the server SHOULD also enforce the execution deadline as a condition where the effect occurs.

#### At the execution deadline

The claim fixes the _execution deadline_, by which the invocation must begin and its outcome be known. At the claim, the server MUST set the execution deadline no later than the claim time plus a finite, server-configured maximum duration. The server MUST NOT extend it, including while the tool waits for input. At the deadline, the task completes as:

| The server has                     | The task completes as                                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| a known result                     | that result, which takes precedence                                                                                   |
| a start record and no known result | `outcome-unknown`, and its body says: "The tool may already have run. Its effects may still occur after this result." |
| a claim only, with no start record | `approved-not-executed`, with `isError: true` and no envelope                                                         |

If the transfer in the End-to-End Example has a start record but no known result at its execution deadline, `tasks/get` returns a `completed` task with this `result`:

```json
{
  "resultType": "complete",
  "content": [
    {
      "type": "text",
      "text": "The tool may already have run. Its effects may still occur after this result. Do not repeat this call automatically unless repeating it is known to be safe."
    }
  ],
  "isError": true,
  "_meta": {
    "io.modelcontextprotocol/tool-approval-disposition": "outcome-unknown"
  }
}
```

With no start record at the deadline, the same result shape carries `approved-not-executed`, and the body says the tool never ran and nothing took effect.

- **Input keys.** At the deadline, the server MUST close all outstanding tool-input keys atomically with that terminal transition. It MUST ignore subsequent answers to those keys. An authorized `tasks/update` for the retained task receives the normal empty acknowledgement and cannot resume the invocation.
- **Recovered tasks.** Recovery never begins an invocation. For a task recovered after its claim, the server accepts a result from the worker that claimed it until the execution deadline.
- **Late results.** An invocation still running at the deadline continues, subject to any deadline condition enforced where the effect occurs. Its result does not change a task that is already terminal.
- **Credential failure.** An invocation that fails because a downstream credential could not be refreshed completes `execution-error` if the server knows its outcome, and `outcome-unknown` otherwise.
- **Early completion.** Once a task's start record exists and its invocation has stopped without a known result, the worker that holds the claim token MAY complete the task as `outcome-unknown` before the execution deadline, by the same kind of compare-and-set as the deadline transition, closing any outstanding tool-input keys in the same step.

### Cancellation

**Cancelling a task.**

- **The cancel transition.** A `tasks/cancel` request attempts the same kind of atomic transition as the execution claim, from the pending state to `cancelled`. Only a winning transition moves the task to `cancelled` and durably fences it against execution. If the execution claim already won or the task is already terminal, the cancel is a no-op.
- **The approval request.** A winning cancel also cancels the approval request (see [Cleanup in Submission and Recovery](#cleanup)). The local fence, not backend cancellation, guarantees that the tool does not run.
- **Which request cancels.** A client cancels a task it holds only with `tasks/cancel`, never with `notifications/cancelled` (SEP-2663). As a departure from SEP-2663, cancelling a `tools/call` before its response can also cancel a task that no client holds, as Cancelling a call before its response specifies.
- **Acknowledgement.** A server SHOULD attempt the cancel transition before it acknowledges `tasks/cancel`. An authorized `tasks/cancel` for a known task receives the normal empty acknowledgement even when the execution claim has already won (see [Client Requirements](#client-requirements)).

**Cancelling a call before its response.**

- **Signals.** A `tools/call` can be cancelled while its response is outstanding, by these signals ([Streamable HTTP cancellation](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#cancellation), [cancellation](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/cancellation)):
  - On stdio, `notifications/cancelled`.
  - On Streamable HTTP, the close of its SSE response stream, as core defines, and, as an extension of core, any other client disconnect from the outstanding request, whoever caused it.
- **Effect on the task.** Core cancels that request. This specification decides whether the cancellation also cancels a task that no client holds. The server MUST serialize its handling of such a cancellation with every atomic step of Handling a Tool Call on the call's match key and with every response commitment for the task. The outcome depends on where the cancellation falls in that order:
  - **If the cancellation wins before the atomic step creates or joins a task** for the call, the call neither creates nor joins a task, and the server submits nothing for it.
  - **If it arrives after that but before the call's commitment**, the server never commits that call, and its `CreateTaskResult` no longer counts as outstanding. If no other call's `CreateTaskResult` for the task has been committed or is still outstanding, the server attempts the cancel transition on the task, which no client holds.
  - **Otherwise**, the cancellation affects only that request, and only `tasks/cancel` cancels the task.

### Deadlines and Retention

**Pending deadline.**

- **Which deadline applies.** The _pending deadline_ is:
  - Before a grant, the backend's request deadline.
  - After a grant, the approval's expiry.
  - While the task has neither (for example, while it collects input), a finite deadline that the server sets.
- **Server bound.** A server SHOULD bound the longest pending deadline it accepts; if the backend sets or extends a deadline beyond that bound, the server's bound applies.
- **When it passes.** The server MUST stop honoring the approval and durably fence the task against a late approval or callback if either of these happens before the execution claim:
  - The pending deadline passes.
  - The approval request or the approval of a pending task expires.
- **How the task ends.** The task then completes as a terminal denial, unless the cutoff rule in Recovery makes it `failed`.

**Retention.** _Result retention_ is how long the server keeps a terminal result retrievable. Result retention MUST be at least five minutes or twice the longest `pollIntervalMs` the server advertised for that task, whichever is longer. The server MUST extend `ttlMs` when needed so that `createdAt` plus `ttlMs` covers the earliest expiry that this table permits for the task's phase:

| Phase             | Earliest permitted expiry                          |
| ----------------- | -------------------------------------------------- |
| Pending           | the current pending deadline plus result retention |
| Execution-claimed | the execution deadline plus result retention       |
| Terminal          | the time of terminalization plus result retention  |

- **Deletion.** The server MUST NOT delete a task before its expiry, or an execution-claimed task before it is terminal; after that, the server MAY delete it.
- **Unlimited `ttlMs`.** A `ttlMs` of `null` means unlimited (SEP-2663) and satisfies every bound.
- **Reported value.** The creation-time `ttlMs` is provisional: later `tasks/get` results and `notifications/tasks` notifications report the extended value.

### Client Requirements

Keep the `taskId`. Even if the first response says `completed`, read the task with `tasks/get` or use a task notification to learn the outcome.

A client sees the server's progress through three signals:

- The denial envelope, present until the server claims execution (see [Denial Envelope](#denial-envelope)).
- The task status.
- On completion, the disposition (see [Lifecycle and Task Status](#lifecycle-and-task-status)).

**What completion means.**

- **Status first.** The client branches on `status` first:
  - A `completed` task carries its outcome as the `CallToolResult` in the task's `result`.
  - A `failed` task carries an `error` instead, and places no restriction on calling again.
  - A `cancelled` task carries neither a tool result nor a disposition.
- **Approved means authorized.** A disposition that begins with `approved-` means that a backend grant and a fresh policy allow authorized execution (see [Completion](#completion-re-evaluate-then-execute)). The backend may have granted without a person.
- **No automatic repeats.** Once an approval-aware client has identified a call's task as an approval task, for example from the denial envelope's `task` hint, the joined marker or a disposition, it MUST NOT repeat the call automatically after the task ends, except as the last column of the table below allows. For an approval-aware client, that column is normative. The same rule applies to a `tools/call` result that carries a disposition without a task, such as the answer to a caller that lost read permission. For any other task, it follows ordinary Tasks handling.
- **Disposition, not text.** An approval-aware client decides whether to repeat from the status and the disposition, never from the text of the result, which can echo untrusted data.
- **Unrecognized dispositions.** An approval-aware client MUST treat an operation whose disposition it does not recognize as possibly executed.

| Disposition or status     | What happened                                                                                     | Automatic repeat by an approval-aware client                     |
| ------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `approved-executed`       | the tool ran; its result follows the server's statement                                           | as for any completed call                                        |
| `denied-not-executed`     | the tool did not run                                                                              | only as the envelope's `remediation` allows (Actionable Denials) |
| `approved-not-executed`   | execution was authorized but never started                                                        | never                                                            |
| `execution-error`         | the tool ran and failed; the server's content block says which effects occurred or remain unknown | only when repeating is independently known to be safe            |
| `outcome-unknown`         | the tool may have run, and its effects may still occur                                            | only when repeating is independently known to be safe            |
| an unrecognized value     | unknown                                                                                           | never; treated as possibly executed                              |
| `failed` approval task    | the task failed before the claim; the tool did not run                                            | as for any failed call                                           |
| `cancelled` approval task | the cancellation won before the claim; the tool did not run                                       | never                                                            |

**What the first response says.**

- **Status, not result.** A creation or join response carries the task ID and its status, and can already be terminal. It never carries the result, an error or outstanding input. The client reads those with `tasks/get` or from a `notifications/tasks` snapshot (see [Creation and join responses in Handling a Tool Call](#creation-and-join-responses)).
- **Model-facing status.** A client presenting task status to a model MUST NOT present a `working` or `input_required` task as a completed action.
- **No authorization artifacts.** The client carries only the server-generated `taskId`. The server MUST NOT require the client to read, store, or forward any authorization artifact.
- **Provisional lifetime.** `ttlMs` can grow after creation. The client reads the current value from later snapshots (see [Deadlines and Retention](#deadlines-and-retention)).

**Capabilities.**

- **Tasks declaration.** The client declares `io.modelcontextprotocol/tasks` on `tasks/get`, `tasks/update`, `tasks/cancel`, and a `subscriptions/listen` that requests task notifications. The server checks that declaration before answering (see Task access control in Security Implications).
- **Elicitation modes.** The creating `tools/call` declares the elicitation modes that the client can answer (see Input capabilities in Task Input).

**Whether a call started another operation.**

- **Joining a task.** A matching call from a caller who may read the task, and who declared Tasks, joins the task. Its response carries `io.modelcontextprotocol/tool-approval-joined: true`.
- **No read permission.** A matching caller without permission to read the task gets a denied tool result with an `undisclosed` envelope and does not join (see [Handling a Tool Call](#handling-a-tool-call)).
- **One operation per task.** Calls that return the same `taskId` observe one operation. Cancelling that task affects every observer.
- **A lost task ID.** A client can lose the response after the server commits it. The Tasks extension recommends persisting task IDs durably. A caller that loses the first response or the task ID can rejoin the task only by repeating the call while the task is live and its full match key still agrees. Otherwise, including after the task has ended, an identical-looking call is a new call that can start a second operation. In that case the original result cannot be observed, although its effect may still occur.
- **At-most-once per task.** Matching follows the call, not the caller's intent, so at-most-once holds per task. A call identical to a directly accepted one that is still running can also enter approval.

**Who is asking for input.**

- **Input before the claim.** Before the claim, input requests come from the approval. Answering required approval input with `decline` or `cancel` ends the pending task as a terminal denial (see Declined input in Task Input).
- **Input after the claim.** After the claim, only the running tool asks, to confirm or abandon the bound action. Abandonment completes the task with the tool's result, whose body reports which effects occurred (see [Invocation in Completion](#invocation)).
- **Answering input.** The client answers with `inputResponses` via `tasks/update`.
- **Unsupported input requests.** A client that cannot handle an outstanding input request MUST leave its key unanswered, and can answer the others. A client whose user only dismissed an approval-input prompt leaves its key unanswered, because `decline` and `cancel` end the pending task (see Input before the claim).
- **Unanswered keys.** An unanswered key stays outstanding while the task still requires it. Before the claim, a task still waiting at its pending deadline expires. After the claim, the execution deadline governs.

**Cancellation and access errors.**

- **Cancelled calls.** A `tools/call` can be cancelled before response commitment, including by a disconnect on Streamable HTTP. If that happens and no other response for that task is committed or outstanding, the server attempts to cancel the task, which no client holds. The execution claim can still win (see Cancelling a call before its response in Cancellation).
- **Cancelling a held task.** A client cancels a task it holds only with `tasks/cancel`, never with `notifications/cancelled` (see Cancelling a task in Cancellation).
- **Terminal status.** An authorized `tasks/cancel` for a known task receives the normal empty acknowledgement even when the execution claim has already won. An approval-aware client therefore SHOULD observe the terminal status before discarding the task ID, and read the outcome from its status and disposition. An approval-aware client SHOULD do so for any task that a `tools/call` returned, because a claim that wins before the creating response is committed makes that response `working` with no denial envelope or joined marker, like an ordinary task.
- **Access errors.** On `tasks/get`, `tasks/update` and `tasks/cancel`, an unknown or foreign task ID gets `-32602`. On those methods, an owner without permission for the action gets `-31403` with `undisclosed`. The refused request leaves the task unchanged (see Task access control in Security Implications). Repeating `tasks/get` for a task the client holds is not a retry under Actionable Denials, so the client can keep polling in case its permission is restored. A refused `tasks/update` or `tasks/cancel` stays under Actionable Denials' rule for `undisclosed`.

### Differences from Core MCP and Tasks

Out-of-band approval changes these core and Tasks behaviors; each rule is stated where it applies. The two rows on in-task input await confirmation by the core and Tasks maintainers.

| Core MCP or Tasks extension                                                                                             | Out-of-band approval                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A JSON-RPC error ends a task `failed`; a server MAY mark a task `failed` after its TTL                                  | `failed` only before the claim; a terminal task never changes to `failed` (see Lifecycle and Task Status)                                                                                                                                                                    |
| A server chooses `ttlMs`                                                                                                | `ttlMs` covers each phase's earliest expiry (see Deadlines and Retention)                                                                                                                                                                                                    |
| Task IDs MAY be bearer tokens; a SHOULD to return `-32602` for an unknown `taskId` on `tasks/update` and `tasks/cancel` | Every task method checks the caller, and unknown and foreign tasks MUST get the same `-32602` (see Security Implications)                                                                                                                                                    |
| A client may discard a task once it sends `tasks/cancel`                                                                | An approval-aware client should observe the terminal status first (see Client Requirements)                                                                                                                                                                                  |
| A `CreateTaskResult` seeds a task the request created                                                                   | A matching call receives an existing task's `CreateTaskResult` (see Handling a Tool Call)                                                                                                                                                                                    |
| Only `tasks/cancel` cancels a task                                                                                      | Cancelling a call before its response can cancel a task that no client holds (see Cancellation)                                                                                                                                                                              |
| On Streamable HTTP, closing the SSE response stream cancels a request (core)                                            | Any other client disconnect from an outstanding `tools/call`, whoever caused it, also cancels it (see Cancellation)                                                                                                                                                          |
| No capabilities inferred from prior requests (core); no undeclared kind of input request (SEP-2322)                     | Proposed departure: the call that created the task decides which new in-task input the server may issue later (see Input capabilities in Task Input)                                                                                                                         |
| The same SEP-2322 rule, for a `tasks/get` result or a `notifications/tasks` notification                                | Open interpretation: returning input that is already outstanding does not count as issuing it again, so every successful poll and notification reports it, whatever the poll, or the subscription carrying the notification, declares (see Input capabilities in Task Input) |

### End-to-End Example

This example follows one approval task from the call to the tool's result. The examples omit SEP-2575 per-request metadata.

The client has declared `io.modelcontextprotocol/tasks` and calls a tool:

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

The decision is a requestable denial. The server creates a task, returns it instead of the tool result, and submits the approval request:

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

While the approval is pending, `tasks/get` returns this task with the denial envelope. After the backend grants approval and the server's fresh authorization checks pass, the server claims execution and removes the envelope. Once the tool has run, `tasks/get` returns the result:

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
        {
          "type": "text",
          "text": "The tool was invoked. The transfer occurred."
        },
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

If the approval backend denies this transfer, the task completes with `isError: true`, `remediation: "unavailable"` and the disposition `denied-not-executed`. The result's body states that the tool did not run and that nothing took effect.

When the backend needs form input first and the call declared form mode, the task starts `input_required`. The client reads the input request with `tasks/get` and answers it with `tasks/update` (see [Task Input](#task-input)).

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
| backend terminal states                 | `denied`, `expired`, and a `cancelled` that the PEP did not request map to `denied-not-executed` for a pending task; `failed` to the `failed` task; `partial` is bulk-only and does not apply                       |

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

- **What a client must handle.** Out-of-band approval has no capability of its own, so a client learns that it applies only from the response. A client that receives a task may need to answer input before anything is submitted. A submission failure reaches the client as a `failed` task that it already holds.
- **Input after submission.** Whether the backend may request more input after submission is an open question. This specification allows it (see During the workflow in Task Input). Supporting it needs a shared input-key mapping, answers that the backend applies only once, and redelivery after a crash. ARAP, the example backend, collects all input before submission. If no deployment needs it, a later revision can limit approval input to before submission.
- **Capabilities for in-task input.** The core schema forbids a server to infer capabilities from prior requests, and SEP-2322 forbids input requests of a kind the client has not declared. This proposal makes two behaviors for the core and Tasks maintainers to confirm (see Input capabilities in Task Input, and Differences from Core MCP and Tasks). First, it issues new in-task input under the creating `tools/call`'s declaration, a proposed departure from the core rule. Second, it reports input that is already outstanding to any successful poll or subscription; the Tasks complete-snapshot rule settles only what a snapshot contains, so the question is whether returning an existing input request in a task snapshot counts as issuing it under the poll's capabilities (or, for `notifications/tasks`, the subscription's).
- **Changes to Actionable Denials.** This proposal changes Actionable Denials in ways that are not yet agreed with its authors and the owning group. Its Out-of-Band Approval section makes this interaction's rules normative for any server that uses it ("Support for out-of-band approval is OPTIONAL. A server that uses this interaction to resolve a denied `tools/call` MUST follow _Out-of-Band Approval_."); the envelope stops once the server begins carrying out the request, including on `notifications/tasks` and any later `CreateTaskResult` (see [Denial Envelope](#denial-envelope)); a `tools/call` whose remedy needs `io.modelcontextprotocol/tasks` and that did not declare it gets `-32021` when the server uses out-of-band approval for that call, and otherwise an `undisclosed` result (see Handling a Tool Call); and a retry is defined by its trigger, a call issued to continue or recover an earlier request; and the envelope's lifetime is stated only in Actionable Denials, which this specification relies on for when the envelope stops. The linked Actionable Denials draft does not contain these changes yet; until they are agreed, the parts of this SEP that cite them are provisional.
- **Clients that do not return to a task** cannot complete an approval that needs input.
- **Recovering the result.** Only a persisted `taskId` reliably recovers a task. A repeated call joins only while the task is live and its full match key still agrees; otherwise it is a new call that can start a second operation (for example, after the current draft changes for `publish_current_draft()`). Once the task has ended, a caller without its `taskId` cannot observe the result, although the tool's effect may still occur.
- **No request idempotency in MCP.** Matching follows the call, not the caller's intent: independent identical calls join one task, a repeat whose key differs does not, and a call identical to a directly accepted one that is still running can enter approval. At-most-once therefore holds per task; a general request key belongs in core MCP or the Tasks extension. Until then, a user cannot deliberately make two identical calls while one is pending. An optional operation key in `_meta`, included in the match key, would let a client ask for a distinct operation; whether to add one here is open.
- **Backends without idempotent submission** are out of scope for this version.
- **Requests a backend cannot cancel** can leave an approver with an obsolete prompt; the local fence still prevents execution.
- **Recovery after a crash at the claim.** If the worker that holds the claim stops before writing the start record, the task stays `working` until the execution deadline, which has to leave time for the running tool's input. One option is to let any instance complete the task `approved-not-executed` once the claim holder's lease lapses. That is safe, because the start record and `approved-not-executed` already race with exactly one winner.
- **Automatic repeats after `approved-not-executed`.** A client never repeats automatically after this outcome, in which the tool never ran, yet `execution-error` and `outcome-unknown`, in which it may have run, allow a repeat that is independently known to be safe. Whether to relax the first, and how a client can know that a repeat is safe, is open.
- **Cost of the concurrency rules.** Every call to an approval-capable tool is serialized on its match key, each `CreateTaskResult` needs a durable commitment, and any disconnect, whoever caused it, cancels a call before its response. A cheaper equivalent, such as a conditional read against a unique index of pending match keys, or a narrower trigger, such as `notifications/cancelled` only, may be enough.
- **Input a client cannot answer.** A client leaves such a key unanswered, and the task waits until its pending deadline. Whether the client should tell the user and offer `tasks/cancel` is open.
- **Deployment requirements.** Several requirements bind the server's internals and the backend: shared state, timers, clock accounting, renderer escaping and duplicate-member detection. No MCP party can observe them, and they could move to a separate deployment profile.
- **Structured output for server-generated results.** Core requires structured results that conform to a tool's `outputSchema` and says nothing about results with `isError: true`. Whether a server-generated error result, such as a denial, can omit `structuredContent` is a question for the core maintainers.
- **Placement.** The outcome values `execution-error` and `outcome-unknown` could move into the main Actionable Denials page or the Tasks extension.
- **Scope of Actionable Denials.** Whether Actionable Denials takes on this interaction is for its authors and the owning group to decide: any server adopting its `task` hint would commit to the binding, recovery, and at-most-once-per-task guarantees here.

## Backward Compatibility

Additive for new tools and servers: a tasks client that does not implement out-of-band approval still observes a valid task lifecycle and a final `completed`, `failed`, or `cancelled` task, and learns whether the tool ran from the `CallToolResult` body, with no new wire format. For an existing tool that previously returned a synchronous denial, enabling approval gating does change the observed `tools/call` response set: a `CreateTaskResult`, which may start `input_required`, or `-32021` (the code that the Tasks extension, 2026-07-28, assigns; SEP-2663 lists `-32003`) for a request that did not declare `io.modelcontextprotocol/tasks`, where a plain denial used to appear. It is a behavior change for upgraders, not purely additive. Out-of-band approval adds no capability, so a server that already declares Actionable Denials and the Tasks extension can adopt it tool by tool. A client that implements only the Tasks extension can also observe the departures listed in Differences from Core MCP and Tasks.

## Reference Implementation

Required before Final (this introduces observable protocol behavior). Per SEP-2133 an Extension SEP also needs at least one official-SDK reference implementation, and named Extension Maintainers, before review; both are open prerequisites here. Planned: an MCP server fronting an approval backend (for example the AuthZEN ARAP, with a service or adapter for the guarantees the profile does not define) that creates a task for approval-gated calls, collects input on the task, and re-evaluates before execution, with a human-resolved and an automatically-resolved path; and a client built only on `io.modelcontextprotocol/tasks`, to show it interoperates with no approval-specific code.

A conformance scenario plus a `sep-NNNN.yaml` traceability file is required for Final, covering these MCP-observable statements:

- A requestable denial from a request that declared the Tasks extension returns a task without executing the tool, unless a creation limit applies or the backend needs input that the call's declared capabilities cannot request, each of which gets an immediate denial and no task; one from a request that did not declare the Tasks extension returns `-32021` and creates no task.
- Approval resumes execution at most once.
- A terminal denial is a `completed` task whose `CallToolResult` body (not only `_meta`) marks it `denied-not-executed`, distinct from an execution error.
- A changed call (tool, arguments, caller, or pinned object identity or revision) requires a new approval; for example, a changed draft revision prevents publishing different content, and switching the selected account while approval is pending never redirects a role grant.
- Two matching calls join one live task, and the second response carries the joined marker; a matching call whose caller may not read the task gets a denied result that discloses nothing about it, and does not join.
- One approval exposed under two handles wins exactly one claim.
- A `decline` that the server has durably accepted, followed at once by a crash, never reaches answer redelivery or execution.
- A crash after the backend accepts a submission recovers the same approval request by submitting again under the same key before the submission's last-acceptance time, and reaching that time without a stored handle completes the task as `failed`.
- Cancellation and the execution claim have one winner, and a cancelled or expired task cannot later execute.
- A claim that still has no start record at the execution deadline completes `approved-not-executed` (before that deadline the claim holder may still start), distinguishable from a start record with no known result at the deadline (`outcome-unknown`).
- A claimed task carries no denial envelope, and `failed` occurs only before the claim.
- A result that the invoked tool returns with `isError: true` completes `execution-error`, and a successful result carries `isError: false`.
- The execution deadline does not move while the running tool waits for input, and an answer after it does not reach the invocation.
- An unknown task and another caller's task get the same `-32602`, and the originating caller without current permission for the requested action gets `-31403` with `undisclosed`.
- Result retrieval does not expose backend artifacts.
- Approval input is requested only as `elicitation/create` entries in the task's `inputRequests`, never as a multi round-trip `InputRequiredResult` on the `tools/call`.
- An approval-aware client does not repeat a call automatically after `approved-not-executed` or an unrecognized disposition, nor after `execution-error` or `outcome-unknown` unless repeating it is independently known to be safe, while a fresh user instruction with the same arguments starts a new call that the server evaluates afresh.
- A crash just before dispatch and one just after it, with the start record written, both complete `outcome-unknown` at the execution deadline, and recovery never invokes the tool again.
- Concurrent identical calls join one task, and two instances that observe the same outstanding backend input request present it under one input key, so one answer reaches the backend once.
- Revoking a caller's permission to read a task makes its next `tasks/get` fail with `-31403`, and revoking the caller's authorization before the claim ends the task as a terminal denial.
- A client disconnect before the creating response is committed, racing the execution claim, either cancels the unheld task or loses to the claim, never both.
- A worker that wrote the start record but did not dispatch by the execution deadline never dispatches, and the task completes `outcome-unknown`.
- A creator or joiner whose read permission is revoked before its response is committed gets one `outcome-unknown` result with no task ID, whatever the task's state; a pending task that no other client holds is cancelled, and one that another client holds continues.
- An approval does not authorize an action beyond the authority that the creating call delegated, and neither a refreshed credential nor a joining call enlarges it; the downstream credential stays within it.
- The claim sets the execution deadline within the server's maximum duration.
- A changed implementation whose continuity with the reviewed effect the server cannot establish ends the task as a terminal denial before the claim, and as `approved-not-executed` after it.

Deployment scenarios, observed at the approval backend or its adapter rather than over MCP:

- Every renderer shows the effective arguments, pinned object identities and revisions, and requester input apart from its own text, marks requester-influenced values as unverified, and escapes control, bidirectional and invisible characters.
- A submission received after its last-acceptance time, or under a key with a cancellation record, creates no approval request, so recovery after a task completes `failed` cannot open a second one.

## Security Implications

- **Task access control.** Task IDs are unguessable single-task handles. Before giving any response that depends on whether a task exists, the server MUST authenticate the caller, check the request's Tasks capability, and authorize the caller against the task's originating authorization context. It MUST also check current permission for the requested action using the request's credential. For a matching `tools/call`, the matching table in Handling a Tool Call sets the order of these checks.
  - **Reused decisions.** For repeated `tasks/get` requests, the server MAY reuse an earlier authorization decision only when the deployment can establish that it remains valid for the same credential, task and action. The maximum decision age that bounds the execution claim does not establish that read permission survived a revocation.
  - **Errors on task methods.** On `tasks/get`, `tasks/update` and `tasks/cancel`, an unknown or foreign task ID MUST receive the same `-32602` (Invalid params) error. For an owner who lacks permission for the method's action (reading the task on `tasks/get`, answering its input on `tasks/update`, cancelling it on `tasks/cancel`), the server MUST return `-31403` with an Actionable Denials envelope in `error.data._meta` carrying `reason: "insufficient_authorization"` and `remediation: "undisclosed"`. The error discloses no task contents and leaves the task unchanged.
  - **Subscriptions.** For `subscriptions/listen`, the server MUST use the subscription request's credential to check ownership and current read permission for each requested ID before acknowledging it and before sending each `notifications/tasks`. It MUST omit unknown or unauthorized IDs from the acknowledgement and suppress notifications for them.
- **Client-visible content.** The server MUST NOT include approver identity, or the approver's comments and reasons, in any field sent to the client, including nested results, errors, input requests, notifications and `_meta`. It can still give its own authorized explanation of the denial or remedy. It MUST NOT leak other approval contents, such as ticket numbers or queue names, through `statusMessage`, `error` or any other field.
- **Confused deputy.** [Call Binding](#call-binding) defines what the grant authorizes, and [Invocation](#invocation) enforces those limits when the tool runs.
- **Callback authenticity.** A backend callback MUST be authenticated, and it MUST NOT change task state by itself: it only prompts the server to read the backend's authoritative status.
- **Untrusted model-facing text.** `statusMessage` and every other string the server writes for the model, including its own `content` block in a terminal result, MUST NOT carry unsanitized text from untrusted sources. Client Requirements says how a client presents task status to a model.
- **Approval-request amplification.**
  - **Creation limits.** Deployments MUST rate-limit approval-task creation per caller and per requester principal, and SHOULD bound outstanding pending tasks, returning, in place of a task, a denied `CallToolResult` with `remediation: "undisclosed"` when a limit is reached (see A new call in Handling a Tool Call).
  - **Submission pacing.** They MUST also pace per caller every submission attempt that can create an approval request: any attempt under a submission key for which the server has stored no handle, including a recovery attempt. A task whose attempt waits for pacing stays pending, subject to its deadlines. The server records a submission, and chooses its last-acceptance time, only when pacing permits its first attempt.
- **Out-of-band resolution.** The backend is responsible for authenticating whoever decides, checking their eligibility, and enforcing separation of duties.
- **Durable sensitive state.** The submission body, requester context, tool arguments, any stored approval material, and any stored grant from which downstream credentials are derived may hold credentials, payment details and PII.
  - **Protection.** The server MUST protect these records for confidentiality and integrity, scope access to the owning task, keep them out of ordinary logs, and delete them when the task expires.
  - **Bearer credentials.** The server SHOULD NOT persist bearer credentials inside arguments. Where unavoidable, they MUST be encrypted and held for the minimum lifetime.

## References

- [SEP-2663: Tasks Extension](./2663-tasks-extension.md) and the [Tasks extension, 2026-07-28](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md)
- [SEP-2322: Multi Round-Trip Requests](./2322-MRTR.md)
- [SEP-2133: Extensions](./2133-extensions.md)
- [SEP-2575: Stateless MCP](./2575-stateless-mcp.md)
- [SEP-2567: Sessionless MCP](./2567-sessionless-mcp.md)
- [SEP-2643: Structured Authorization Denials](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2643), continued as [Actionable Denials](https://github.com/modelcontextprotocol/ext-auth/pull/43) (`io.modelcontextprotocol/actionable-denials`), the extension this SEP adds out-of-band approval to
- [OpenID AuthZEN Access Request and Approval Profile](https://openid.github.io/authzen/authzen-access-request-approval-profile-1_0.html) (the example backend binding)
- [OpenID AuthZEN Authorization API 1.0](https://openid.github.io/authzen/)
