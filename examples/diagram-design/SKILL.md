---
name: diagram-design
description: Design self-contained HTML and inline SVG architecture diagrams with clear zones, orthogonal routing, consistent typography, and accessible labels. Use when asked to draw or generate diagrams.
---

# Diagram Design

Create clean, self-contained architecture diagrams as single `.html` files with inline `<svg>`:

1. **Group into labeled zones**: organize components by boundary (for example Client, Server, Workers / Storage).
2. **Route cleanly**: use orthogonal arrows with explicit protocol or transport labels (`HTTP`, `SSE`, `JSONL RPC`, `stdio`).
3. **Self-contained SVG**: set an explicit `viewBox`, use system fonts, and avoid external scripts, stylesheets, or CDNs.
4. **Ship the file**: include a compact legend and write the requested `.html` file directly rather than stopping at a text plan.
