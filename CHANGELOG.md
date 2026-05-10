# Changelog

All notable changes to the **CharRules** extension will be documented in this file.

## [0.1.2] - 2026-05-11

### Added
- **Subtle Editing Highlight**: Active rule being edited is now highlighted with a soft pastel yellow border and background.
- **Contextual Deletion**: The delete confirmation now displays exactly what is being deleted (domain name or rule pattern).
- **JetBrains Mono**: Integrated for all character previews to improve technical readability.
- **Project Maintenance**: Added `CHANGELOG.md` and `bump-version.sh` for professional versioning.

### Changed
- **Unified UI**: Reverted to Zinc & Lavender palette with a new 2px high-definition border system.
- **Compact Header**: Shortened to "CharRules" with a minimal "REVEAL & REPLACE" tagline.
- **Ghost Buttons**: Standardized all action buttons to a border-only style that fills on hover.

## [0.1.1] - 2026-05-11

### Fixed
- **Initial Load Consistency**: Implemented Mutation Buffering to apply rules immediately on page load without requiring a reload.
- **Duplicate Script ID Error**: Added a concurrency lock to background script registration.
- **Dynamic Input Support**: Added logic to detect and replace control characters inside `input` and `textarea` values.
- **Performance**: Switched to a single-pass `TreeWalker` and added a `WeakMap` selector cache.

## [0.1.0] - 2026-05-11

### Added
- Initial release with Domain Allowlist and Rule Engine.
- Support for Plain, Unicode, and Regex modes.
- MutationObserver for dynamic page support.
