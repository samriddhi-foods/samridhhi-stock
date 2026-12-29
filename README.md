# Samridhhi Stock interactive demo

This static preview uses the local application's interface, styles and business
rules, with SQLite running in browser memory through SQL.js. All starting
records come from the fictional seed. Changes reset on reload and are never
sent to the local application. Do not enter real business information.

## Preview locally

From this directory run

    python3 -m http.server 4174 --bind 127.0.0.1

Open http://127.0.0.1:4174/. A static HTTP server is required for WebAssembly.

The demo supports in-memory workflows, CSV setup and history imports,
and generated PDF downloads. Login, persistent storage, original document
storage and local OCR are available in the private Node.js application only.

## GitHub Pages

In the intended repository, open Settings, then Pages, and select Deploy from
a branch, pages-demo and /(root). GitHub assigns the URL based on the repository
and owner. No deployment is configured by this branch.

A public repository exposes all branches. To keep application source private
while sharing a public demo, publish only this branch to a separate repository
or verify the repository's Pages access controls first. Never publish business
data, SQLite files, credentials or real documents.

## Runtime licence

SQL.js is bundled under the MIT licence. See vendor/SQLJS-LICENSE.
