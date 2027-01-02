import { afterEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { bootRadar } from "./boot";
let dom: JSDOM;
afterEach(() => {
  dom?.window.close();
  vi.unstubAllGlobals();
});
function openArchive(
  receipt: unknown,
  archive = "",
  state = "{}",
  failNotes = false,
  reportBodies: Record<string, string> = {},
  options: {
    hash?: string;
    latest?: string;
    waitReceipt?: Promise<void>;
    waitLatest?: Promise<void>;
    failReceipt?: boolean;
  } = {},
) {
  dom = new JSDOM(
    `<main>
    <span id="radar-status">Reading publication…</span><time id="radar-date"></time><span id="radar-coverage" role="status" aria-live="polite" hidden></span>
    <div class="radar-tabs"><button role="tab" id="tab-briefing" aria-controls="panel-briefing" data-view="briefing">Briefing</button><button role="tab" aria-controls="panel-evidence" data-view="evidence">Evidence</button><button role="tab" aria-controls="panel-archive" data-view="archive">Archive</button></div>
    <section id="panel-briefing"></section><section id="panel-evidence"></section><section id="panel-archive"></section>
    <a id="jump-research" href="#signal-title">Research threads</a><h2 id="signal-title" tabindex="-1"></h2><div id="evolution-workspace"></div><button data-signal-view="evolution"></button><button data-signal-view="observations"></button><span id="signal-total"></span><div id="signal-workspace"></div><div id="radar-brief"></div><span id="evidence-count"></span>
    <div id="source-filters"></div><input id="evidence-search" />
    <select id="evidence-sort"><option>score</option></select><select id="minimum-score"><option value="0">All</option></select>
    <div id="evidence-result"></div><div id="evidence-list"></div><button id="evidence-more"></button>
    <input id="archive-search" /><div id="archive-result"></div><div id="archive-list"></div>
    <nav id="radar-timeline"></nav><button id="radar-refresh"></button></main>`,
    { url: "https://example.org/radar#" + (options.hash ?? "archive") },
  );
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("location", dom.window.location);
  const fetcher = vi.fn(
    async (url: string) => {
      if (url.endsWith("publication.json")) await options.waitReceipt;
      if (url.endsWith("latest.md")) await options.waitLatest;
      return new Response(
        url.endsWith("publication.json")
          ? JSON.stringify(receipt)
          : url.endsWith("state.json")
            ? state
            : url.endsWith("README.md")
              ? archive
              : /^.*reports\/\d{4}-\d{2}-\d{2}-digest.md$/.test(url)
                ? `# AI Radar — ${url.match(/(\d{4}-\d{2}-\d{2})-digest/)![1]}\n\nPublished summary.\n\n${reportBodies[url.match(/(\d{4}-\d{2}-\d{2})-digest/)![1]] || ""}`
                : url.endsWith("latest.md")
                  ? options.latest ?? ""
                  : "",
        { status: (failNotes && url.endsWith("latest.md")) || (options.failReceipt && url.endsWith("publication.json")) ? 503 : 200 },
      );
    },
  );
  vi.stubGlobal("fetch", fetcher);
  bootRadar();
  return fetcher;
}
it("shows receipt metadata while separately loading latest notes for the current feed", async () => {
  const fetcher = openArchive({
    report: "reports/2026-10-24-digest.md",
    published_at: "2026-10-24T05:23:15Z",
  });
  await vi.waitFor(() =>
    expect(dom.window.document.getElementById("radar-date")?.textContent).toBe(
      "October 24, 2026",
    ),
  );
  expect(
    dom.window.document.getElementById("radar-status")?.textContent,
  ).toMatch(/^Published/);
  expect(fetcher.mock.calls.some(([url]) => url.endsWith("latest.md"))).toBe(
    true,
  );
});
it("settles the metadata loading state when the receipt is malformed", async () => {
  openArchive({ report: "not-an-edition" });
  await vi.waitFor(() =>
    expect(
      dom.window.document.getElementById("radar-status")?.textContent,
    ).toBe("Publication time unavailable"),
  );
});

it("exposes real edition dates and navigates the timeline across missing days", async () => {
  const fetcher = openArchive(
    { report: "reports/2026-10-24-digest.md" },
    "| [2026-10-24](2026-10-24-digest.md) | Latest |\n| [2026-10-22](2026-10-22-digest.md) | Earlier |\n| [2026-10-21](2026-10-21-digest.md) | First |",
  );
  const doc = dom.window.document;
  await vi.waitFor(() =>
    expect(doc.querySelectorAll("#radar-timeline a")).toHaveLength(3),
  );
  expect(doc.querySelector("#radar-timeline [aria-current]")!.textContent).toBe(
    "10/24",
  );
  expect(
    (doc.querySelector('[aria-label="Next edition"]') as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  (
    doc.querySelector('[aria-label="Previous edition"]') as HTMLButtonElement
  ).click();
  await vi.waitFor(() =>
    expect(dom.window.location.hash).toBe("#briefing/2026-10-22"),
  );
  await vi.waitFor(() =>
    expect(doc.getElementById("radar-date")!.textContent).toBe(
      "October 22, 2026",
    ),
  );
  expect(
    fetcher.mock.calls.some(([url]) => url.endsWith("2026-10-22-digest.md")),
  ).toBe(true);
  expect(doc.querySelector("#radar-timeline [aria-current]")!.textContent).toBe(
    "10/22",
  );
  expect(doc.querySelector('[href="#briefing/2026-10-23"]')).toBeNull();
});

it("keeps observations usable when published context cannot be fetched", async () => {
  openArchive(
    {},
    "",
    JSON.stringify({
      "ghrepo:a": { title: "A", url: "https://github.com/a", score: 4 },
    }),
    true,
  );
  const doc = dom.window.document;
  await vi.waitFor(() =>
    expect(doc.getElementById("evidence-result")!.textContent).toBe(
      "1 matching items / 1 observed",
    ),
  );
  expect(doc.getElementById("signal-highlights")!.textContent).toContain(
    "No change or use-case note in the latest briefing.",
  );
  expect(doc.querySelector("#evidence-list a")!.getAttribute("href")).toBe(
    "https://github.com/a",
  );
});

it("updates movement summaries and preserves the observation view while stepping through editions", async () => {
  openArchive(
    {},
    "| [2026-10-24](2026-10-24-digest.md) | Latest |\n| [2026-10-23](2026-10-23-digest.md) | Earlier |",
    "{}",
    false,
    {
      "2026-10-24":
        "## What changed\nNo new, climbing, or cooled items detected since the previous run.",
      "2026-10-23":
        "## What changed\n### New today\n- [New work](https://example.com/new) — benchmark\n### Climbing\n- [Rising work](https://example.com/rising) — traction +2.9%\n### Cooled\n- [Cooling work](https://example.com/cooling) — score −1, traction +0.3%",
    },
  );
  const doc = dom.window.document;
  await vi.waitFor(() =>
    expect(doc.querySelectorAll(".connection-row")).toHaveLength(3),
  );
  (doc.querySelector("[data-show-tracking]") as HTMLButtonElement).click();
  await vi.waitFor(() =>
    expect(doc.querySelectorAll(".thread-name")).toHaveLength(3),
  );
  (
    doc.querySelector('[data-evolution-date="2026-10-23"]') as HTMLButtonElement
  ).click();
  await vi.waitFor(() =>
    expect(doc.querySelector(".thread-name")!.textContent).toContain(
      "Cooling work",
    ),
  );
  (
    doc.querySelector(
      '[data-trace="https://example.com/cooling"]',
    ) as HTMLButtonElement
  ).click();
  expect(doc.querySelector(".evolution-details")!.textContent).toContain(
    "score −1, traction +0.3%",
  );
  await vi.waitFor(() =>
    expect(
      doc
        .querySelector("[data-evolution-date][aria-current]")!
        .getAttribute("data-evolution-date"),
    ).toBe("2026-10-23"),
  );
  (
    doc.querySelector('[data-signal-view="observations"]') as HTMLButtonElement
  ).click();
  expect(doc.getElementById("evolution-workspace")!.hidden).toBe(true);
  expect(doc.getElementById("signal-workspace")!.hidden).toBe(false);
  expect(doc.getElementById("radar-timeline")!.hidden).toBe(false);
  (
    doc.querySelector('[data-signal-view="evolution"]') as HTMLButtonElement
  ).click();
  expect(doc.getElementById("evolution-workspace")!.hidden).toBe(false);
  expect(doc.getElementById("radar-timeline")!.hidden).toBe(true);
});

const partialReceipt = {
  report: "reports/2026-12-31-digest.md",
  published_at: "2026-12-31T18:21:28Z",
  collection_status: "degraded",
};
const latest = "# AI Radar — 2026-12-31\n\nPublished summary.";
const coverage = () => dom.window.document.getElementById("radar-coverage")!;
const statusText = () => dom.window.document.getElementById("radar-status")!.textContent;
const documentBrief = () => dom.window.document.getElementById("radar-brief")!;
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

it("shows matching partial source coverage when receipt arrives after synthesis", async () => {
  const gate = deferred();
  openArchive(partialReceipt, "", "{}", false, {}, {
    hash: "briefing", latest, waitReceipt: gate.promise,
  });
  await vi.waitFor(() => expect(documentBrief().textContent).toContain("Published summary."));
  expect(coverage().hidden).toBe(true);
  gate.resolve();
  await vi.waitFor(() => expect(coverage().hidden).toBe(false));
  expect(coverage().textContent).toBe("Partial source coverage");
  expect(coverage().getAttribute("role")).toBe("status");
  expect(statusText()).toMatch(/^Published/);
  expect(documentBrief().querySelector(".radar-notice")).toBeNull();
});

it("shows the matching warning when synthesis arrives after receipt", async () => {
  const gate = deferred();
  openArchive(partialReceipt, "", "{}", false, {}, {
    hash: "briefing", latest, waitLatest: gate.promise,
  });
  await vi.waitFor(() => expect(statusText()).toMatch(/^Published/));
  expect(coverage().hidden).toBe(true);
  gate.resolve();
  await vi.waitFor(() => expect(coverage().hidden).toBe(false));
  expect(coverage().textContent).toBe("Partial source coverage");
});

it("clears the latest warning on older editions, then restores it on latest", async () => {
  openArchive(partialReceipt, "", "{}", false, {}, { hash: "briefing", latest });
  await vi.waitFor(() => expect(coverage().hidden).toBe(false));
  dom.window.location.hash = "briefing/2026-12-30";
  await vi.waitFor(() => expect(dom.window.document.getElementById("radar-date")!.getAttribute("datetime")).toBe("2026-12-30"));
  expect(coverage().hidden).toBe(true);
  expect(coverage().textContent).toBe("");
  expect(statusText()).toBe("Published edition");
  (dom.window.document.getElementById("latest-edition") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(coverage().hidden).toBe(false));
  expect(coverage().textContent).toBe("Partial source coverage");
});

it("keeps publication and synthesis failure separate from coverage status", async () => {
  openArchive(partialReceipt, "", "{}", false, {}, {
    hash: "briefing",
    latest: "# AI Radar — 2026-12-31\n\n> Degraded run — no model synthesis.\n\nUnranked fallback.",
  });
  await vi.waitFor(() => expect(coverage().hidden).toBe(false));
  expect(statusText()).toBe("Fallback edition");
  expect(documentBrief().querySelector(".radar-notice")).not.toBeNull();
});

it.each([
  { receipt: { ...partialReceipt, collection_status: "complete" }, failReceipt: false },
  { receipt: { ...partialReceipt, collection_status: "unknown" }, failReceipt: false },
  { receipt: { ...partialReceipt, report: "reports/2026-12-30-digest.md" }, failReceipt: false },
  { receipt: null, failReceipt: false },
  { receipt: partialReceipt, failReceipt: true },
])("does not infer partial coverage from missing, unmatching or non-degraded receipt: $receipt", async ({receipt, failReceipt}) => {
  openArchive(receipt, "", "{}", false, {}, { hash: "briefing", latest, failReceipt });
  await vi.waitFor(() => expect(documentBrief().textContent).toContain("Published summary."));
  expect(coverage().hidden).toBe(true);
  expect(coverage().textContent).toBe("");
  expect(statusText()).toMatch(/^Published/);
});

it("supports keyboard tab navigation without losing the matched edition status", async () => {
  openArchive(partialReceipt, "", "{}", false, {}, { hash: "briefing", latest });
  await vi.waitFor(() => expect(coverage().hidden).toBe(false));
  const briefingTab = dom.window.document.getElementById("tab-briefing")!;
  briefingTab.focus();
  briefingTab.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight" }));
  const evidenceTab = dom.window.document.querySelector('[data-view="evidence"]')!;
  await vi.waitFor(() => expect(evidenceTab.getAttribute("aria-selected")).toBe("true"));
  expect(dom.window.document.activeElement).toBe(evidenceTab);
  expect(coverage().hidden).toBe(false);
  evidenceTab.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowLeft" }));
  await vi.waitFor(() => expect(briefingTab.getAttribute("aria-selected")).toBe("true"));
  expect(dom.window.document.activeElement).toBe(briefingTab);
  expect(coverage().textContent).toBe("Partial source coverage");
});

it("does not let a stale receipt reintroduce a warning after refresh", async () => {
  const gate = deferred();
  const fetcher = openArchive(partialReceipt, "", "{}", false, {}, {
    hash: "briefing", latest, waitReceipt: gate.promise,
  });
  await vi.waitFor(() => expect(documentBrief().textContent).toContain("Published summary."));
  fetcher.mockImplementationOnce(async () => new Response(JSON.stringify({
    ...partialReceipt, collection_status: "complete",
  })));
  (dom.window.document.getElementById("radar-refresh") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(statusText()).toMatch(/^Published/));
  expect(coverage().hidden).toBe(true);
  gate.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(coverage().hidden).toBe(true);
  expect(coverage().textContent).toBe("");
});

it("puts current stories and source links directly in the briefing without a disclosure or repeated lead", async () => {
  const report = "# AI Radar — 2026-12-31\n\nPublished summary.\n\n## Main list\n\n### [Research item](https://example.org/paper) · 4/5\n\nEvidence from the paper.\n\n## Watch-list\n\n[Next thing](https://example.org/watch)";
  openArchive(partialReceipt, "", "{}", false, {}, { hash: "briefing", latest: report });
  await vi.waitFor(() => expect(documentBrief().querySelector("h3")?.textContent).toBe("Research item · 4/5"));
  expect(documentBrief().querySelector("details")).toBeNull();
  expect(documentBrief().querySelectorAll('a[href="https://example.org/paper"]')).toHaveLength(1);
  expect(documentBrief().textContent?.match(/Published summary\./g)).toHaveLength(1);
  expect(documentBrief().textContent).toContain("Next thing");
  expect(coverage().textContent).toBe("Partial source coverage");
});

it("jumps to research without changing edition, and the research return link focuses the briefing", async () => {
  const source = "| [2026-12-31](2026-12-31-digest.md) | Latest |\n| [2026-12-30](2026-12-30-digest.md) | Earlier |";
  openArchive(partialReceipt, source, "{}", false, {}, { hash: "briefing/2026-12-30", latest });
  const doc = dom.window.document;
  await vi.waitFor(() => expect(doc.getElementById("radar-date")?.getAttribute("datetime")).toBe("2026-12-30"));
  const heading = doc.getElementById("signal-title")!;
  (doc.getElementById("jump-research") as HTMLAnchorElement).click();
  expect(doc.activeElement).toBe(heading);
  expect(dom.window.location.hash).toBe("#briefing/2026-12-30");
  await vi.waitFor(() => expect(doc.querySelector('#evolution-workspace a[href="#briefing/2026-12-30"]')).not.toBeNull());
  (doc.querySelector('#evolution-workspace a[href="#briefing/2026-12-30"]') as HTMLAnchorElement).click();
  expect(doc.activeElement).toBe(doc.getElementById("tab-briefing"));
  expect(dom.window.location.hash).toBe("#briefing/2026-12-30");
  expect(coverage().hidden).toBe(true);
});

it("restores keyboard focus after a browser hash change resets it, without stealing route focus", async () => {
  openArchive(partialReceipt, "", "{}", false, {}, { hash: "evidence", latest });
  const doc = dom.window.document;
  const evidenceTab = doc.querySelector('[data-view="evidence"]') as HTMLButtonElement;
  const briefingTab = doc.getElementById("tab-briefing")!;
  const archiveTab = doc.querySelector('[data-view="archive"]')!;
  await vi.waitFor(() => expect(evidenceTab.getAttribute("aria-selected")).toBe("true"));
  evidenceTab.focus();
  evidenceTab.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowLeft" }));
  // Simulate real Chromium's native fragment navigation blurring the tab
  // between the key handler and async hashchange.
  doc.body.tabIndex = 0;
  doc.body.focus();
  expect(doc.activeElement).toBe(doc.body);
  await vi.waitFor(() => expect(briefingTab.getAttribute("aria-selected")).toBe("true"));
  expect(doc.activeElement).toBe(briefingTab);
  doc.body.focus();
  dom.window.location.hash = "archive";
  await vi.waitFor(() => expect(archiveTab.getAttribute("aria-selected")).toBe("true"));
  expect(doc.activeElement).toBe(doc.body);
});
