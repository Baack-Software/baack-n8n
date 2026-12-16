# n8n nodes for Baack

> [!WARNING]
> **This is a pre-release proof of concept, and a work in progress.** It has not been fully tested and is not ready for
> production use: expect bugs, and check the results yourself. Operations, parameters and output may change between
> preview versions without notice, and some features are incomplete (see [Limits](#limits) and
> [Notes per resource](#notes-per-resource)). Use it with test data only, and send feedback to
> [GitHub issues](https://github.com/Baack-Software/baack-n8n/issues) or support@baack.co.

[n8n](https://n8n.io) community nodes for [Baack](https://www.baack.co), a
[headless CMS](https://www.baack.co/blog/what-is-a-headless-cms) with a built-in CRM, tasks and communities. Use them to automate:

- [Content management (CMS)](https://www.baack.co/solutions/content-management): create, fill and publish
  [content entities](https://www.baack.co/docs/concepts/content-entities).
- [CRM](https://www.baack.co/solutions/crm): [leads, deals, contacts, companies and invoices](https://www.baack.co/docs/concepts/customer-relationship-management).
- [Tasks and projects](https://www.baack.co/solutions/tasks): create, update and comment on work, and follow its workflow.
- [Communities](https://www.baack.co/solutions/communities): read message threads and write posts.
- [Webhooks](https://www.baack.co/docs/concepts/webhooks): start workflows when Baack records change.

The package has two nodes:

- **Baack**: an action node with 12 resources and over 50 operations, usable as an AI agent tool.
- **Baack Trigger**: starts a workflow from [Baack webhooks](https://www.baack.co/docs/reference/webhooks), subscribing and unsubscribing itself.

The nodes follow the same rules as the official TypeScript packages (`@baack-software/baack-ts-client`,
`baack-ts-tasks`, `baack-ts-crm` and `baack-ts-communities`), reimplemented on n8n's HTTP helpers because n8n
community nodes may not have runtime dependencies.

## Install

> [!NOTE]
> This package isn't on npm yet, so the steps below won't work until the first preview is published. Until then, see
> [Running the nodes locally](#running-the-nodes-locally).

In n8n: **Settings > Community Nodes > Install**, and enter `@baack-software/n8n-nodes-baack`.

## Credentials

### Baack API

Create an [API client](https://www.baack.co/docs/reference/apiclient) and its [bearer token](https://www.baack.co/docs/reference/bearertoken) in Baack under **Developers > API clients**
([Getting started with Baack APIs](https://www.baack.co/docs/guides/getting-started)), and give the client only the
[permissions](https://www.baack.co/docs/concepts/permissions) your workflows need (for example `WORK_*` for tasks, `CRM_*` for leads and deals, `CONTENT_*` for
entities). Records you create are owned by the API client's company unless a node names another.

| Field                       |                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| API Client Bearer Token     | Sent as `Authorization: Bearer …`.                                                                                        |
| API URL                     | `https://api.baack.co`, or a local or staging server.                                                                     |
| Webhook Subscription Secret | Optional. Only for the trigger's **Use an Existing Subscription** mode: the secret of the subscription you made in Baack. |
| Webhook Bearer Token        | Optional. For that subscription, if it uses Bearer authentication.                                                        |

The credential test reads [`/n/v1/clientcontext`](https://www.baack.co/docs/reference/clientcontext) and fails if Baack didn't accept the token. It doesn't check the
webhook fields: a wrong secret shows up as deliveries refused with 401.

## The Baack node

| Resource                                                            | Operations                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Task](https://www.baack.co/docs/reference/task)                    | Create, Get, Get Many (filter by status, priority, assignee, project, open only, or related content entity), Update, Delete, Add Comment, [Get Activity](https://www.baack.co/docs/reference/tasklogs)                                                                                                                         |
| [Project](https://www.baack.co/docs/reference/project)              | Create, Get, Get Many, Update, Delete                                                                                                                                                                                                                                                                                          |
| [Lead](https://www.baack.co/docs/reference/lead)                    | Create, Get, Get Many, Update, Delete, Convert to Deal                                                                                                                                                                                                                                                                         |
| [Deal](https://www.baack.co/docs/reference/deal)                    | Create, Get, Get Many, Update, Delete, Set Outcome (won, lost, reopened)                                                                                                                                                                                                                                                       |
| [Contact](https://www.baack.co/docs/reference/identity)             | Create ([identity](https://www.baack.co/docs/reference/identity), [person](https://www.baack.co/docs/reference/person), [name](https://www.baack.co/docs/reference/personname), [email](https://www.baack.co/docs/reference/email), [telephone](https://www.baack.co/docs/reference/telephone)), Get, Get Many, Update, Delete |
| [Company](https://www.baack.co/docs/reference/company)              | Create, Get, Get Many, Update                                                                                                                                                                                                                                                                                                  |
| [Invoice](https://www.baack.co/docs/reference/paymentinvoice)       | Create, Get, Get Many, Update, Delete, [Add Line](https://www.baack.co/docs/reference/paymentinvoiceline), [Record Payment](https://www.baack.co/docs/reference/paymentinvoiceremittance)                                                                                                                                      |
| [Content Entity](https://www.baack.co/docs/reference/entity)        | Get (by path or URN, [language and variant](https://www.baack.co/docs/concepts/languages-variants)), Get Many, Create, [Publish](https://www.baack.co/docs/concepts/versions), Delete, [Set Item](https://www.baack.co/docs/reference/content-items)                                                                           |
| [Message Thread](https://www.baack.co/docs/reference/messagethread) | Get (with a page of posts)                                                                                                                                                                                                                                                                                                     |
| [Thread Post](https://www.baack.co/docs/reference/threadpost)       | Create, Get, Update, Delete                                                                                                                                                                                                                                                                                                    |
| [Workflow](https://www.baack.co/docs/reference/workflow)            | Get (with its stages), Get Many: task workflows and sales pipelines                                                                                                                                                                                                                                                            |
| [Search](https://www.baack.co/docs/reference/search)                | Search any of a company's records by kind, optionally only those related to content entities                                                                                                                                                                                                                                   |

Each resource links to its API reference.

**Owner Company** defaults to the API client's company. Pick another from the list, or give its URN.

### How it behaves

- **Updates keep what you don't change.** Baack stores a record as an update sends it and clears what's left out, so
  every update reads the record, applies your changes and sends it whole, as the official packages do. Task relations
  (blockers, associations) are added and removed against the lists as they are when the update is sent. Baack doesn't
  check versions on write yet, so a change saved by someone else between the read and the write can be lost.
- **Searches are asynchronous.** Get Many runs a [Baack search](https://www.baack.co/docs/reference/search), waits for its full result, follows its pages and then
  reads each record, four at a time (the API allows 10 requests a second). For a large company, set a limit.
- **Retries.** A rate-limited request (429) is sent again after `Retry-After`. Reads are also retried after a server
  error, timeout or network failure. Other writes are never retried, as Baack may have acted on them. Use n8n's
  **Retry On Fail** setting for more.
- **Dates** are sent as Baack takes them: UTC with no zone. A date with a zone is converted; one without (as n8n's date
  picker gives it) is read in the workflow's time zone. Dates Baack returns are UTC.
- **Money** is entered in major units (pounds, not pence) and sent in minor units, using the currency's decimal
  places (two for GBP, none for JPY).
- **Errors** carry [Baack's error](https://www.baack.co/docs/reference/common-types#error-title) fields: `apiCode`, `detail` and refused form fields. Baack also answers 404 when the API client lacks
  a permission, so a 404 may mean "not allowed".

### Notes per resource

- **Task:** **Act As Identity** attributes a change in the activity log (`identityForLogs`). It doesn't assign the task.
- **Lead > Convert to Deal** does what the CRM does. It creates an open deal carrying the lead's contact, company,
  target value and assignee, with the lead as its source and at the stage you choose. It then marks the lead
  qualified and converted. If the lead has no company, **Company Name** creates one and links it to both.
- **Deal > Set Outcome:** won or lost stamps the close date now. Reopening clears the close date and the lost reason.
- **Contact:** the identity's label is the person's initials. A label isn't stored securely, so the name goes in the
  person's name record. If any part of a new contact is refused (an invalid email, say), the identity is deleted
  again so nothing half-made is left.
- **Invoice:** Baack doesn't total an invoice's lines or payments, so set Subtotal, Tax and Total yourself. **Add
  Line** prices a line as the CRM does: quantity times unit price, less the discount, then tax on the net at the tax
  rate you give.
- **Content Entity > Get** returns, by default, the content as values by item name, each a list in sort order
  (`content.title[0]`). Turn **Simplify** off for the raw entity. Baack may answer with another language version, so
  check the `language` and `urn` it returns. An API token always reads the [published version](https://www.baack.co/docs/concepts/versions#drafts-and-the-live-version-heading), even when **Latest
  Draft** is asked for.
- **Content Entity > Set Item** finds an [item](https://www.baack.co/docs/concepts/content-entities#the-content-matrix-names-and-positions-heading) by type, name and sort order, creates it if it's missing and changes
  it if it differs. On a published entity, a new item is live at once, while a changed item is saved as a draft until
  the entity is published.
- **Message Thread:** there's no Create yet. Baack currently loses a new thread's group, so it can't be used.

## The Baack Trigger

Choose [what to watch](https://www.baack.co/docs/reference/webhooks#subjects) (tasks, leads, deals, invoices, entities, identities, items and so on) and which changes (created, updated, deleted).
Each delivery starts the workflow with:

```json
{
	"event": "UPDATE",
	"subject": "TASK",
	"urn": "…",
	"owner": "…",
	"timestamp": "2026-11-09T14:02:00",
	"triggerUrn": "…",
	"subscriptionUrn": "…",
	"idempotencyKey": "…",
	"attempt": 0,
	"record": { "…": "the task as it is now" }
}
```

Deliveries carry only the changed record's URN, so **Read Changed Record** (on by default) reads it with the Baack
API credential. If it can't be read, `record` is null and `recordError` says why. The trigger doesn't fail the
delivery, because Baack ends a subscription whose delivery fails for good.

### Subscription modes

- **Create It Automatically** (default). On activation, the trigger subscribes once per kind of record you watch,
  each with its own random secret and HMAC-SHA256 signatures, for 89 days (Baack allows up to 90). It renews a
  subscription with less than 30 days left whenever the workflow is activated or a delivery arrives, and it
  unsubscribes on deactivation. Only clients scoped to `webhook.baack.co` can subscribe: set **Options > Webhook API
  Client URN**, or use a credential whose own client has that scope.
- **Use an Existing Subscription.** Make the [subscription](https://www.baack.co/docs/reference/webhooksubscription) in Baack (see
  [Getting started with webhooks](https://www.baack.co/docs/guides/webhooks-getting-started)), point it at the trigger's production URL, and put
  its secret in the Baack API credential's **Webhook Subscription Secret**. Renewing it is up to you.

Every [delivery's signature](https://www.baack.co/docs/guides/webhooks-getting-started#checking-the-signature) is checked: an HMAC-SHA256 of the body, `Last-Modified` and `Idempotency-Key`. A delivery
that fails the check is answered 401 and starts nothing. Retries of one delivery share its `idempotencyKey`, so
deduplicate on it if a step must run only once.

### Limits

- **CRM triggers haven't been tried against a live Baack server yet.** Leads, deals and invoices follow Baack's
  [documented webhook subjects](https://www.baack.co/docs/reference/webhooks#subjects). If Baack refuses one, use a Schedule Trigger with Get Many
  instead.
- **An invoice's lines and payments are separate records.** Watch **Invoice Line** or **Invoice Payment** as well as
  **Invoice** to start on those changes.
- **A workflow left active with no deliveries for about 60 days** is only renewed when n8n restarts or the workflow is
  reactivated. Watch **Webhook Subscription** as well to learn when a subscription is cancelled or expires.
- **The token that may create subscriptions isn't documented yet.** If **Create It Automatically** is refused, use an
  existing subscription.

## Development

```sh
npm install
npm run dev      # n8n with these nodes, rebuilt on change
npm run lint     # n8n's community node rules
npm test         # builds, then runs the tests in test/
```

### Running the nodes locally

`npm run dev` runs `n8n-node dev`. That command builds the nodes, starts n8n in a container with the nodes loaded,
and rebuilds them and reloads n8n whenever a file changes. It needs [Docker](https://docs.docker.com/get-docker/) or
Podman. To run n8n without a container, see [Using your own n8n](#using-your-own-n8n). For more detail, see n8n's
[Run your node locally](https://docs.n8n.io/connect/create-nodes/test-your-node/run-your-node-locally).

1. Run `npm run dev` from the project root.
2. Open <http://localhost:5678> and sign in. The first time, you create a local owner account.
3. Open a workflow and search the nodes panel for **Baack**. Search by the node name, not the package name.
4. Add a **Baack API** credential (see [Credentials](#credentials)). To keep test data out of production, point
   **API URL** at a local or staging Baack server. Inside the container, `localhost` is the container itself, not
   your machine.
5. Press `Ctrl+C` to stop n8n.

The container uses `docker.n8n.io/n8nio/n8n:latest`. To test against a particular n8n version, pin it with
`npm run dev -- --n8n-image docker.n8n.io/n8nio/n8n:VERSION`.

#### Using your own n8n

Start n8n with `N8N_DEV_RELOAD=true` so it picks up rebuilds, and with `N8N_USER_FOLDER` set to a folder for it. Then
point the dev command at that folder. The nodes are linked into its `.n8n/custom`:

```sh
N8N_DEV_RELOAD=true N8N_USER_FOLDER=~/.n8n-dev n8n start
npm run dev -- --external-n8n --custom-user-folder ~/.n8n-dev    # in a second terminal
```

Recent npm versions (npm 12, for one) block install scripts by default, so a plain `npx n8n` crashes with "SQLite package has not
been found installed". Install n8n in a folder of its own and allow its native modules to build:

```sh
mkdir ~/n8n-runtime && cd ~/n8n-runtime && npm init -y && npm install n8n
npm install-scripts approve sqlite3 isolated-vm && npm rebuild sqlite3 isolated-vm
```

Then start it with `~/n8n-runtime/node_modules/.bin/n8n start` in place of `n8n start`. Don't add `sqlite3` to this
package to fix it: n8n's lint rejects runtime dependencies.

To debug, run the **Attach to running n8n** configuration in `.vscode/launch.json` and pick the n8n process.

**Testing the trigger.** Baack has to reach n8n's webhook URL, and `localhost:5678` isn't reachable from Baack. You
have two options. You can expose n8n through a tunnel and start your own n8n with `WEBHOOK_URL` set to the tunnel's
public address. Or, when your Baack server also runs locally, use the default URL as it is. **Create It
Automatically** also needs a client scoped to `webhook.baack.co` (see [Subscription modes](#subscription-modes)).

### Tests

The tests run against fake Baack and n8n contexts. They cover webhook signatures (cross-checked with the official
client's `verifyWebhook`), retries, search polling, the subscription lifecycle and each resource's requests.

Releases are published to npm with provenance by `.github/workflows/publish.yml` when a version tag is pushed
(`npm run release`).
