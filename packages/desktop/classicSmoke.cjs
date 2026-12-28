/**
 * Opt-in production Electron regression. Start in Node so the test owns the app's
 * profile, watches its exit and can clean up even when the main process fails.
 */
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const electron = require("electron");

function launch() {
  const home = mkdtempSync(join(tmpdir(), "agentforge-classic-"));
  try {
    for (const dir of ["profile", "project", "second-project"]) mkdirSync(join(home, dir));
    writeFileSync(join(home, "continue"), "");
    const env = {
      ...process.env,
      HOME: home,
      SHELL: "/bin/sh",
      AGENTFORGE_CLASSIC_TEST: home,
      CLAUDE_CODE_EXECUTABLE: join(home, "absent"),
      CODEX_ACP_PATH: join(home, "absent"),
      ANTIGRAVITY_PATH: join(home, "absent"),
    };
    delete env.AGENTFORGE_DEV;
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawnSync(electron, [__filename, "--user-data-dir=" + join(home, "profile")], {
      env,
      stdio: "inherit",
      timeout: 60_000,
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
    assert.ok(existsSync(join(home, "passed")), "The desktop workflow did not complete");
    assert.match(readFileSync(join(home, "saved.md"), "utf8"), /First published version/);
    console.log("Single-machine desktop workflow passed.");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

async function exerciseSidebar(wc, initiallyOpen) {
  const point = (open) => wc.executeJavaScript(`(${workflow})(${open}, "sidebar-button")`);
  const click = (at) => {
    wc.sendInputEvent({ type: "mouseMove", ...at });
    wc.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...at });
    wc.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...at });
  };
  const at = await point(initiallyOpen);
  click(at);
  assert.deepEqual(await point(!initiallyOpen), at, "The sidebar toggle moved after a click");
  click(at);
  assert.deepEqual(await point(initiallyOpen), at, "The sidebar toggle moved on the return trip");
}

// Runs in the isolated renderer. Interact through visible controls only.
async function workflow(command, step = "compact") {
  const find = (selector, match = () => true) =>
    [...document.querySelectorAll(selector)].find(
      (el) =>
        el.checkVisibility({ visibilityProperty: true }) &&
        el.getClientRects().length > 0 &&
        match(el),
    );
  const until = async (fn, what) => {
    const start = Date.now();
    while (Date.now() - start < 8000) {
      const result = fn();
      if (result) return result;
      // The renderer and its UI helpers are sent to Electron as a single function.
      // oxlint-disable-next-line no-await-in-loop -- allow the next DOM update before checking again
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error("Timed out waiting for " + what + (find('[role="alert"]')?.innerText ?? ""));
  };
  // sendInputEvent enters Chromium below the native window's drag hit test. Check
  // for overlapping drag regions too, even when the button paints above them.
  const titleBarPoint = (name) => {
    const button = find(`button[aria-label="${name}"]`);
    if (!button) throw new Error(`Missing title bar button: ${name}`);
    const paneBar = button.closest("aside").nextElementSibling.querySelector(".pane-bar");
    if (!paneBar || getComputedStyle(paneBar).webkitAppRegion !== "drag")
      throw new Error(`No window drag area beside ${name}`);
    const box = button.getBoundingClientRect();
    const x = Math.round(box.left + box.width / 2);
    const y = Math.round(box.top + box.height / 2);
    const noDrag = getComputedStyle(button).webkitAppRegion === "no-drag";
    for (const px of [x - 9, x, x + 9]) {
      for (const py of [y - 9, y, y + 9]) {
        const stack = document.elementsFromPoint(px, py);
        if (!button.contains(stack[0]))
          throw new Error(`${name} cannot be clicked at ${px}, ${py}`);
        const drag = stack.find(
          (el) =>
            getComputedStyle(el).webkitAppRegion === "drag" && !(noDrag && el.contains(button)),
        );
        if (drag) throw new Error(`${name} overlaps a draggable ${drag.className} at ${px}, ${py}`);
      }
    }
    return { x, y };
  };
  const click = async (selector, match) =>
    (await until(() => find(selector, match), selector)).click();
  const label = async (name) => click('button[aria-label="' + name + '"]');
  const textButton = async (text) =>
    click("button", (el) => el.innerText.trim() === text && !el.disabled);
  const has = async (text) => until(() => document.body.innerText.includes(text), text);
  const input = async (selector, value) => {
    const field = await until(() => find(selector), selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const press = (el, key, modifiers = {}) =>
    el.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...modifiers }),
    );
  const goBack = () => press(document.body, "[", { metaKey: true });
  const goForward = () => press(document.body, "]", { metaKey: true });
  const message = 'textarea[aria-label="Message"]';
  const search = 'input[aria-label="Search sidebar"]';
  const option = (name) =>
    find("label", (el) => el.innerText.trim() === name)?.querySelector('input[type="checkbox"]');
  const runningTerminal = () => (find(".xterm-rows")?.innerText.trim() ? find(".xterm") : null);
  const selected = 'nav button[aria-current="page"]';
  const conversation = 'main [aria-label="Conversation"]';
  const atEnd = () => {
    const el = find(conversation);
    return el && el.scrollHeight - el.clientHeight - el.scrollTop < 2;
  };
  if (step === "sidebar-button") {
    const name = command ? "Hide sidebar" : "Show sidebar";
    await until(
      () =>
        find("main .pane-bar") &&
        Boolean(find(search)) === command &&
        find(`button[aria-label="${name}"]`),
      name,
    );
    return titleBarPoint(name);
  }
  if (step === "finish") {
    await has("Last chunk received.");
    await has("Queued follow-up delivered.");
    await until(() => find('button[aria-label="Send"]'), "queue settled");
    if (find(conversation).scrollTop > 2)
      throw new Error("A streaming reply moved the reader away from earlier messages");
    await label("Jump to latest message");
    await until(atEnd, "jump after a queued reply");
    await label("Open subagents in the right split");
    await until(
      () => find('[aria-label="right split"]') && find(search),
      "both sides dock by default",
    );
    return;
  }
  if (step === "automatic-overlays") {
    await until(
      () =>
        !find(search) &&
        !find('[aria-label="right split"]') &&
        find('button[aria-label="Open subagents in the right sidebar"]'),
      "compact window floats both sides",
    );
    await label("Open subagents in the right sidebar");
    await until(() => find('[aria-label="Right sidebar"]'), "open the compact right sidebar");
    return;
  }
  if (step === "restore-splits") {
    await until(
      () => find(search) && find('[aria-label="right split"]'),
      "widening restores both splits",
    );
    if (find('button[aria-label*="pin sidebar" i],button[aria-label*="pin right sidebar" i]'))
      throw new Error("A sidebar pin is still in the workspace");
    await label("Settings");
    await textButton("Appearance");
    const right = await until(() => option("Pin the right panel"), "right panel setting");
    const navigation = option("Pin the navigation sidebar");
    if (!right.checked || !navigation?.checked)
      throw new Error("Resizing changed the saved sidebar preferences");
    right.click();
    await until(() => !right.checked && navigation.checked, "change only the right panel");
    await label("Back to workspace");
    await until(
      () => find(search) && find('button[aria-label="Open subagents in the right sidebar"]'),
      "navigation stays docked with floating right panels",
    );
    await label("Open the shell in the bottom split");
    await until(runningTerminal, "remember a terminal tab");
    await label("Move the shell to the right sidebar");
    await label("Open subagents in the right sidebar");
    await label("Close subagents");
    await label("Settings");
    await textButton("Appearance");
    (await until(() => option("Pin the navigation sidebar"), "navigation setting")).click();
    await until(
      () => find('button[aria-label="Show settings sidebar"]'),
      "settings uses the same navigation preference",
    );
    await label("Back to workspace");
    await until(
      () => !find(search) && find('button[aria-label="Show sidebar"]'),
      "float wide navigation",
    );
    await label("Show sidebar");
    await until(
      () => find(search) && find("main").getBoundingClientRect().left === 0,
      "wide navigation opens over the workspace",
    );
    return;
  }
  if (step === "compact-settings") {
    await until(() => innerWidth < 1080 && !find('[aria-label="Right sidebar"]'), "compact mode");
    await label("Show sidebar");
    await label("Settings");
    await textButton("Appearance");
    const right = await until(() => option("Pin the right panel"), "compact right panel setting");
    if (right.checked || option("Pin the navigation sidebar").checked)
      throw new Error("The two saved overlay choices were lost");
    right.click();
    await until(() => right.checked, "remember a split for wider windows");
    await label("Back to workspace");
    await label("Open the shell in the right sidebar");
    await until(
      () => find('[aria-label="Right sidebar"]')?.contains(runningTerminal()),
      "compact window keeps using an overlay",
    );
    return;
  }
  if (step === "reload-overlays" || step === "reload-split") {
    await label("Show sidebar");
    await click('nav [data-sidebar-item][title^="Research results"]');
  }
  if (step === "widen" || step === "reload-split") {
    await until(
      () => !find(search) && find('[aria-label="right split"]')?.contains(runningTerminal()),
      "floating navigation with a docked shell after " + step,
    );
    return;
  }
  if (step === "reload-overlays") {
    await until(
      () =>
        !find(search) &&
        find('button[aria-label="Open subagents in the right sidebar"]') &&
        find(message) &&
        !find('[aria-label="Right sidebar"]'),
      "reload saved pins without temporary overlays",
    );
    await until(
      () => find('button[title="Open the diff"]')?.innerText.includes("file"),
      "checkout counts after reload",
    );
    await label("Open subagents in the right sidebar");
    await has("Disposable");
    if (document.querySelector(".xterm"))
      throw new Error("A hidden shell tab started a terminal during reload");
    await label("Open artifacts in the right sidebar");
    await click('[aria-label="Thread artifacts"] button[title="report.md"]', (el) =>
      el.innerText.includes("Report writer"),
    );
    await has("Final published version.");
    await label("Back to Research results");
    await until(
      () => find(message) && !find(search) && !find('[aria-label="Right sidebar"]'),
      "return from an overlay artifact without covering the thread",
    );
    await label("Open the shell in the right sidebar");
    await until(runningTerminal, "open the remembered terminal on demand");
    return;
  }
  if (step === "link") {
    await has("Recovery confirmed.");
    await until(() => find(message) && atEnd(), "thread opened from its link");
    return;
  }
  if (step === "menu") {
    await until(() => find('button[title="Open Fleet"][aria-current="page"]'), "Back in the menu");
    goForward();
    await until(() => find(message) && atEnd(), "forward from Fleet");
    return;
  }
  if (step === "wide") {
    // Grow the draft during the resize, before Chromium reports its automatic
    // scroll adjustment. The conversation should still follow the latest reply.
    await until(atEnd, "at the end before resizing");
    const original = find(message).clientHeight;
    const resized = new Promise((resolve) =>
      window.addEventListener("resize", resolve, { once: true }),
    );
    console.info("classic-test:widen-with-draft");
    await resized;
    await input(message, "A long draft\n".repeat(25));
    await until(
      () => find(message).clientHeight > original && atEnd(),
      "growing draft follows the latest reply during resize",
    );
    await input(message, "");
    await until(() => find(message).clientHeight === original && atEnd(), "collapsed composer");
    const aligned = () => {
      const text = find(conversation)?.firstElementChild?.getBoundingClientRect();
      const form = find('form[aria-label="Message"]')?.parentElement.getBoundingClientRect();
      return (
        text &&
        form &&
        Math.abs(text.left - form.left) <= 1 &&
        Math.abs(text.width - form.width) <= 1
      );
    };
    const metadata = await until(() => find('[aria-label="Thread metadata"]'), "pinned metadata");
    await until(() => aligned() && atEnd(), "aligned, scrolled reading column");
    const form = find('form[aria-label="Message"]');
    if (form.getBoundingClientRect().right > metadata.getBoundingClientRect().left - 8)
      throw new Error("Conversation overlaps the metadata");
    if (metadata.innerText.includes("Machine") || !metadata.innerText.includes("Local checkout"))
      throw new Error("Unexpected single-machine metadata");
    await label("Hide metadata");
    await until(() => {
      const frame = find(conversation).getBoundingClientRect();
      const editor = form.getBoundingClientRect();
      return aligned() && Math.abs(frame.left + frame.right - editor.left - editor.right) <= 2;
    }, "centered conversation without metadata");
    await label("Show metadata");
    await until(() => aligned() && find('[aria-label="Thread metadata"]'), "repinned metadata");
    const replies = [...find(conversation).firstElementChild.querySelectorAll("time")];
    if (replies.at(-1).getBoundingClientRect().bottom > form.getBoundingClientRect().top)
      throw new Error("The composer covers the end of the conversation");
    if (find(conversation).getBoundingClientRect().bottom < form.getBoundingClientRect().bottom)
      throw new Error("The composer does not float over the conversation");
    await label("Filter threads");
    await until(() => document.activeElement?.innerText === "All threads", "menu focus");
    press(document.activeElement, "ArrowDown");
    await until(
      () => document.activeElement?.innerText === "Needs attention",
      "menu keyboard navigation",
    );
    press(document.activeElement, "Escape");
    await until(
      () => document.activeElement?.getAttribute("aria-label") === "Filter threads",
      "return focus to trigger",
    );
    await label("Settings");
    await textButton("Appearance");
    await until(
      () => find('[role="radio"][aria-checked="true"]', (el) => el.innerText.includes("Classic")),
      "classic default",
    );
    await textButton("Light");
    await until(() => document.documentElement.dataset.scheme === "light", "light appearance");
    await textButton("Dark");
    await until(() => document.documentElement.dataset.scheme === "dark", "dark appearance");
    press(document.activeElement, "Escape");
    await until(
      () => document.activeElement?.getAttribute("aria-label") === "Settings",
      "return from settings",
    );
    await input(message, "Stream a longer reply");
    press(find(message), "Enter", { metaKey: true });
    await has("First chunk received.");
    await until(() => find('button[aria-label="Stop"]') && atEnd(), "running turn");
    await label("Filter threads");
    await textButton("Running");
    await until(() => find(selected) && !find("nav [title^=Reviewer]"), "live thread filter");
    await label("Clear thread filter");
    await input(message, "Check the queue");
    await label("Queue");
    await until(
      () => find(conversation).innerText.includes("Check the queue") && !find(message).value,
      "queued prompt visible",
    );
    find(conversation).scrollTop = 0;
    await until(
      () => find('button[aria-label="Jump to latest message"]'),
      "scroll up during a reply",
    );
    return;
  }
  await textButton("Add project");
  await has("What are we working on?");
  await label("Checkout");
  await until(
    () => find('li[aria-disabled="true"]', (el) => el.innerText.includes("New worktree")),
    "unborn branch notice",
  );
  await label("Checkout");
  await click('button[aria-haspopup="dialog"]');
  await label("Custom ACP");
  await click(
    'button[aria-haspopup="dialog"]',
    (el) => el.getAttribute("aria-expanded") === "true",
  );
  await input('input[aria-label="Custom ACP agent command"]', command);
  await input('textarea[aria-label="First message"]', "Delegate a report and a review");
  await textButton("Start thread");
  await has("Both deliverables verified.");
  await has("Received Reviewer automatically.");
  await has("Received Report writer automatically.");
  await input(message, "Draft kept across navigation");
  await until(() => find("main time") && atEnd(), "new replies followed to the end");
  // Both sidebars start folded in a compact window. Leave a real draft and
  // transcript in place to detect remounts and shifts of the reading column.
  const editor = find(message);
  const transcript = find(conversation);
  const bounds = () =>
    [editor, transcript]
      .map((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return [left, top, width, height].join(",");
      })
      .join(" / ");
  const before = bounds();
  const stable = () => {
    if (
      find(message) !== editor ||
      editor.value !== "Draft kept across navigation" ||
      find(conversation) !== transcript ||
      !atEnd()
    )
      throw new Error("Opening a sidebar changed the conversation or draft");
    if (bounds() !== before)
      throw new Error("Sidebar shifted the reading column from " + before + " to " + bounds());
  };
  const rightSidebar = '[aria-label="Right sidebar"]';
  const folded = () => !find(search) && find('button[aria-label="Show sidebar"]');
  await until(folded, "compact navigation folded");
  editor.focus();
  press(editor, "k", { metaKey: true });
  await until(() => document.activeElement === find(search), "focus floating search");
  stable();
  await input(search, "reviewer");
  await label("Filter threads");
  await until(() => find("[data-popover-layer]"), "filter above sidebar");
  press(document.activeElement, "Escape");
  await until(
    () => !find("[data-popover-layer]") && find(search)?.value === "reviewer",
    "dismiss filter only",
  );
  find(search).focus();
  press(find(search), "Escape");
  await until(() => find(search)?.value === "", "clear floating search first");
  press(find(search), "Escape");
  await until(() => folded() && document.activeElement === editor, "dismiss navigation to editor");
  press(editor, "b", { metaKey: true });
  await click(selected);
  await until(folded, "choosing the current destination folds navigation");
  stable();
  await label("Show sidebar");
  await until(() => find(search), "show navigation");
  editor.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await until(folded, "click outside floating navigation");

  await label("Show sidebar");
  await label("Settings");
  await textButton("Appearance");
  await until(
    () =>
      find('button[aria-label="Show settings sidebar"]') &&
      find("#settings-heading")?.innerText.includes("Appearance"),
    "navigate settings with an overlay",
  );
  titleBarPoint("Show settings sidebar");
  titleBarPoint("Back to workspace");
  press(document.activeElement, "b", { metaKey: true });
  await until(() => find('button[aria-label="Hide settings sidebar"]'), "settings shortcut");
  titleBarPoint("Hide settings sidebar");
  titleBarPoint("Back to workspace");
  press(document.activeElement, "Escape");
  await until(
    () => find('button[aria-label="Show settings sidebar"]'),
    "dismiss only settings navigation",
  );
  press(document.activeElement, "Escape");
  await until(() => folded() && document.activeElement === folded(), "return to folded workspace");

  editor.focus();
  await label("Open subagents in the right sidebar");
  await click('button[title="Inspect Report writer"]');
  await has("Saved two report revisions.");
  const report = find('[aria-label="Subagent transcript"]');
  stable();
  press(document.activeElement, "Escape");
  await until(
    () => !find(rightSidebar) && document.activeElement === editor,
    "dismiss right sidebar",
  );
  await label("Open subagents in the right sidebar");
  await until(
    () => report && find('[aria-label="Subagent transcript"]') === report,
    "retain inspected transcript",
  );
  press(document.activeElement, "k", { metaKey: true });
  await until(
    () => !find(rightSidebar) && document.activeElement === find(search),
    "switch overlay sides",
  );
  stable();
  await label("Hide sidebar");
  await label("Open subagents in the right sidebar");
  await label("Back to subagents");
  const hidePanel = find('button[aria-label="Close subagents"]');
  hidePanel.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  hidePanel.focus();
  hidePanel.click();
  await until(() => !find(rightSidebar), "hide overlay from its own trigger");
  stable();

  await label("Thread actions");
  await textButton("Show tasks");
  const taskInput = 'input[placeholder="Add a task…"]';
  await input(taskInput, "Unsent checklist entry");
  const issues = find('button[title="Import GitHub or Linear issues"]');
  issues.focus();
  issues.click();
  await until(
    () => document.activeElement?.getAttribute("aria-label") === "Close issue import",
    "focus in a nested dialog",
  );
  editor.focus();
  if (!document.activeElement.closest('dialog[aria-modal="true"]'))
    throw new Error("The conversation took focus from a modal in the sidebar");
  press(document.activeElement, "Escape");
  await until(
    () => document.activeElement === issues && find(rightSidebar),
    "return to floating panel",
  );
  press(document.activeElement, "Escape");
  await until(() => !find(rightSidebar), "dismiss the panel after the dialog");
  await label("Thread actions");
  await textButton("Show tasks");
  await until(() => find(taskInput)?.value === "Unsent checklist entry", "retain the panel draft");
  await label("Close Tasks panel");
  await label("Close subagents");
  stable();

  await label("Open the shell in the bottom split");
  const terminal = await until(runningTerminal, "live terminal");
  await label("Move the shell to the right sidebar");
  await until(() => find(rightSidebar)?.contains(terminal), "move live terminal into overlay");
  editor.focus();
  // showInactive keeps the test window in the background, where Chromium skips focus events.
  if (!document.hasFocus()) editor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  await until(() => !find(rightSidebar), "focus outside a floating terminal");
  await label("Open the shell in the right sidebar");
  await until(() => runningTerminal() === terminal, "reuse live terminal after dismissal");
  // Signal main while this function still holds the exact terminal and composer nodes.
  console.info("classic-test:widen-with-terminal");
  await until(
    () => find(search) && find('[aria-label="right split"]')?.contains(terminal),
    "widening docks the same live terminal",
  );
  if (find(message) !== editor || editor.value !== "Draft kept across navigation")
    throw new Error("Widening replaced the composer or dropped its draft");
  await label("Move the shell to the bottom split");
  await until(
    () => find('[aria-label="bottom split"]')?.contains(terminal),
    "return live terminal to bottom",
  );
  await label("Close the shell");
  await label("Close subagents");
  await until(() => find(search) && atEnd(), "docked workspace");
  const work = await until(
    () =>
      find('main button[aria-expanded="false"]', (el) =>
        /^(4 tool calls|Worked for )/.test(el.innerText),
      ),
    "completed work summary",
  );
  work.click();
  await has("Wait for threads");
  await has("Read artifact");
  await click(
    "main button",
    (el) => el.innerText.includes("Spawn agent") && el.innerText.includes("×2"),
  );
  await until(
    () =>
      find(
        "main button",
        (el) => el.innerText.includes("Spawn agent") && !el.innerText.includes("×2"),
      ),
    "inspect individual agent calls",
  );
  work.click();
  await until(
    () => !find("main button", (el) => el.innerText.includes("Spawn agent")),
    "refold work",
  );
  const current = await until(() => find(selected), "selected thread");
  if (getComputedStyle(current).backgroundColor === "rgba(0, 0, 0, 0)")
    throw new Error("Missing selected thread highlight");
  const brand = find(".app-name");
  if (brand.scrollWidth > brand.clientWidth) throw new Error("Clipped app name");
  const separator = find('[aria-label="Sidebar width"]');
  const width = find('aside[aria-label="Sidebar"]').clientWidth;
  press(separator, "ArrowRight");
  await until(() => find('aside[aria-label="Sidebar"]').clientWidth > width, "sidebar resize");
  press(separator, "Home");
  await until(() => find('aside[aria-label="Sidebar"]').clientWidth === width, "sidebar reset");
  await label("Hide sidebar");
  await until(() => {
    const toggle = find('button[aria-label="Show sidebar"]');
    const breadcrumb = find('main button[title="Open project"]');
    return (
      toggle &&
      breadcrumb &&
      toggle.getBoundingClientRect().right <= breadcrumb.getBoundingClientRect().left
    );
  }, "clearance for the folded sidebar");
  press(document.body, "k", { metaKey: true });
  await until(() => find(search) && document.activeElement === find(search), "search shortcut");
  await label("Collapse project");
  await input(search, "REVIEWER");
  await until(
    () => find("nav [data-sidebar-item]", (el) => el.innerText.includes("Reviewer")),
    "search in a folded group",
  );
  press(find(search), "ArrowDown");
  await until(() => document.activeElement.innerText.includes("Reviewer"), "focus search result");
  press(document.activeElement, "Escape");
  await until(
    () => find('button[aria-label="Expand project"]') && !find("nav [title^=Reviewer]"),
    "restore disclosure on Escape",
  );
  await input(search, "report.md");
  await until(() => find('nav button[title="report.md"]'), "file search");
  press(find(search), "Enter");
  await has("Final published version.");
  // The page stays the same during this search. Its selected row still needs to
  // reappear through both collapsed ancestors when the query is cleared.
  await click('nav button[aria-expanded="true"]', (el) => el.innerText.includes("Artifacts"));
  await label("Collapse project");
  await until(() => !find(selected), "fold the current artifact");
  await input(search, "report.md");
  await until(() => find(selected), "find the current artifact");
  press(find(search), "Enter");
  await until(
    () => !find(search).value && find(selected)?.title === "report.md",
    "reveal the current artifact after selection",
  );
  await input(search, "Zebra migration");
  await textButton("Start “Zebra migration”");
  await until(
    () => find('textarea[aria-label="First message"]')?.value === "Zebra migration",
    "thread started from the find field",
  );
  document.body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 3 }));
  await has("Final published version.");
  await label("New thread in project");
  await has("What are we working on?");
  goBack();
  await has("Final published version.");
  goBack();
  await until(() => find(message)?.value === "Draft kept across navigation", "draft after search");
  goForward();
  await has("Final published version.");
  goBack();
  await has("Both deliverables verified.");
  await label("Filter threads");
  await textButton("Running");
  await has("No matches");
  await label("Clear thread filter");
  await until(() => find(selected), "current thread revealed");
  // A result opens the revision actually sent to the parent.
  await click(
    'button[title="Expand the message"]',
    (el) => el.innerText.includes("Report writer") && el.innerText.includes("Subagent completed"),
  );
  await click('main button[title="report.md"]');
  await has("Final published version.");
  await label("Back to Delegate a report and a review");
  await label("Open subagents in the right split");
  await has("Disposable");
  await until(() => find(message)?.clientWidth > 300, "usable editor beside the split");
  await click('button[aria-label^="Show metadata"]');
  await until(() => find('[aria-label="Thread metadata"]'), "metadata popover");
  await label("Hide metadata");
  await click('button[title="Inspect Report writer"]');
  await has("Saved two report revisions.");
  if (find('[aria-label="Subagent transcript"] textarea'))
    throw new Error("Unexpected disposable composer");
  await label("Back to subagents");
  await label("Open Reviewer as a thread");
  await has("Published the review notes.");
  await label("Back to the parent thread");
  await label("Open artifacts in the right split");
  await click('[aria-label="Thread artifacts"] button[title="report.md"]');
  await has("Final published version.");
  await label("File revision");
  await click('li[role="option"]', (el) => el.innerText.includes("Revision 1"));
  await has("First published version.");
  goBack();
  await has("Final published version.");
  goForward();
  await has("First published version.");
  await textButton("Save As…");
  await label("Back to Delegate a report and a review");
  await click('[aria-label="Thread artifacts"] button[title="Review notes"]');
  await has("The review is ready.");
  await label("Edit the document");
  await input('textarea[aria-label="Document Markdown"]', "User revision of the review.");
  await textButton("Save");
  await has("User revision of the review.");
  await label("Back to Delegate a report and a review");
  await click(
    'button[title="Expand the message"]',
    (el) => el.innerText.includes("Reviewer") && el.innerText.includes("Subagent completed"),
  );
  await click('main button[title="Review notes"]', (el) => el.innerText.includes("v1"));
  await has("The review is ready.");
  await label("Document revision");
  await click('li[role="option"]', (el) => el.innerText.includes("Latest revision"));
  await has("User revision of the review.");
  goBack();
  await has("The review is ready.");
  goForward();
  await has("User revision of the review.");
  await label("Back to Delegate a report and a review");
  await textButton("Publish file");
  await input('input[placeholder="reports/findings.md"]', "./report.md");
  await textButton("Publish");
  await until(
    () =>
      find('nav button[title^="report.md"]', (el) => el.innerText.includes("Report writer")) &&
      find('nav button[title^="report.md"]', (el) => el.innerText.includes("Delegate a report")),
    "distinguish artifacts published under the same name",
  );
  await click('[aria-label="Thread artifacts"] button[title="report.md"]', (el) =>
    el.innerText.includes("Delegate a report"),
  );
  await has("Unpublished change.");
  await label("Back to Delegate a report and a review");
  await until(
    () => find(message)?.value === "Draft kept across navigation",
    "restored parent draft",
  );
  await input(message, "Close the reviewer");
  await label("Send");
  await has("Reviewer closed.");
  if (
    document.body.innerText.includes("was not found") ||
    document.body.innerText.includes("is waiting for you")
  ) {
    throw new Error("Stale agent notice");
  }
  await label("Close artifacts");
  await has("Archived");
  await label("Archived threads");
  await until(
    () =>
      find(
        '[aria-labelledby="archive-drawer-title"]',
        (el) => el.innerText.includes("Reviewer") && !el.innerText.includes("Report writer"),
      ),
    "only the persistent worker in the archive",
  );
  await textButton("Restore");
  await has("No archived threads");
  await label("Close archived threads");
  await until(
    () => document.activeElement?.getAttribute("aria-label") === "Archived threads",
    "focus after closing the archive",
  );
  await label("Archived threads");
  await until(
    () => document.activeElement?.getAttribute("aria-label") === "Close archived threads",
    "archive focus",
  );
  press(document.activeElement, "Escape");
  await until(
    () => !find('[aria-labelledby="archive-drawer-title"]'),
    "close the archive with Escape",
  );
  await label("Open Reviewer as a thread");
  await has("Published the review notes.");
  await input(message, "A follow-up after restoring");
  await label("Send");
  await has("Follow-up received.");
  await label("Back to the parent thread");
  await label("Open the diff in the right split");
  await until(
    () => find("*", (el) => el.shadowRoot?.textContent.includes("Unpublished change.")),
    "current checkout contents in the diff",
  );
  await input(message, "Exercise message recovery");
  await label("Send");
  await textButton("Edit message");
  await until(
    () => find(message)?.value === "Exercise message recovery",
    "recover the failed message",
  );
  await input(message, "Recover and retry");
  await label("Send");
  await has("Recovery confirmed.");
  await until(atEnd, "bottom after recovery");
  find(conversation).scrollTop = 0;
  await label("Jump to latest message");
  await until(atEnd, "jump to latest message");
  await label("Close the diff");
  await label("Close subagents");
  await label("Thread actions");
  await textButton("Rename…");
  await input('input[aria-label="Thread title"]', "Research results");
  await label("Save title");
  await until(
    () => find(selected, (el) => el.innerText.includes("Research results")),
    "updated title",
  );
  const reviewer = 'nav [data-sidebar-item][title^="Reviewer"]';
  (await until(() => find(reviewer), "settleable thread")).dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 200 }),
  );
  await textButton("Snooze");
  await textButton("Back");
  await textButton("Settle");
  await until(() => !find(reviewer), "settled thread leaves the list");
  await click('nav button[aria-expanded="false"]', (el) => el.innerText.includes("Settled"));
  await until(() => find(reviewer), "settled group");
  await click('nav button[aria-label="Unsettle"]');
  await until(
    () => find(reviewer) && !find("nav button", (el) => el.innerText.includes("Settled")),
    "unsettled thread returns",
  );
  await textButton("Add project");
  await has("What are we working on?");
  await until(
    () =>
      find('button[aria-label="Collapse second-project"]') &&
      find('nav [title^="Research results"]'),
    "independent project groups",
  );
  const openMenu = async (selector) =>
    (await until(() => find(selector), selector)).dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 200,
      }),
    );
  await label("More for Reviewer");
  await textButton("Regenerate title");
  const retitled = 'nav [data-sidebar-item][title^="Report and review work"]';
  await openMenu(retitled);
  await textButton("Move to project");
  await click('.btn-ghost[title$="/second-project"]');
  await label("Collapse second-project");
  await until(() => !find(retitled), "thread moved to the second project");
  await label("Expand second-project");
  await until(() => find(retitled), "moved thread");
  await label("Collapse second-project");
  await input(search, "Research results");
  await until(() => find('nav [title^="Research results"]'), "search a folded section");
  press(find(search), "Enter");
  await until(
    () => find(selected) && find('button[aria-label="Expand second-project"]') && find(message),
    "reveal the search destination only",
  );
  goBack();
  await has("Nothing needs you");
  goForward();
  await until(() => find(message) && atEnd(), "thread restored from another project");

  // Create a destination on the second test checkout, then remove the checkout
  // from the app. Back must skip its now-unavailable document and overview.
  const actions = 'button[aria-label="Actions for second-project"]';
  find(actions).focus();
  await click(actions);
  await textButton("New document");
  await input('input[aria-label="Document title"]', "Temporary notes");
  await input('textarea[aria-label="Document Markdown"]', "Only in the second project.");
  await textButton("Save");
  await has("Only in the second project.");
  find(actions).focus();
  await click(actions);
  await textButton("Remove project…");
  await until(
    () => document.activeElement?.innerText === "Cancel",
    "safe initial focus in confirmation",
  );
  await textButton("Remove project");
  await until(
    () => !find(actions) && find("main .pane-bar", (el) => el.innerText.includes("Fleet")),
    "return to Fleet after project removal",
  );
  goBack();
  await until(() => find(message) && atEnd(), "skip removed project in history");
  await has("Recovery confirmed.");
  let copied = null;
  navigator.clipboard.writeText = async (text) => {
    copied = text;
  };
  await label("Thread actions");
  await textButton("Copy link");
  await until(() => copied, "copied link");
  await click('button[title="Open Fleet"]');
  await until(() => !find(message), "Fleet before following the link");
  return copied;
}

function run() {
  const { app, dialog, Notification } = electron;
  const home = process.env.AGENTFORGE_CLASSIC_TEST;
  assert.ok(home);
  app.setPath("userData", join(home, "profile"));
  app.setPath("sessionData", join(home, "profile"));
  app.setAppLogsPath(home);
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  Notification.isSupported = () => false;
  const folders = ["project", "second-project"];
  dialog.showOpenDialog = async () => ({
    canceled: false,
    filePaths: [join(home, folders.shift())],
  });
  dialog.showMessageBox = async (...args) => {
    const { message, detail } = args.at(-1);
    if (message !== "Initialize a Git repository here?") {
      console.error(message, detail);
      app.exit(1);
    }
    return { response: 0 };
  };
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: join(home, "saved.md") });
  dialog.showErrorBox = (title, body) => {
    console.error(title, body);
    app.exit(1);
  };
  app.once("browser-window-created", (_event, win) => {
    win.show = () => win.showInactive();
    win.setSize(940, 600);
    const wc = win.webContents;
    // A window behind others stops drawing, and with it scroll and resize events.
    wc.setBackgroundThrottling(false);
    wc.on("console-message", (details) => {
      if (details.level === "error") console.error(details.message);
      if (details.message === "classic-test:widen-with-terminal") win.setContentSize(1080, 660);
      if (details.message === "classic-test:widen-with-draft") win.setContentSize(1440, 900);
    });
    wc.once("did-finish-load", async () => {
      try {
        const command =
          '"' +
          process.execPath +
          '" "' +
          join(__dirname, "../server/test/fixtures/classic-agent.mjs") +
          '"';
        const runStep = (step, arg = null) =>
          wc.executeJavaScript(`(${workflow})(${JSON.stringify(arg)}, ${JSON.stringify(step)})`);
        const reload = async (step) => {
          const loaded = new Promise((resolve) => wc.once("did-finish-load", resolve));
          wc.reload();
          await loaded;
          await runStep(step);
        };
        await exerciseSidebar(wc, false);
        const link = await runStep("compact", command);
        app.emit("open-url", { preventDefault() {} }, link);
        await runStep("link");
        electron.Menu.getApplicationMenu().getMenuItemById("back").click();
        await runStep("menu");
        for (const [deltaX, page] of [
          [20, "Fleet"],
          [-20, "Research results"],
        ]) {
          for (let i = 0; i < 30; i++) {
            wc.sendInputEvent({ type: "mouseWheel", x: 600, y: 300, deltaX, deltaY: 0 });
            // oxlint-disable-next-line no-await-in-loop -- one gesture, spread over time
            await new Promise((resolve) => setTimeout(resolve, 16));
          }
          // oxlint-disable-next-line no-await-in-loop -- let the gesture end before the next one
          await new Promise((resolve) => setTimeout(resolve, 300));
          // oxlint-disable-next-line no-await-in-loop -- each swipe starts from the last one's page
          const title = await wc.executeJavaScript(
            'document.querySelector("main .pane-bar").innerText',
          );
          assert.ok(title.includes(page), "Swiped to " + title + " instead of " + page);
        }
        await exerciseSidebar(wc, true);
        await runStep("wide");
        writeFileSync(join(home, "continue"), "resume");
        await runStep("finish");
        win.setContentSize(1079, 660);
        await runStep("automatic-overlays");
        win.setSize(1440, 900);
        await runStep("restore-splits");
        await reload("reload-overlays");
        win.setContentSize(940, 600);
        await runStep("compact-settings");
        win.setSize(1440, 900);
        await runStep("widen");
        await reload("reload-split");
        writeFileSync(join(home, "passed"), "");
      } catch (error) {
        console.error(error);
        console.error(await wc.executeJavaScript("document.body.innerText"));
      } finally {
        app.quit();
      }
    });
  });
  require("./out/main.js");
}

if (process.versions.electron) run();
else launch();
