# 豆剧 iOS

Native SwiftUI shell that packages the existing mobile web UI and serves it through a `douju://` URL scheme. The scheme handler serves bundled assets locally and routes `/api/v1/*` calls to `LocalAPIStore`.

## Current local features

- Offline project list, detail, create, edit, and delete.
- Episode and character saves, plus scene, prop, and asset CRUD.
- Language, generation concurrency, and prompt override settings.
- JSON data persists under the app's Application Support directory. The first pass is intentionally a migration bridge; move to versioned SQLite before expanding to media-heavy workflows.
- API responses follow the Android `{ success, data/error, timestamp }` envelope. Unsupported routes return a structured `501` and log the method/path without request bodies.

Image/video generation, AI provider configuration, storyboard streaming, media import/export, and MP4 merging are not yet implemented in Swift.

## Build

The Xcode project is generated from `project.yml` using XcodeGen. `codemagic.yaml` builds an unsigned device `.app` and packages it as `DoujuIOS-unsigned.ipa` for the user's later self-signing tool. The iOS package still needs to be signed before a physical iPhone can install it.
