# D&D editor startup regression check

Build the production Web bundle and a trusted DND ZIP first. From the platform root with the repository toolchain, Python Playwright + Chromium, and a local test MongoDB:

```powershell
$env:TEST_MONGODB_URI='mongodb://127.0.0.1:27017'
$env:AGENCY_DND_ROOT='D:/path/to/AgencyOS-DND'
# Optional: exercise a real upgrade instead of a fresh install.
$env:AGENCY_DND_PREVIOUS='D:/path/to/previous/dnd5e.zip'
node --import tsx scripts/verify-card-perf.mjs recovery
node --import tsx scripts/verify-card-perf.mjs verify
```

The harness installs **executable** SDK packages. Only use reviewed local builds. It boots the API against a random `test_card_perf_` database, binds loopback ports 5376/5377, runs the built Web client with independent browser contexts, and drops only its own database at teardown. Do not point it at a live deployment. The local TCP gate shares 10 decimal Mbit/s downstream across all sockets; it is not a WAN latency, packet loss, proxy, or mobile device model.

- `baseline`: three 2024 cold/warm pairs without thresholds. Run on the reference checkout with the same harness and old ZIP; omit `AGENCY_DND_PREVIOUS`.
- `probe`: one 2024 pair plus reload, second sheet and switching. For diagnosis only.
- `verify`: five 2024 and two 2014 pairs, then three groups of five cold 2024 seats. A pause between login batches respects the real API rate limit. It is outside the measurements. Do not run other workloads during timing.
- `recovery`: edit and save both editions, reload, change accounts in the same profile, interrupt one core download and retry.

Timing begins at the Edit click. The harness requires the right active character, editable name, hit-testable tab, actual mouse input and the visible features grid. Switching inside an open book is a separate measurement. `reload` times the next Edit click after reloading the paper sheet, not the reload itself. Cold/warm/switch median budgets per edition: 4000/800/300 ms. Each concurrent seat must finish within 8000 ms. Report outliers separately.

The JSON in `.runtime/card-perf/` is overwritten per mode. Archive it before rerunning. Resource Timing transfer sizes include completed resource entries observed by the first interaction, not pending transfers, future idle work, exact header sizes or all traffic on the wire. Asset times and stage events are relative to the frame navigation; ready/reply/visible/ms are relative to the host click. A 304 can be reported as 300 bytes. Record browser version, ZIP hashes, host commits and whether the server-side compression cache was already populated.
