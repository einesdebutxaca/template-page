# This tool is a page

Start with https://einesdebutxaca.cat/agents.md (if you only get a summary of it, read
https://raw.githubusercontent.com/einesdebutxaca/website/main/agents.md): what an eina de butxaca is,
its files and rules, the tool API, and how to check and publish it. This
file says how this kind of tool is built.

A simple website: plain HTML and CSS, with JavaScript only where it helps.
It usually has no `topics/` folder at all, because it shares no data.

It is also where a small tool that shares data starts when it should carry
no libraries: add `topics/` and talk to the app from `app.js`, as the guide
says, and keep the screen made for a phone, light and dark
(`prefers-color-scheme`).

- **No `alert()`, `prompt()` or `confirm()`.** Tools run sandboxed, where
  they do nothing: ask with a `<dialog>`.
- `fetch` reaches the tool's own files, such as `manifest.json`, and nothing
  else.
