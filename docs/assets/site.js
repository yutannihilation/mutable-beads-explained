// Beads, explained: navigation, theme switch, code colouring, audio fallbacks.
// Plain script, no dependencies, works when the pages are opened from disk.
(function () {
  "use strict";

  const PAGES = [
    { group: "Overview" },
    { slug: "index", title: "Start here" },
    { group: "Effect basics" },
    { slug: "01-sound-as-numbers", title: "Sound as numbers" },
    { slug: "02-delay-line", title: "The delay line" },
    { slug: "03-building-blocks", title: "Small building blocks" },
    { slug: "04-granular-synthesis", title: "Granular synthesis" },
    { group: "Inside Beads" },
    { slug: "05-recording-buffer", title: "The recording buffer" },
    { slug: "06-anatomy-of-a-grain", title: "Anatomy of a grain" },
    { slug: "07-seeding-grains", title: "Seeding grains" },
    { slug: "08-randomization", title: "Controlled randomness" },
    { slug: "09-feedback-and-character", title: "Feedback and character" },
    { slug: "10-delay-mode", title: "Beads as a delay" },
    { slug: "11-odds-and-ends", title: "Odds and ends" },
    { group: "Reference" },
    { slug: "12-cheat-sheet", title: "The tricks on one page" },
    { slug: "13-rust-code", title: "The Rust model" },
    { slug: "14-references", title: "Further reading" },
  ];

  const current = document.body.dataset.page || "index";
  const pages = PAGES.filter((p) => p.slug);
  const numberOf = (slug) => {
    const match = /^(\d+)-/.exec(slug);
    return match ? String(Number(match[1])) : "";
  };
  const el = (tag, attrs, children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (key === "text") node.textContent = value;
      else node.setAttribute(key, value);
    }
    for (const child of children || []) node.append(child);
    return node;
  };

  // ---- Sidebar -----------------------------------------------------------
  const sidebar = el("nav", { class: "sidebar", "aria-label": "Chapters" });
  const brand = el("a", { class: "brand", href: "index.html", text: "Beads, explained" });
  brand.append(el("small", { text: "How a granular processor works" }));
  sidebar.append(brand);
  let list = null;
  for (const page of PAGES) {
    if (page.group) {
      sidebar.append(el("h2", { text: page.group }));
      list = el("ol");
      sidebar.append(list);
      continue;
    }
    const link = el("a", { href: page.slug + ".html" }, [
      el("span", { class: "num", text: numberOf(page.slug) }),
      el("span", { text: page.title }),
    ]);
    if (page.slug === current) link.setAttribute("aria-current", "page");
    list.append(el("li", {}, [link]));
  }

  const root = document.documentElement;
  const isDark = () =>
    root.dataset.theme
      ? root.dataset.theme === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches;
  const themeButton = el("button", { class: "theme-toggle", type: "button" });
  const labelTheme = () => {
    themeButton.textContent = isDark() ? "Switch to light" : "Switch to dark";
  };
  themeButton.addEventListener("click", () => {
    root.dataset.theme = isDark() ? "light" : "dark";
    try {
      localStorage.setItem("theme", root.dataset.theme);
    } catch (error) {
      // Storage can be unavailable for pages opened from disk; the switch
      // still works for this visit.
    }
    labelTheme();
    document.dispatchEvent(new CustomEvent("themechange"));
  });
  labelTheme();
  sidebar.append(themeButton);

  const menuButton = el("button", { class: "menu-toggle", type: "button", text: "Chapters" });
  const setMenu = (open) => {
    document.body.classList.toggle("menu-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
  };
  menuButton.addEventListener("click", () => setMenu(!document.body.classList.contains("menu-open")));
  document.body.prepend(sidebar);
  document.body.prepend(menuButton);
  setMenu(false);
  document.querySelector("main").addEventListener("click", () => setMenu(false));

  // ---- Previous / next ---------------------------------------------------
  const index = pages.findIndex((p) => p.slug === current);
  const article = document.querySelector("article");
  if (article && index >= 0) {
    const pager = el("nav", { class: "pager", "aria-label": "Previous and next chapter" });
    const makeLink = (page, label, cls) => {
      const link = el("a", { class: cls, href: page.slug + ".html" });
      link.append(el("small", { text: label }), el("b", { text: page.title }));
      return link;
    };
    if (index > 0) pager.append(makeLink(pages[index - 1], "Previous", "prev"));
    if (index < pages.length - 1) pager.append(makeLink(pages[index + 1], "Next", "next"));
    article.append(pager);
  }

  // ---- Rust code colouring ----------------------------------------------
  const KEYWORDS = new Set(
    ("as break const continue crate else enum false fn for if impl in let loop match mod move mut " +
      "pub ref return self Self static struct super trait true type use where while").split(" ")
  );
  const escapeHtml = (text) =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const TOKEN =
    /(\/\/[^\n]*)|("(?:\\.|[^"\\])*")|(\b\d[\d_]*(?:\.\d[\d_]*)?(?:_?(?:f32|f64|u8|u16|u32|i8|i16|i32|i64|usize))?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  const colourRust = (source) => {
    let html = "";
    let last = 0;
    let previousWord = "";
    for (const match of source.matchAll(TOKEN)) {
      html += escapeHtml(source.slice(last, match.index));
      last = match.index + match[0].length;
      const [text, comment, string, number, word] = match;
      let cls = "";
      if (comment) cls = "tok-c";
      else if (string) cls = "tok-s";
      else if (number) cls = "tok-n";
      else if (KEYWORDS.has(word)) cls = "tok-k";
      else if (previousWord === "fn") cls = "tok-f";
      else if (/^[A-Z]/.test(word)) cls = "tok-t";
      if (word) previousWord = word;
      html += cls ? `<span class="${cls}">${escapeHtml(text)}</span>` : escapeHtml(text);
    }
    return html + escapeHtml(source.slice(last));
  };
  for (const code of document.querySelectorAll("pre.code code")) {
    code.innerHTML = colourRust(code.textContent);
  }
  // The file and item names above each excerpt are drawn by the style sheet;
  // repeat them where assistive technology can find them.
  for (const pre of document.querySelectorAll("pre.code")) {
    const parts = [pre.dataset.src, pre.dataset.item].filter(Boolean);
    pre.setAttribute("role", "group");
    pre.setAttribute("aria-label", "Code: " + parts.join(", "));
  }

  // ---- Audio examples ----------------------------------------------------
  // The WAV files are rendered by the Rust program. If they are not there
  // yet, say how to make them instead of showing a dead player.
  for (const audio of document.querySelectorAll(".audio audio")) {
    const title = audio.parentElement.querySelector("b");
    if (title) audio.setAttribute("aria-label", "Sound example: " + title.textContent);
    const showHint = () => {
      const hint = el("span", { class: "missing" });
      hint.append(
        "This sound has not been rendered yet. In the ",
        el("code", { text: "rust" }),
        " folder, run ",
        el("code", { text: "cargo run --release" }),
        " and reload."
      );
      audio.replaceWith(hint);
    };
    // The file may already have failed to load before this script ran, in
    // which case `error` is set and the event will not come again. (Do not
    // test `networkState` here: a healthy player that has not started
    // loading yet reports "no source" too.)
    if (audio.error) showHint();
    else audio.addEventListener("error", showHint, { once: true });
  }
})();
