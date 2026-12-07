# Conch: BUSY Bar app

The Bar side of Conch (`io.github.kitiyeung.conch`). What it is, setup, controls and the contract with the
OpenClaw plugin: [../README.md](../README.md).

    npm ci --ignore-scripts
    npm run typecheck
    npm run build                                   # dist/io.github.kitiyeung.conch.tgz
    npx busy-cli app install --addr <bar-or-emulator>
    npx busy-cli app run --addr <bar-or-emulator>

Layout: `src/main.ts` (input, timers, polling), `src/lib/views.ts` (both screens, pure), `src/lib/source.ts` (the
plugin's listener), `src/lib/demo.ts` (scripted demo), `src/lib/screen.ts` (sends only changed elements),
`shared/device.ts` (thin Bar API client, from Clawback; see `docs/adr/0001-thin-device-client.md`).
Follow the firmware rules in the repo's `bar-app/AGENTS.md`.
