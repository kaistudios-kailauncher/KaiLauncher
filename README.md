# KaiLauncher

KaiLauncher is a Windows desktop launcher for Minecraft: Java Edition, built with Electron.

## Features

- Sign in with a Microsoft account and launch Minecraft: Java Edition.
- Install and manage game versions and launcher profiles.
- Browse and manage Modrinth content, including modpack imports.
- View Minecraft skins in the launcher.

## Requirements

- Windows 10 or later (the current installer target is Windows x64).
- Node.js and npm for running or building from source.
- A valid Minecraft: Java Edition account to launch the game.

Minecraft is not included with KaiLauncher.

## Run from source

```powershell
npm install
npm start
```

## Build the Windows installer

```powershell
npm install
npm run build
```

The installer is written to `release/`, which is intentionally excluded from Git.

## Microsoft sign-in configuration

The Microsoft application client ID is configured in `src/auth/authConfig.js`. If you are building your own distribution, verify that the OAuth app registration is configured for a desktop/public client and that its account and redirect settings are appropriate. Do not put client secrets, access tokens, or other credentials in source control.

## Contributing

Issues and pull requests are welcome. Please include the Windows version, steps to reproduce, and relevant logs when reporting a bug. Do not attach account tokens, personal data, or full log files containing sensitive information.

## License

Project-owned KaiLauncher code is provided under the ISC License; see [LICENSE](LICENSE). Bundled libraries, icons, and other third-party materials may have separate licenses and are not relicensed by this notice. Check their terms and required attributions before redistributing them.

KaiLauncher is an independent project and is not affiliated with, endorsed by, or sponsored by Microsoft or Mojang Studios. Minecraft is a trademark of Mojang Synergies AB.
