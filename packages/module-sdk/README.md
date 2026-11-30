# `@agencyos/module-sdk`

The name rules modules import the AgencyOS module SDK by:

```ts
import { ApiError, defineModule } from "@agencyos/module-sdk";
import type { GenericTable } from "@agencyos/module-sdk";
```

In this repository the package only forwards to the server's SDK (`apps/server/src/sdk/`): its
types from the source, its code from the server's build (`apps/server/dist/sdk/`). A server run
with `tsx` maps the name to the source instead (`paths` in `apps/server/tsconfig.json`). Either
way a module gets the SDK of the server that loads it. The package is private until the SDK is
published on its own (plan phase 5); modules written against this name keep working then.

The forwarding files are under the [MIT License](LICENSE). What they forward to, the server's SDK
folder, is still part of the server and under its licence until phase 5 publishes it separately.
