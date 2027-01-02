import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import {
  ageLabel,
  parseState,
  parseArchive,
  filterRows,
  safeURL,
  validDate,
} from "./data";
import { digestView, readingNote } from "./digest";
const date = "2026-10-24";
describe("Radar publication data", () => {
  it("does not invent a publication time from a date or show negative ages", () => {
    expect(
      ageLabel("2026-10-24T13:00:00Z", Date.parse("2026-10-24T05:00:00Z")),
    ).toBe("Time unavailable");
    expect(ageLabel(undefined)).toBe("Time unavailable");
    expect(
      ageLabel("2026-10-24T04:30:00Z", Date.parse("2026-10-24T05:00:00Z")),
    ).toBe("Less than an hour ago");
  });
  it("rejects malformed dates and unsafe URLs", () => {
    expect(validDate("2026-02-30")).toBe(false);
    expect(safeURL("javascript:alert(1)")).toBe(null);
    expect(safeURL("https://example.org")).toBe("https://example.org/");
  });
  it("normalizes real observations and ignores hostile or malformed entries", () => {
    const rows = parseState({
      "arxiv:1": {
        title: "Paper",
        url: "https://arxiv.org/abs/1",
        score: 4,
        first_seen: date,
        last_seen: date,
        mag_history: [2, 4, "bad"],
      },
      "ghrepo:2": { title: "Tool", url: "https://github.com/x/y", score: 2 },
      evil: { title: "Evil", url: "javascript:bad" },
      empty: null,
    });
    expect(rows).toHaveLength(2);
    expect(rows[0].history).toEqual([2, 4]);
    expect(filterRows(rows, "", "Papers")).toHaveLength(1);
    expect(filterRows(rows, "tool")).toHaveLength(1);
    expect(filterRows(rows, "", "All", "score", true)).toHaveLength(1);
  });
  it("parses archived editions without trusting their destinations", () => {
    expect(
      parseArchive(
        "| [2026-10-24](javascript:bad) | A **real** brief |\n| [2026-02-30](x) | invalid |",
      ),
    ).toEqual([{ date, teaser: "A real brief" }]);
  });
  it("summarizes current Markdown formats and keeps the full edition", () => {
    const dom = new JSDOM();
    const d = digestView(
      "# AI Radar — 2026-10-24\n\nA current lead.\n\n## Main list\n\n**[A source](https://example.org)** — Description.\n\n## Action items\n\n1. Read the source.",
      dom.window.document,
    );
    expect(d.lead).toBe("A current lead.");
    expect(d.stories[0].body).toBe("Description.");
    expect(d.actions).toContain("Read the source");
    expect(d.root.textContent).toContain("Main list");
    expect(d.root.textContent).toContain("A current lead.");
    expect(d.readingRoot.textContent).not.toContain("A current lead.");
    expect(d.readingRoot.textContent).toContain("Description.");
    expect(d.readingRoot.textContent).toContain("Read the source.");
    dom.window.close();
  });
  it("sanitizes scripts, remote pixels, handlers, and unsafe links", () => {
    const dom = new JSDOM();
    const d = digestView(
      '# AI Radar — 2026-10-24\n\n<img src="https://tracker.example" onerror="bad()"><script>bad()</script>\n\n[Bad](javascript:alert(1)) [Good](https://example.org)',
      dom.window.document,
    );
    expect(
      d.root.querySelector('img,script,[onerror],a[href^="javascript:"]'),
    ).toBeNull();
    expect(
      d.root.querySelector('a[href="https://example.org/"]'),
    ).not.toBeNull();
    dom.window.close();
  });
  it("preserves fallback notices and handles older bold sections", () => {
    const dom = new JSDOM();
    const d = digestView(
      "# AI Radar — 2026-10-24\n\n> Degraded run: no model synthesis\n\nA fallback.\n\n**Action items**\n\n- Read.",
      dom.window.document,
    );
    expect(d.degraded).toBe(true);
    expect(d.actions).toContain("Read");
    expect(d.root.querySelector("blockquote")).not.toBeNull();
    expect(d.readingRoot.querySelector("blockquote")).not.toBeNull();
    expect(d.readingRoot.textContent).toContain("Read");
    dom.window.close();
  });
});

describe("short published reading notes", () => {
  it("prioritizes a stated lack of change over popularity", () => {
    expect(
      readingNote(
        "Core framework repo (168k stars observed). No new release in window; tracked for ecosystem updates. · 4/5",
      ),
    ).toBe("No new release in window; tracked for ecosystem updates.");
  });
  it("keeps concrete uses, decimals, and qualifications without inventing a change", () => {
    expect(
      readingNote(
        "SOTA low-bit quantization (INT8/FP8/INT4) and sparsity across PyTorch, TensorFlow, and ONNX Runtime. · 4/5",
      ),
    ).toBe("Low-bit quantization and sparsity across PyTorch.");
    expect(
      readingNote(
        "A decision-focused benchmark with 1K–10K English samples, tagged for text-classification and official eval YAML. Useful for teams building agents.",
      ),
    ).toBe("A decision-focused benchmark with 1K–10K English samples.");
    expect(
      readingNote("Claims 85.2% F1 on a benchmark. For agent developers."),
    ).toBe("Claims 85.2% F1 on a benchmark.");
    expect(readingNote("Duplicate entry; same as above.")).toBe("");
    expect(
      readingNote("Works on text (not images). Uses an open license."),
    ).toBe("Works on text (not images).");
    expect(
      readingNote(
        "Improves measured accuracy on the original benchmark, but fails on every external benchmark.",
      ),
    ).toBe("");
  });
  it("matches notes by exact source URL and keeps the first valid duplicate", () => {
    const doc = new JSDOM("").window.document;
    const digest = digestView(
      "# AI Radar — 2026-10-24\n\nSummary.\n\n## Main list\n\n**[Item](https://example.com/item)** — Tests structured choices. · 4/5\n\n**[Duplicate](https://example.com/item)** — Duplicate entry; same as above.",
      doc,
    );
    expect(digest.notes.get("https://example.com/item")).toBe(
      "Tests structured choices.",
    );
    expect(digest.notes.has("https://example.com/item-other")).toBe(false);
  });
});

describe("reading-first rendering", () => {
  it("preserves every section and link while removing only the duplicated lead", () => {
    const dom = new JSDOM();
    const d = digestView(
      "# AI Radar — 2027-01-01\n\nA current lead.\n\n## Main list\n\n### [First story](https://example.org/one) · 4/5\n\nA verified detail.\n\n**Why it matters:** Use it for X, not Y.\n\n### Second story · 3/5\n\n[Source](https://example.org/two)\n\n## Watch-list\n\n- [Watch](https://example.org/watch)\n\nCollection was incomplete: lab_blogs.",
      dom.window.document,
    );
    expect(d.lead).toBe("A current lead.");
    expect(d.root.firstElementChild?.textContent).toBe("A current lead.");
    expect(d.readingRoot.firstElementChild?.textContent).toBe("Main list");
    const expected = [...d.root.children].slice(1).map(n => n.outerHTML);
    expect([...d.readingRoot.children].map(n => n.outerHTML)).toEqual(expected);
    expect(d.readingRoot.querySelectorAll("h3")).toHaveLength(2);
    expect(d.readingRoot.querySelector('a[href="https://example.org/one"]')?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(d.readingRoot.textContent).toContain("Collection was incomplete");
    dom.window.close();
  });

  it("does not turn a first story body into an invented lead when no lead exists", () => {
    const dom = new JSDOM();
    const d = digestView(
      "# AI Radar — 2027-01-01\n\n## Main list\n\n### Story\n\nA published story body.",
      dom.window.document,
    );
    expect(d.lead).toBe("");
    expect(d.readingRoot.innerHTML).toBe(d.root.innerHTML);
    dom.window.close();
  });
});
