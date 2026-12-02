# Claude for Zen

Lets Claude Code control Zen (or any Firefox-based browser), much like Claude in Chrome.

```
Claude Code ──stdio/MCP──▶ server/index.js ──ws://127.0.0.1:8765──▶ extension (background.js)
                                                                        │ tabs / captureVisibleTab / webRequest
                                                                        ▼
                                                                    content.js (DOM tree, refs, input synthesis)
```

- The first MCP server process binds the WebSocket hub. Servers for additional Claude sessions connect to it as
  peers and have their requests relayed, and a peer takes over the port if the hub exits.
- The hub only accepts the extension from a `moz-extension://` origin. Browsers always send an Origin header, so web
  pages can't pretend to be the extension or a peer.
- If several browsers run the extension, the first one to connect is used; the others wait (popup shows "another
  browser is connected").

## Multiple Claude sessions

By default every session shares the window you last focused: calls without `tabId` go to its active tab, and
screenshots and trusted input switch tabs there. That's fine for one session, or for sessions that only read pages.

Sessions are told to work in a **window of their own** unless you point them at a page you have open, mark
something, or ask them to use your window. They do that by calling the `session_window` tool. `ZEN_CLAUDE_WINDOW=1`
makes every call from the start use the session's window, and `ZEN_CLAUDE_WINDOW=0` drops the advice, so sessions
only open a window when asked to:

```sh
claude mcp add --scope user zen-browser-own -e ZEN_CLAUDE_WINDOW=1 -- node "$PWD/server/index.js"
```

Its `tabs_context`, `tabs_create` and calls without `tabId` then use that window, so it can switch tabs, take
screenshots and send trusted input while you keep working in your own window. It works while the window is behind
others, since Firefox only draws a window's active tab, not the frontmost window. It needs to be open, not
minimized. `session_window` with `close: true` closes it and goes back to sharing.

- The window is named after its session: the conversation's title when Claude Code runs in a Rex
  pane, the folder otherwise, or a name the session passes to `session_window`. The name shows in a label at the
  top of the window's sidebar, in its title (Window menu, Cmd-\`, Mission Control) and in the extension's popup.
- Clicking the label, or *Show terminal* in the popup, brings Rex forward with that session's pane focused.
- In Zen the window is opened *unsynced* (like *New Unsynced Window*). Synced windows mirror each other's tabs and
  move a tab's page into whichever window selects it, so they can't be driven independently. Without the experiment
  the extension falls back to `windows.create`, which gives a synced window in Zen.
- The new window opens behind yours when Zen is frontmost.
- Trusted input and screenshots from all sessions run one at a time, so sessions can't activate tabs under each
  other or interleave events.
- Input into a session window makes it Gecko's active window; afterwards focus is handed back to the window that had
  it, so keys you type in your window stay there.
- Links you open from other apps (Slack, a terminal) never land in a session's window. Zen has no main window: it
  hands such a link to the window that was active last, which is often a session's. A session's window passes it on
  to the window you last used that isn't one, or to a new window if you have none open. This needs the experiment,
  and a window stays a session's until it is closed.

### Agent Zen

On macOS, sessions' own windows open in **agent Zen**: a second Zen, with a profile of its own, that the hub starts
in the background the first time a session calls `session_window`, or the next time after you quit it. It runs as
**Zen Agents**, a copy of Zen with its own bundle id and an orange icon, so macOS treats it as a separate app: Cmd-\` in
your Zen only cycles through your windows, links from other apps go to your Zen, and its Dock icon carries a badge
with the number of agents' windows open. Its first window goes to the first session; later ones open unsynced beside
it.

- Each session works in one Zen at a time. With a window of its own it's in agent Zen, where tab IDs and
  `tabs_context` are agent Zen's; your tabs are out of its reach until `session_window` with `close: true`, which
  puts it back in your Zen. Marks (`get_marked_areas`, `resolve_marks`) always come from your Zen.
- The profile is `~/Library/Application Support/zen/Profiles/claude-agents` (`ZEN_CLAUDE_AGENT_PROFILE` to move it).
  It isn't signed in anywhere you are. Sessions are told to ask you to sign in there when a site needs it, rather
  than use your window; the login is kept for later sessions.
- The first start builds the extension from this checkout into the profile; after that it updates itself like
  yours.
- `Zen Agents.app` lives in `~/Library/Application Support/zen-claude/` (`ZEN_CLAUDE_AGENTS_APP` to move it). It's a
  copy-on-write clone of `/Applications/Zen.app` (`ZEN_CLAUDE_ZEN_APP`), so it takes no room, signed again ad hoc as
  the changed icon and bundle id break Zen's signature. Its updater is off: when Zen updates, the next start of agent
  Zen makes a new copy. If making it fails, agent Zen runs as Zen itself, which works the same with Zen's icon.
- Zen Agents claims `zen-agents://` links. The zen-window mod links to an agent's window as
  `zen-agents://session/<id>`, so macOS hands it straight to agent Zen, which brings that session's window forward,
  without your Zen coming forward first. Started by such a link, Zen Agents opens agent Zen's profile.
- A session keeps its window across a restart or resume of its conversation: it's known by Claude Code's session id,
  and whether it has a window of its own is kept in `$TMPDIR/zen-claude-sessions/`.
- Closing a session closes its window, 15 seconds after its MCP server goes away, so a restart or a resume straight
  after quitting finds the window still there. A session resumed later gets a new window on its first call.
- `ZEN_CLAUDE_AGENT_ZEN=0` keeps sessions' windows in your Zen, as before. So does agent Zen failing to start, which
  the hub logs.
- `node test/agent-zen.mjs` checks it end to end, with its own hub on port 8799 and a throwaway profile, so it leaves
  your Zen and running sessions alone.

## Browser agent (⌘J)

⌘J on any page opens a Claude Code agent for that tab, in a Zen split beside it, with an empty prompt. The agent is
told it's a browser agent and which tab it's for, and looks at the page with this extension's tools on that tab. ⌘J
again puts the terminal away; the agent keeps running, so the next ⌘J on the tab brings back the same one.

```
extension/agent.js ──⌘J──▶ agent/terminal.html (xterm.js) ──native messaging──▶ agent/host.js ──Unix socket──▶ Rex
```

- The agent runs in [Rex](https://superlogical.com), as a window of a Rex session called `browser`, so it survives
  closing the terminal or the browser. It starts in `~/Library/Application Support/zen-claude/browser-agent`.
- `agent/host.js` is a native messaging host: Zen starts it for each open terminal. It starts the agent with the
  `rex` CLI and bridges the terminal over Rex's client protocol (`GET /llms.txt` on Rex's socket documents it).
- Zen keeps ⌘J for Downloads, so the extension clears that shortcut the way `about:keyboard` does; reset it there to
  get Downloads back.

Install the host once, and again after moving the repo or changing Node:

```sh
npm run agent:install
```

## Sessions on another machine

Claude sessions on another machine, such as a VPS you SSH into, can use the browser through an SSH tunnel. Run this
on the browser's machine for as long as they need it:

```sh
scripts/remote-tunnel.sh ludde@rex
```

On the other machine, check out this repo, run `npm install`, and add the server with the socket the tunnel makes:

```sh
claude mcp add --scope user zen-browser -e ZEN_CLAUDE_HUB_SOCKET="$HOME/.zen-claude/hub.sock" -- node "$PWD/server/index.js"
```

- The tunnel forwards the hub's port to a Unix socket in `~/.zen-claude/` (mode 700) on the other machine, not to a
  port there. A forwarded TCP port would let every account on that machine drive the browser; the socket only lets
  yours. Anything running as you there still can, so stop the tunnel when you're done.
- The traffic goes over SSH, and over Tailscale too when the host is a tailnet address.
- A Claude session using zen-browser has to be running on the browser's machine, since that's what runs the hub.
- Servers with `ZEN_CLAUDE_HUB_SOCKET` only join the hub as peers. They never take the port over, however new their
  code, and they don't update the extension.

## Setup

```sh
npm install
claude mcp add --scope user zen-browser -- node "$PWD/server/index.js"
```

### Load the extension in Zen

Trusted (browser-level) input uses a privileged WebExtension Experiment. Zen permits these; official Firefox does not.
In `about:config` set:

| Pref | Value | Why |
| --- | --- | --- |
| `extensions.experiments.enabled` | `true` | allow the `trustedInput` experiment |
| `xpinstall.signatures.required` | `false` | allow the unsigned, permanent install (not needed for temporary loading) |

Then either:

- **Permanent:** `npm run ext:build` and open `dist/claude-for-zen.xpi` in Zen (or *about:addons → ⚙ → Install
  Add-on From File…*).
- **Until restart:** `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on…* → `extension/manifest.json`.
  (Without the experiments pref, Zen refuses to load it temporarily.)

### Updates

A permanent install keeps itself at the version on `main`. A new Claude session's first call compares the
extension's build with the server's checkout; when the checkout is on `main` with `extension/` committed and differs,
the server builds a package (into `$TMPDIR/zen-claude-builds/`) and the extension installs it through the experiment
and reloads, which takes a second or two. Sessions keep their windows across the reload; marks and highlights on pages
are lost. Sessions already running aren't affected until a new one starts. Pull `main` in the checkout the MCP server
runs from to pick up changes.

`ZEN_CLAUDE_AUTO_UPDATE=0` turns this off, and `ZEN_CLAUDE_AUTO_UPDATE=<branch>` follows another branch. Temporary
loads aren't updated, and an extension that can't update itself (official Firefox, or versions before 0.1.7) gets a
note in the session asking for `npm run ext:build` and a reinstall.

**Official Firefox:** use `dist/claude-for-firefox.zip` (experiment stripped; page-level input only). Firefox release
only installs signed add-ons, so sign it as unlisted:
`npx web-ext sign --source-dir <unzipped dir> --channel unlisted --api-key … --api-secret …`.

**Dev:** `npm run ext:run` launches Zen with a throwaway profile, the prefs above and the extension loaded.

The toolbar icon shows the state: no badge = connected, `!` = waiting for the MCP server, `…` = another browser
holds the connection, `off` = disabled. The popup has on/off switches for control and trusted input, the port, and a
log of recent tool calls.

## Tools

| Tool | What it does |
| --- | --- |
| `session_window` | Give this session its own (unsynced) window, or close it |
| `tabs_context` | Windows (state, size) and their tabs |
| `tabs_create` / `tabs_close` / `tabs_activate` | Tab management |
| `navigate` | Load a URL (or `back` / `forward`) and wait for load |
| `computer` | `screenshot`, `zoom`, clicks, `hover`, `left_click_drag`, `type`, `key`, `scroll`, `scroll_to`, `wait` |
| `read_page` | Accessibility-style tree with `ref_N` handles (`interactive` or `all`) |
| `find` | Elements matching a text description, with refs and positions |
| `form_input` | Set inputs, selects, checkboxes by ref |
| `get_page_text` | Readable text of the page |
| `javascript_tool` | Run JS in the page (content-script context; `window.wrappedJSObject` for page globals) |
| `read_console_messages` | Captured console output and uncaught errors |
| `read_network_requests` | Requests since the last top-level navigation |
| `get_marked_areas` | What you marked on the page: elements (with refs) or boxed areas, your notes, and crops of boxes |
| `resolve_marks` | Tick marks off (or remove them) as Claude deals with them |
| `highlight` | Draw labelled boxes around refs or regions to point something out to you |
| `resize_window` | Resize the window |

Screenshots are captured at one image pixel per CSS pixel, so screenshot coordinates can be passed straight to
`computer`.

## Pointing at things

**You → Claude:** press <kbd>Alt+Shift+A</kbd> (or *Mark something* in the popup), then either:

- **click an element.** The element under the pointer is outlined; <kbd>↑</kbd>/<kbd>↓</kbd> pick its parent or go
  back down. The mark follows the element as the page scrolls, reflows or re-renders it. Claude gets the element's
  ref, what it contains and where it sits, which is precise and costs few tokens.
- **drag a box** for things that aren't a single element (spacing, a gap, a region). Claude gets the elements and
  text inside it plus a cropped screenshot.

After each mark a note field opens on its label (Enter to save, Esc to skip); click the label later to edit it. Hold
<kbd>Shift</kbd> while clicking or dragging to mark several things in one go, and Esc to stop. A mark stays until you
remove it with its ×, the page navigates, or Claude clears it. Then say e.g. "fix the marked things":
`get_marked_areas` returns each open mark with its note, plus any text you've selected, and as Claude deals with
each one it calls `resolve_marks`, which turns it green with a check. Without a `tabId` both use the tab you marked
something in most recently, and the next tool result after you add a mark mentions it, so Claude notices even if
you don't say so. Change the shortcut in *about:addons → ⚙ → Manage Extension Shortcuts*.

**Claude → you:** `highlight` draws orange boxes with labels around elements (they follow the element as the page
scrolls or reflows) or screenshot regions. Each call replaces the previous highlights, and no items clears them.
They appear in Claude's screenshots too.

## Trusted input

With the experiment active, clicks, typing, keys, scrolling, hover and drags are dispatched by
`extension/experiments/trustedInput/parent.js` in the parent process. It uses Mozilla's own `EventUtils.js` (shipped
with the browser's remote agent) on the browser window at the tab's position. The events take the same route as real
OS input, so the page sees `isTrusted: true`, `navigator.userActivation` becomes active (pop-ups, clipboard, fullscreen
work), native text editing, selection and key bindings apply, and editors that ignore synthetic events work. It works
while Zen is in the background.

Caveats:

- The target tab is activated first, since input goes to what's visible.
- When another app is in front, Zen's window is made active *inside Gecko only* (via `focusmanager.testmode`, set just
  for the raise and then restored), so keys have somewhere to go without bringing Zen to the front.
- Gecko drops input until a tab's content process reports it's ready (after loads and process-switching
  navigations). Before the first trusted input in each document, the extension probes with mousemoves until one
  arrives.
- Native `<select>` dropdowns and the browser context menu are browser UI that screenshots can't show. If a click opens
  one it is closed again and reported; use `form_input` for `<select>`.
- `cmd/ctrl+Q` and `cmd/ctrl+W` are refused. Other browser shortcuts (e.g. `cmd+T`) do take effect, like for a user.
- It relies on Gecko internals (`EventUtils.js`, `window.synthesizeMouseEvent`) that can change between Zen updates.
  If it breaks, untick *Trusted input* in the popup to fall back to page-level events.
- The experiment runs with full browser privileges; the WebSocket only listens on 127.0.0.1 and only accepts the
  extension's own origin.

Without the experiment (official Firefox, or the popup toggle off), input is synthesized by the content script:
`isTrusted` is false, gestures that need user activation are blocked, and a few sites ignore the events. In both modes,
cross-origin iframes are opaque to `read_page`/`find`, and privileged pages (`about:*`, addons.mozilla.org) are
off-limits.

## Testing

`scripts/test-instance.sh` launches Zen with a throwaway profile and a copy of the extension on port 8766, so it
doesn't collide with your real browser (which holds 8765). Point test clients at it with `ZEN_CLAUDE_PORT=8766`:

```sh
(cd test && python3 -m http.server 8931 &)
scripts/test-instance.sh &
ZEN_CLAUDE_PORT=8766 node test/smoke.js '[["navigate",{"url":"http://localhost:8931/page.html"}],["read_page",{}]]'
ZEN_CLAUDE_PORT=8766 node test/diag.mjs '[{"action":"left_click","coordinate":[170,115]},{"action":"type","text":"abc"}]'
```

Stopping `web-ext` can leave the Zen it launched running. Leftover instances compete for port 8766 with old
extension code, so check `pgrep -fl firefox-profile` between runs.

`test/external-link.mjs` checks that links from other apps stay out of session windows. It hands the browser a link
through the debugger, so start the instance with chrome debugging:

```sh
scripts/test-instance.sh --pref devtools.chrome.enabled=true --pref devtools.debugger.prompt-connection=false &
node test/external-link.mjs
```

`test/smoke.js` runs a list of tool calls. `test/diag.mjs` opens a fresh tab of the test page, runs `computer` actions,
and prints which events reached the page (with `isTrusted`), then closes the tab.
