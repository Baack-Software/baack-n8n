# Changelog

## 0.1.0-preview.1

First preview: a pre-release proof of concept that has not been fully tested. Operations, parameters and output may
change before 0.1.0.

- **Baack** node: tasks (with comments and activity), projects, leads (with conversion to a deal), deals (with
  outcomes), contacts, companies, invoices (with lines and payments), content entities (get, create, publish, set an
  item), message threads and posts, workflows and search.
- **Baack Trigger**: starts workflows from Baack webhooks (tasks, leads, deals, invoices, content and more), verifying each delivery's signature. It subscribes, renews
  and unsubscribes itself, or uses a subscription made in Baack.
- **Baack API** credential, which also holds the secret of a subscription made in Baack for the trigger.
