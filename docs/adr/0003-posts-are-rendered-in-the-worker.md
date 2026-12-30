# A post saved over MCP is rendered in the Worker

Until now a post's HTML and share image were made only on the owner's computer, and the Worker just served them. An edit made from a phone has no such computer, so the Worker now makes both when it saves, with the same code the import scripts use. Readers still get stored HTML; nothing is rendered when a page is read. The price is a larger Worker, with Shiki, Satori and resvg in it.

## Considered options

- **Keep rendering on the computer.** A small Worker, but an edit from Claude would wait for a command to be run.
- **Render on every page view.** No stored HTML to keep in step, but readers would pay for it on every uncached page.
