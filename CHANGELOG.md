# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## [0.9.1] - 2026-12-29

### Fixed

- Ask before writing diagram files in interactive sessions. Declining keeps the preview.
- Render circular arrows and actors in sequence diagrams. Show the error text when rendering fails.
- Show a copyable PNG URL in Pi and OMP. Click it where the host supports mouse input,
  or press `o` in the Ctrl+O preview to open the local image.

## [0.9.0] - 2026-12-29

### Changed

- Pi and Oh My Pi show a PNG link beside Unicode diagrams. Press `Ctrl+O` to preview the latest PNG.
- Pi clients receive PNGs alongside Unicode outside the TUI. Pi keeps the image in raw history and excludes it from subsequent model requests ([#14](https://github.com/mcuste/pi-diagram/issues/14)).
  Oh My Pi RPC and JSON clients still receive text only. PNG delivery requires [OMP #24849](https://github.com/can1357/oh-my-pi/issues/24849).
- Wide diagrams appear in stacked sections when they cannot fit in one terminal row.

### Fixed

- Restore SVG and PNG output with D2 versions that embed WOFF2 fonts or reuse sketch paths.
- Restore missing node and edge labels in PNG previews and saved PNGs.
- Fix a rounding error that prevented some tall diagrams from producing a PNG.

## [0.8.0] - 2026-11-30

### Added

- Use the current terminal pane width to guide diagram layout in Pi and Oh My Pi.

## [0.7.0] - 2026-11-30

### Fixed

- Oh My Pi 19 loads the diagram tool again. Its TUI API changed, so the extension now shows
  Unicode and prints the full PNG file URL instead of displaying the PNG inline.
- OMP offers `diagram` as a direct tool call so its header does not echo the D2 command.
- In OMP 19, `Ctrl+O` shows or hides the latest diagram's D2 source without taking focus from the editor.

### Changed

- In Pi's default view, `Ctrl+O` now switches between the Unicode diagram and its D2 definition
  instead of zooming the PNG. Both views show the full PNG file URL when available. The URL is
  clickable in terminals that support hyperlinks and copyable elsewhere. Explicit image requests
  still support inline preview and zoom.

## [0.6.3] - 2026-09-22

### Fixed

- Shape names written with capital letters, such as `shape: Rectangle`, are no longer refused.
- Labels with a line break, such as `\n` in a quoted label, now render as SVG and PNG instead
  of falling back to Unicode-only output.

## [0.6.2] - 2026-09-07

### Fixed

- Resuming a session that contains a diagram no longer stops Pi 0.85 and later. Every display
  component now clears its cached lines when the host asks it to.

## [0.6.1] - 2026-09-04

### Fixed

- A Unicode diagram wider than the terminal no longer stops Pi. Each rendered line is cut to the
  terminal width, with the host's own truncation function when it is available.

## [0.6.0] - 2026-09-03

### Changed

- The repository is now a pnpm workspace with four packages: core, d2, display, and the
  `@mcuste/pi-diagram` extension. Only the extension is published. esbuild bundles the other
  three into `dist/extension.js`, which is now the file both hosts load and the package's only
  export. The `src` directory is no longer part of the published package.
- `pnpm install` now builds the bundle, so a checkout installed from a local path or git works
  without a separate build step.

## [0.5.1] - 2026-08-26

### Added

- Package metadata now points the Pi and Oh My Pi galleries at a demo video and a preview
  image.

## [0.5.0] - 2026-08-24

### Changed

- Oh My Pi now keeps Unicode diagrams in chronological tool results and opens the latest PNG in a
  viewport-fitted fullscreen overlay.

### Fixed

- Closing an Oh My Pi PNG overlay no longer clears unrelated terminal images.
- Documentation now describes automatic Unicode and PNG preparation plus the separate Pi and Oh My
  Pi display paths.

## [0.4.2] - 2026-08-23

### Changed

- Reframed the project around agents leading with token-efficient D2 diagrams when visual
  explanations are clearer than prose.

## [0.4.1] - 2026-08-23

### Added

- Added a recorded local-checkout demo with architecture, request-flow, and module-dependency
  diagrams.

### Fixed

- Height-limited PNGs now use height-based raster sizing, which avoids false dimension failures
  from aspect-ratio rounding.

## [0.4.0] - 2026-08-23

### Changed

- Every diagram now prepares Unicode, SVG, and PNG. The collapsed row shows Unicode, and `Ctrl+O`
  replaces it with a terminal-width PNG where inline images are supported.
- Unsupported terminals report the image limitation only after the user presses `Ctrl+O`.
- Saved documentation continues to use SVG by default. Per-call `render` and `formats` overrides
  remain available.

### Removed

- Removed render flags, environment variables, and project or global preference files.

## [0.3.0] - 2026-08-22

### Added

- `Ctrl+O` now toggles inline diagrams between a compact preview and a terminal-width zoom view.

### Changed

- Diagram type selection now follows what the reader needs to understand. The injected guidance
  and tool description are editable Markdown files.

### Fixed

- Render configuration now applies when added during a running session. A Bun-based Pi executable
  also reads `.pi/pi-diagram.json` instead of mistaking itself for OMP.
- Inline PNGs now use the host TUI when Pi starts through an executable symlink. OMP tool
  arguments also no longer disable images by being mistaken for Pi's row context.
- Unicode is now the only text rendering. The public `ascii` mode and automatic ASCII retry were
  removed.
- Terminal rendering defaults to Unicode. Users can opt in to images with
  `--diagram-render image` or `PI_DIAGRAM_RENDER=image`.
- An image preference falls back to Unicode when image display is disabled or unavailable, and
  reports that fallback on every affected diagram.
- Render preferences can be stored globally in each host's agent directory or per project in
  `.pi/pi-diagram.json` and `.omp/pi-diagram.json`. Flags and environment variables override
  persistent configuration.
- SVG output now passes structural XML and CSS policy checks before it is rasterized or saved.
- Artifact writes now stage and validate the complete bundle before replacing repository files.
- Cancellation now stops pending repository writes. Raster and embedded-font sizes are bounded before
  allocation.
- Diagram requests, cache entries, configuration precedence, and terminal-bound text now use
  stricter parsing.

## [0.2.1] - 2026-08-22

### Fixed

- Detect image support at startup so the first diagram can render as an image.

## [0.2.0] - 2026-08-22

### Added

- The extension now adds a short block to the host system prompt, so the model draws by itself
  when a diagram explains something better than prose. The block says when to draw, when not to,
  and which diagram fits which question. It is appended to whatever the host built, and is left
  out when the `diagram` tool is not active.
- The diagram in the transcript is a link to its image file. Clicking the title, or the file name
  under an untitled diagram, opens the picture in the image viewer of the machine, where it can be
  zoomed and panned. The inline row stays bounded, so a dense diagram can still be read in full.
  The link is only emitted where the terminal supports OSC 8 hyperlinks.

## [0.1.1] - 2026-08-21

### Fixed

- The terminal library is now loaded from the host, not from this package. Both sides have to be
  the same copy, because the library keeps image placement state in module scope. A local checkout
  used its own copy, so an inline image could reserve its rows and draw nothing.
- Inline images are bounded to 30 rows. Without a height the library reserves a square, about 40
  rows, drawn or not.

### Added

- The drawn image is cached beside what D2 wrote. The key is the SVG, the installed resvg
  version, and the scale and bounds the image was drawn to, so no picture survives an upgrade
  or a policy change. Drawing a large diagram again takes 18ms instead of 83ms.
- A saved `.d2` is formatted with `d2 fmt` before it is written. If D2 will not format it, the
  source is saved as the model wrote it.
- The row shown while a diagram renders names the title, the profile, and the save directory,
  instead of the D2 source.
- In a terminal the diagram is drawn by this extension, so the model reads one summary line
  instead of its own picture. Print, RPC, and JSON modes still get the text: there the result is
  all the user sees.
- The expanded result row adds the render mode, the profile, the D2 version, the file paths,
  diagnostics, and the D2 source.
- A render cache. The key is the source, the binary, the D2 version, and the arguments D2 was
  given, which carry the profile, so a theme or spacing change cannot serve an old picture. The
  store lives outside the repository, holds 64 MB for a week, and drops the least recently used
  entries first. Drawing the same diagram again takes 60ms instead of 642ms, and works in a later
  session. One call also validates its source once rather than once per representation.
- Three more profiles. `tree` draws a hierarchy with dagre, which fans children out under their
  parent. `c4` is architecture spacing under D2's C4 palette. `dependency` is the tightest
  spacing, for a graph with more nodes than usual, and raises the node budget to about 25.
- `explain`, the default profile, is now drawn by hand: an answer in a conversation is a rough
  model, and a crisp diagram claims more precision than it has. Every other profile stays crisp.
- `profile` now decides how a diagram looks: `explain` is compact, `architecture` leaves room
  between rows, `data` stays tight because tables are tall already, and `docs` uses a grey theme
  that prints in greyscale. Every profile also sets a dark theme, so a saved SVG adapts to dark
  mode. The policy reaches D2 as CLI flags, which win over anything the source sets, so the saved
  `.d2` stays the source the model wrote. Text output is unchanged: D2 draws it in character
  cells.
- `formats` produces `.d2`, `.svg`, or `.txt` files and returns their paths. They are written to a
  private per-process temporary directory, not the repository, because most diagrams explain
  something in passing and should leave nothing behind.
- `save: { dir }` copies those files into the repository. `dir` is required: no directory
  convention holds across repositories, so the destination is named rather than assumed. The
  approval tier is `write` only for this case, and the prompt lists the exact files.
- Artifact path safety: relative paths only, no `..`, and the resolved directory is checked with
  `realpath` before any directory is created, so a symlinked `docs` cannot redirect a write out of
  the workspace. File names are slugified and bounded, existing non-regular files are never
  overwritten, and each file is written through a temporary name and a rename. The temp store is
  capped so a long session cannot fill it.
- Saved SVG is checked first: `<script>`, `<foreignObject>`, `<image>`, `<iframe>`, `<use>`, and
  remote `href` values are refused.
- Inline images, chosen by what the terminal actually supports. `auto` shows the drawn diagram
  where an image protocol is available and box drawing everywhere else; text is always prepared as
  the fallback, because the decision only settles when the result reaches the screen. A terminal
  with no image protocol is never sent one, and no SVG is rendered for it. The PNG lives in the
  temp store and is read back at display time, so its bytes never enter the model's context.
- PNG is drawn locally from the SVG rather than by D2, which exports it through a headless browser
  it downloads on first use. Labels use the fonts D2 embedded in the SVG, so the picture matches
  the boxes D2 measured; characters those fonts do not cover fall back to the machine's fonts and
  say so, rather than coming out as empty boxes.
- `formats` accepts `png` for places where SVG support is weak.
- A diagram that produces files but cannot be drawn as text now shows its source and keeps the
  SVG, rather than failing the whole call because the beta text renderer choked.
- One `diagram` tool that renders D2 source into the transcript as Unicode box drawing, plain
  7-bit ASCII, or the D2 source itself. Containers, sequence diagrams, SQL tables, class shapes,
  and state flows all render.
- A safe-subset check that refuses `@` imports, `icon`, `link`, `shape: image`, `|...|` block
  labels, and renderer configuration before D2 is started. A relative import reads a file off
  disk and draws its contents, so this closes a live file-read channel rather than a theoretical
  one. Refusals carry a code, a line, a column, and what to do instead.
- Isolated rendering: no shell, no model-written string in the argument list, a private temporary
  directory holding only the source, an environment of just `PATH`, a time limit, an output
  limit, and cancellation through the host's abort signal.
- Checks on renderer output before it is displayed: not blank, plain ASCII really is 7-bit,
  Unicode output contains box drawing, and nothing but newlines can control the terminal.
- A retry in plain ASCII when Unicode output fails, then an explanation. D2's text renderer is
  beta, and a diagram it cannot draw is never replaced with a different one.
- Project tooling: TypeScript build, Biome, Knip, publint, dependency audit, CI with a pinned D2,
  and the tag-triggered release workflow.
- Safety model at `docs/safety.md`.
- Oh My Pi marketplace catalog at `.omp-plugin/marketplace.json`.
